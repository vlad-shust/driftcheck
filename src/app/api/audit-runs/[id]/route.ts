// src/app/api/audit-runs/[id]/route.ts — polling endpoint for the
// post-submit audit-status page. Returns status + counts, and (only once the
// run is completed) a masked report block for the on-page results view.
// Identifiers are masked for display; the full unmasked detail is in the PDF.

import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  auditRuns,
  audits,
  driftFindings,
  webhookEndpointsObserved,
} from "@/lib/db/schema";
import { env } from "@/lib/env";
import { AuditRunId } from "@/lib/types/brand";
import type { DriftCategory, DriftSeverity } from "@/lib/types/brand";
import { getPdfSignedUrl } from "@/lib/storage/pdf";
import { findingTypeName } from "@/lib/recon/finding-names";
import { maskText } from "@/lib/util/mask";
import { truncateSummary, SUMMARY_MAX_CHARS } from "@/lib/util/summary";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";

const SEVERITY_RANK: Record<DriftSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
const TOP_FINDINGS_LIMIT = 5;

interface ReportBlock {
  severityCounts: Record<DriftSeverity, number>;
  perDetector: Array<{
    category: DriftCategory;
    name: string;
    count: number;
    cents: number;
  }>;
  topFindings: Array<{
    name: string;
    category: DriftCategory;
    severity: DriftSeverity;
    cents: number;
    summary: string;
  }>;
  // General-info / KPI strip.
  csvProvided: boolean;
  detectorsFired: number;
  detectorsPossible: number;
  endpointsObserved: number;
  /** Mean webhook delivery success ratio 0..1, or null if no endpoints. */
  avgSuccessRatio: number | null;
}

