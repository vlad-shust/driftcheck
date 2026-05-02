// src/app/api/audit-runs/[id]/route.ts — polling endpoint for the
// post-submit audit-status page. Returns counts + status only; no PII.

import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { auditRuns } from "@/lib/db/schema";
import { AuditRunId } from "@/lib/types/brand";
import { getPdfSignedUrl } from "@/lib/storage/pdf";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";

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

  // Cache-Control: never cache. The polling client expects a fresh read each
  // tick; an intermediate cache would freeze the status at "running".
  return Response.json(
    {
      status: row.status,
      findingsCount: row.findingsCount,
      totalLeakageCents: row.totalLeakageCents,
      hasPdf: row.pdfBlobRef !== null,
      pdfDownloadUrl,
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