// Builds the masked, whitelisted report from the run's drift_findings. Only
// called once status === "completed" so the per-tick poll stays cheap.
async function buildReport(auditRunId: AuditRunId): Promise<ReportBlock> {
  const db = getDb();
  const rows = await db
    .select({
      category: driftFindings.category,
      severity: driftFindings.severity,
      dollarImpactCents: driftFindings.dollarImpactCents,
      explanation: driftFindings.explanation,
    })
    .from(driftFindings)
    .where(eq(driftFindings.auditRunId, auditRunId));

  const severityCounts: Record<DriftSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const byCategory = new Map<
    DriftCategory,
    { count: number; cents: number }
  >();

  for (const r of rows) {
    severityCounts[r.severity] += 1;
    const agg = byCategory.get(r.category) ?? { count: 0, cents: 0 };
    agg.count += 1;
    agg.cents += r.dollarImpactCents;
    byCategory.set(r.category, agg);
  }

  const perDetector = [...byCategory.entries()]
    .map(([category, agg]) => ({
      category,
      name: findingTypeName(category),
      count: agg.count,
      cents: agg.cents,
    }))
    .sort((a, b) => b.cents - a.cents || b.count - a.count);

  const topFindings = [...rows]
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.dollarImpactCents - a.dollarImpactCents,
    )
    .slice(0, TOP_FINDINGS_LIMIT)
    .map((r) => ({
      name: findingTypeName(r.category),
      category: r.category,
      severity: r.severity,
      cents: r.dollarImpactCents,
      summary: truncateSummary(maskText(r.explanation ?? ""), SUMMARY_MAX_CHARS),
    }));

  // General info: CSV presence (gates D3–D7) + observed webhook endpoints.
  const csvRows = await db
    .select({ csvBlobRef: audits.csvBlobRef })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  const csvProvided = csvRows[0]?.csvBlobRef != null;

  const endpointRows = await db
    .select({ successRatio: webhookEndpointsObserved.successRatio30d })
    .from(webhookEndpointsObserved)
    .where(eq(webhookEndpointsObserved.auditRunId, auditRunId));
  const ratios = endpointRows
    .map((e) => (e.successRatio == null ? null : Number(e.successRatio)))
    .filter((n): n is number => n != null && Number.isFinite(n));
  const avgSuccessRatio =
    ratios.length > 0
      ? ratios.reduce((s, n) => s + n, 0) / ratios.length
      : null;

  return {
    severityCounts,
    perDetector,
    topFindings,
    csvProvided,
    detectorsFired: perDetector.length,
    // Key-only detectors (no CSV): D1, D2, D8, D9, D10. With a CSV all 10 run.
    detectorsPossible: csvProvided ? 10 : 5,
    endpointsObserved: endpointRows.length,
    avgSuccessRatio,
  };
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mint short-lived URLs per request — Supabase signs locally so this is
// cheap, and avoids surfacing a long-lived URL the user might bookmark
// (the persisted blob ref + 90d expiry stay on the row).
const POLL_SIGNED_URL_TTL_SECONDS = 5 * 60;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params;

  // Reject anything that isn't a UUID before hitting the DB. Authorization
  // here rests on UUIDv4 unguessability — no other workspace can land on a
  // run id they don't own. Magic-link auth (V1.5) tightens this further.
  if (!UUID_RE.test(id)) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  const db = getDb();
  const rows = await db
    .select({
      status: auditRuns.status,
      findingsCount: auditRuns.findingsCount,
      totalLeakageCents: auditRuns.totalLeakageCents,
      pdfBlobRef: auditRuns.pdfBlobRef,
      emailedToUserAt: auditRuns.emailedToUserAt,
      partialErrors: auditRuns.partialErrors,
      errorMessage: auditRuns.errorMessage,
      createdAt: auditRuns.createdAt,
    })
    .from(auditRuns)
    .where(eq(auditRuns.id, AuditRunId(id)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  let pdfDownloadUrl: string | null = null;
  if (row.pdfBlobRef !== null) {
    try {
      pdfDownloadUrl = await getPdfSignedUrl(
        row.pdfBlobRef,
        POLL_SIGNED_URL_TTL_SECONDS,
      );
    } catch (err) {
      // Don't fail the poll over a transient signed-URL miss. The next tick
      // will retry; the row still says hasPdf=true so the UI can show
      // "PDF ready, refresh to download".
      // eslint-disable-next-line no-console
      console.warn(
        "[audit-runs/get] getPdfSignedUrl failed",
        loggerSafe({ id, error: describeError(err) }),
      );
    }
  }

  // Rich report only once completed — keeps the per-tick poll cheap while
  // running (no findings query until there's something to show).
  let report: ReportBlock | null = null;
  if (row.status === "completed") {
    try {
      report = await buildReport(AuditRunId(id));
    } catch (err) {
      // A report build failure must not break status polling / PDF download.
      // eslint-disable-next-line no-console
      console.warn(
        "[audit-runs/get] buildReport failed",
        loggerSafe({ id, error: describeError(err) }),
      );
    }
  }

  // Whether the $12.99 re-run checkout can actually run here — drives whether
  // the status page shows the "Re-run this audit" button at all. When the
  // re-run price isn't configured on this environment, hide it rather than
  // let a click dead-end on `billing_unconfigured`. Mirrors the action's
  // own `if (!priceId)` guard; env access throws in prod if missing.
  let rerunAvailable = false;
  try {
    rerunAvailable = Boolean(env.STRIPE_PRICE_ID_RERUN);
  } catch {
    rerunAvailable = false;
  }

  // Cache-Control: never cache. The polling client expects a fresh read each
  // tick; an intermediate cache would freeze the status at "running".
  return Response.json(
    {
      status: row.status,
      findingsCount: row.findingsCount,
      totalLeakageCents: row.totalLeakageCents,
      hasPdf: row.pdfBlobRef !== null,
      pdfDownloadUrl,
      rerunAvailable,
      report,
      // Drives the status page's "Also sent to your inbox" tag once the
      // email step lands. Null while pending / running / between
      // markCompleted and the email Inngest step.
      emailedToUserAt: row.emailedToUserAt?.toISOString() ?? null,
      partialErrors: row.partialErrors,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
