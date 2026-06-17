// src/lib/recon/db-adapters.ts

import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { chunk } from "@/lib/util/chunk";
import {
  auditRuns,
  audits,
  driftFindings,
  users,
  webhookEndpointsObserved,
  workspaces,
} from "@/lib/db/schema";
import {
  AuditId,
  WorkspaceId as toWorkspaceId,
  WebhookEndpointId as toWebhookEndpointId,
} from "@/lib/types/brand";
import type {
  AuditRunId,
  AuditRunStatus,
  DriftSeverity,
  PriceId,
} from "@/lib/types/brand";
import type { Finding, StripeWebhookEndpoint } from "./types";
import { findingTypeName } from "./finding-names";
import { maskStripeId } from "@/lib/util/mask";
import { buildIndexedCsv, type IndexedCsv } from "./csv-index";
import { loadCsvFromStorage } from "@/lib/csv/from-storage";
import { downloadEncryptedCsv } from "@/lib/storage/csv";
import { parseCsv } from "@/lib/csv/parser";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";

/**
 * Load everything the PDF + email steps need about a completed (or
 * runnable-status) audit run. Read-only sibling of `loadContext` — that
 * one is used pre-scan and returns the encrypted Stripe key + csvBlobRef;
 * this one assumes the run has already executed and pulls workspace
 * metadata + counts + findings rows for rendering.
 *
 * Returns null if the audit_run id matched no row. Call the per-step
 * orchestrator with the union shape (it short-circuits on null).
 */
export async function loadAuditRunForPdf(auditRunId: AuditRunId): Promise<{
  workspaceId: ReturnType<typeof toWorkspaceId>;
  workspaceDisplayName: string | null;
  /**
   * Owner-user email — threaded into the PDF CTA upgrade URL (Spec 7). Null
   * only for legacy anonymous rows (email is now required at intake); the CTA
   * falls back to bare /upgrade.
   */
  ownerEmail: string | null;
  stripeAccountIdLast4: string;
  csvProvided: boolean;
  findings: Finding[];
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: string[] | null;
  /** When the audit was kicked off — used for the PDF cover + signed-URL math. */
  scanAt: Date;
} | null> {
  const db = getDb();
  const rows = await db
    .select({
      workspaceId: workspaces.id,
      workspaceDisplayName: workspaces.displayName,
      ownerEmail: users.email,
      stripeAccountId: workspaces.stripeAccountId,
      csvBlobRef: audits.csvBlobRef,
      findingsCount: auditRuns.findingsCount,
      totalLeakageCents: auditRuns.totalLeakageCents,
      partialErrors: auditRuns.partialErrors,
      createdAt: auditRuns.createdAt,
    })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const findingRows = await db
    .select()
    .from(driftFindings)
    .where(eq(driftFindings.auditRunId, auditRunId));
  const findings: Finding[] = findingRows.map((f) => ({
    workspaceId: toWorkspaceId(f.workspaceId),
    auditRunId,
    category: f.category,
    severity: f.severity,
    stripeObjectType: f.stripeObjectType,
    stripeObjectId: f.stripeObjectId,
    csvRowExternalId: f.csvRowExternalId,
    stripeValue: f.stripeValue,
    csvValue: f.csvValue,
    dollarImpactCents: f.dollarImpactCents,
    explanation: f.explanation ?? "",
    dedupeKey: f.dedupeKey,
  }));

  const acct = row.stripeAccountId ?? "";
  return {
    workspaceId: toWorkspaceId(row.workspaceId),
    workspaceDisplayName: row.workspaceDisplayName,
    ownerEmail: row.ownerEmail,
    stripeAccountIdLast4: acct.slice(-4) || "????",
    csvProvided: row.csvBlobRef !== null,
    findings,
    findingsCount: row.findingsCount,
    totalLeakageCents: row.totalLeakageCents,
    partialErrors: row.partialErrors,
    scanAt: row.createdAt,
  };
}

/**
 * Load the data the email step needs: counts + recipient + already-sent
 * flag + pdf blob ref. Recipient comes from the `users` row joined via
 * `workspaces.owner_user_id` — whoever submitted the audit (the only
 * audience in V1). Returns null if the run id matched no row.
 */
export async function loadAuditRunForEmail(auditRunId: AuditRunId): Promise<{
  recipientEmail: string | null;
  emailedToUserAt: Date | null;
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: string[] | null;
  stripeAccountIdLast4: string;
  pdfBlobRef: string | null;
} | null> {
  const db = getDb();
  const rows = await db
    .select({
      email: users.email,
      emailedToUserAt: auditRuns.emailedToUserAt,
      findingsCount: auditRuns.findingsCount,
      totalLeakageCents: auditRuns.totalLeakageCents,
      partialErrors: auditRuns.partialErrors,
      stripeAccountId: workspaces.stripeAccountId,
      pdfBlobRef: auditRuns.pdfBlobRef,
    })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const acct = row.stripeAccountId ?? "";
  return {
    recipientEmail: row.email,
    emailedToUserAt: row.emailedToUserAt,
    findingsCount: row.findingsCount,
    totalLeakageCents: row.totalLeakageCents,
    partialErrors: row.partialErrors,
    stripeAccountIdLast4: acct.slice(-4) || "????",
    pdfBlobRef: row.pdfBlobRef,
  };
}

/**
 * Owner-email lookup keyed by audit_run id. Used by the /upgrade Server
 * Action to enforce that the email reaching Stripe Checkout is the one
 * we stamped on the audit, regardless of what the form posted. Closes
 * the client-side-readonly bypass identified by the Spec 7 review.
 *
 * Returns null when the audit_run id doesn't exist (caller falls back to
 * the form-posted email + logs the discrepancy).
 */
export async function getAuditRunOwnerEmail(
  auditRunId: AuditRunId,
): Promise<string | null> {
  const db = getDb();
  const rows = await db
    .select({ email: users.email })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  return rows[0]?.email ?? null;
}

/** One real top finding for the /upgrade "snapshot you have" panel. */
export interface UpgradeSnapshotFinding {
  /** Founder-facing name (never the raw D-code). */
  name: string;
  /** Masked Stripe object id (`evt_••••YpBb`), or null when the finding has none. */
  maskedId: string | null;
  dollarImpactCents: number;
}

/**
 * The real audit result the /upgrade bridge shows on the left — the snapshot
 * the founder already has. Pulls the run's persisted rollup total + a few top
 * findings (masked for display, same as the on-page report), so the page never
 * fabricates a number. Returns null when the run id matched no row; callers
 * fall back to a clearly-labeled example so a dev/preview hit still renders.
 *
 * `top` is populated only for a completed run with leakage — a still-running
 * or clean run carries the status + total so the page can pick the right state.
 */
export async function loadUpgradeSnapshot(auditRunId: AuditRunId): Promise<{
  status: AuditRunStatus;
  totalLeakageCents: number;
  findingsCount: number;
  top: UpgradeSnapshotFinding[];
} | null> {
  const db = getDb();
  const runRows = await db
    .select({
      status: auditRuns.status,
      totalLeakageCents: auditRuns.totalLeakageCents,
      findingsCount: auditRuns.findingsCount,
    })
    .from(auditRuns)
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  const run = runRows[0];
  if (!run) return null;

  let top: UpgradeSnapshotFinding[] = [];
  if (run.status === "completed" && run.findingsCount > 0) {
    const rows = await db
      .select({
        category: driftFindings.category,
        severity: driftFindings.severity,
        stripeObjectId: driftFindings.stripeObjectId,
        dollarImpactCents: driftFindings.dollarImpactCents,
      })
      .from(driftFindings)
      .where(eq(driftFindings.auditRunId, auditRunId));
    // Money-first: the panel leads with the dollar total, so surface the
    // biggest leaks (severity breaks ties). The on-page report ranks by
    // severity instead — different surface, different intent.
    top = rows
      .sort(
        (a, b) =>
          b.dollarImpactCents - a.dollarImpactCents ||
          SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
      )
      .slice(0, 3)
      .map((r) => ({
        name: findingTypeName(r.category),
        maskedId: r.stripeObjectId ? maskStripeId(r.stripeObjectId) : null,
        dollarImpactCents: r.dollarImpactCents,
      }));
  }

  return {
    status: run.status,
    totalLeakageCents: run.totalLeakageCents,
    findingsCount: run.findingsCount,
    top,
  };
}

const SEVERITY_RANK: Record<DriftSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export async function loadContext(auditRunId: AuditRunId): Promise<{
  workspaceId: ReturnType<typeof toWorkspaceId>;
  auditId: AuditId;
  encryptedStripeKey: string;
  csvBlobRef: string | null;
  /** V1.6 AI column mapping to apply when parsing the CSV; null when the
   *  headers were already canonical. */
  columnMapping: ColumnMapping | null;
  /** PDF cover surfaces this; null when the workspace was never named. */
  workspaceDisplayName: string | null;
  /** Last-4 of the Stripe account id for the PDF cover (`acct_…lAst4`). */
  stripeAccountIdLast4: string;
}> {
  const db = getDb();
  const rows = await db
    .select({
      workspaceId: workspaces.id,
      auditId: audits.id,
      encryptedStripeKey: workspaces.stripeKeyEncrypted,
      csvBlobRef: audits.csvBlobRef,
      columnMapping: audits.columnMapping,
      workspaceDisplayName: workspaces.displayName,
      stripeAccountId: workspaces.stripeAccountId,
    })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
    .where(eq(auditRuns.id, auditRunId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error(`audit_run ${auditRunId} not found`);
  if (!row.encryptedStripeKey) {
    throw new Error("workspace has no encrypted Stripe key on file");
  }
  const acct = row.stripeAccountId ?? "";
  return {
    workspaceId: toWorkspaceId(row.workspaceId),
    auditId: AuditId(row.auditId),
    encryptedStripeKey: row.encryptedStripeKey,
    csvBlobRef: row.csvBlobRef,
    columnMapping: row.columnMapping,
    workspaceDisplayName: row.workspaceDisplayName,
    stripeAccountIdLast4: acct.slice(-4) || "????",
  };
}

/**
 * Persist the post-PDF-gen state onto the audit_run row: blob ref + the
 * URL-expiry timestamp (the URL itself is minted on demand by the polling
 * endpoint via `getPdfSignedUrl`, since signed URLs are signed locally
 * and persisting them would only add a row to invalidate when they
 * rotate).
 */
export async function setAuditRunPdf(
  auditRunId: AuditRunId,
  pdfBlobRef: string,
  signedUrlExpiresAt: Date,
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(auditRuns)
    .set({
      pdfBlobRef,
      pdfSignedUrlExpiresAt: signedUrlExpiresAt,
    })
    .where(eq(auditRuns.id, auditRunId))
    .returning({ id: auditRuns.id });
  return rows.length === 1;
}

/**
 * Append a PDF-step error to `audit_runs.partial_errors` so it's queryable
 * via the polling endpoint. PDF failures don't fail the run (recon results
 * are still valid), but we want the error surfaced for diagnosis instead of
 * lost in console logs that may not be reachable. Scrubbed by caller.
 */
export async function appendPdfError(
  auditRunId: AuditRunId,
  errorString: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(auditRuns)
    .set({
      partialErrors: sql`coalesce(${auditRuns.partialErrors}, '[]'::jsonb) || ${JSON.stringify([`pdf: ${errorString}`])}::jsonb`,
    })
    .where(eq(auditRuns.id, auditRunId));
}

/**
 * Same pattern as appendPdfError but for the send-email step. Surfaces the
 * Resend outcome (no-op skip, permanent 4xx, transient throw) into the
 * polling response so prod diagnosis doesn't require log access.
 */
export async function appendEmailError(
  auditRunId: AuditRunId,
  errorString: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(auditRuns)
    .set({
      partialErrors: sql`coalesce(${auditRuns.partialErrors}, '[]'::jsonb) || ${JSON.stringify([`email: ${errorString}`])}::jsonb`,
    })
    .where(eq(auditRuns.id, auditRunId));
}

/**
 * Stamp `audit_runs.emailed_to_user_at = now()` once the audit-ready email
 * is delivered to Resend. Idempotent at the SQL level (re-running with the
 * same id is a harmless no-op overwrite of the timestamp), but the email
 * orchestrator skips re-sends when the column is already set so a retry
 * never pushes duplicate mail. Returns true if a row was updated; false if
 * the auditRunId matched no row (race against deletion).
 */
export async function markEmailSent(auditRunId: AuditRunId): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(auditRuns)
    .set({ emailedToUserAt: new Date() })
    .where(eq(auditRuns.id, auditRunId))
    .returning({ id: auditRuns.id });
  return rows.length === 1;
}

/**
 * D4: persist the auto-derived plan_code → price_id map onto the audit row.
 * Returns true if a row was updated; false if the auditId matched no row
 * (typo, race-against-deletion, or the row was hard-deleted between
 * loadContext and now). Mirrors `markRunning`'s boolean-return pattern.
 */
export async function setAuditPlanMap(
  auditId: AuditId,
  map: Record<string, PriceId>,
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(audits)
    .set({ planCodeToPriceIdMap: map })
    .where(eq(audits.id, auditId))
    .returning({ id: audits.id });
  return rows.length === 1;
}

/**
 * Throws on download/decrypt/parse failure. `mapping` (the user-confirmed
 * V1.6 column mapping) is applied during parse so the recon detectors see
 * canonical headers; null when the CSV headers were already canonical.
 */
export function buildLoadCsv(decryptBytes: (cipher: Uint8Array) => Promise<Uint8Array>): (
  blobRef: string,
  mapping: ColumnMapping | null,
) => Promise<IndexedCsv> {
  return async (blobRef, mapping) => {
    const result = await loadCsvFromStorage(blobRef, {
      download: downloadEncryptedCsv,
      decryptBytes,
      parse: (plaintext) => parseCsv(plaintext, mapping ?? undefined),
    });
    return buildIndexedCsv(result.rows);
  };
}

/**
 * Returns true if the row was transitioned (was `pending`); false if the
 * row was already in a non-pending state. Inngest at-least-once delivery
 * means we may receive `audit.run.requested` twice for the same run; the
 * second invocation must be a no-op rather than corrupting findings_count
 * and total_leakage_cents on the already-completed row.
 */
export async function markRunning(auditRunId: AuditRunId): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(auditRuns)
    .set({ status: "running" })
    .where(and(eq(auditRuns.id, auditRunId), eq(auditRuns.status, "pending")))
    .returning({ id: auditRuns.id });
  return rows.length === 1;
}

export async function markCompleted(
  auditRunId: AuditRunId,
  counts: {
    findingsCount: number;
    totalLeakageCents: number;
    partialErrors: string[] | null;
  },
): Promise<void> {
  const db = getDb();
  await db
    .update(auditRuns)
    .set({
      status: "completed",
      findingsCount: counts.findingsCount,
      totalLeakageCents: counts.totalLeakageCents,
      partialErrors: counts.partialErrors,
    })
    .where(eq(auditRuns.id, auditRunId));
}

export async function markFailed(
  auditRunId: AuditRunId,
  errorMessage: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(auditRuns)
    .set({ status: "failed", errorMessage })
    .where(eq(auditRuns.id, auditRunId));
}

export async function persistFindings(args: {
  workspaceId: ReturnType<typeof toWorkspaceId>;
  auditRunId: AuditRunId;
  findings: Finding[];
  observedEndpoints: Array<{
    endpoint: StripeWebhookEndpoint;
    successRatio30d: number;
    lastFailureAt: Date | null;
  }>;
  totalLeakageCents: number;
}): Promise<void> {
  const db = getDb();
  // Single transaction so a partial failure doesn't leave findings without
  // matching endpoint observations (or vice versa). On Inngest retry the
  // unique index on (audit_run_id, dedupe_key) makes the findings insert
  // idempotent via onConflictDoNothing.
  // C10: chunk both inserts to stay under Postgres's 65,535 bind-parameter
  // limit. drift_findings has 12 columns; observed has 8. 1000 rows × 12
  // columns = 12,000 binds — well under the cap.
  await db.transaction(async (tx) => {
    for (const batch of chunk(args.findings, FINDINGS_CHUNK_SIZE)) {
      await tx
        .insert(driftFindings)
        .values(
          batch.map((f) => ({
            workspaceId: f.workspaceId,
            auditRunId: f.auditRunId,
            category: f.category,
            severity: f.severity,
            stripeObjectType: f.stripeObjectType,
            stripeObjectId: f.stripeObjectId,
            csvRowExternalId: f.csvRowExternalId,
            stripeValue: f.stripeValue,
            csvValue: f.csvValue,
            dollarImpactCents: f.dollarImpactCents,
            explanation: f.explanation,
            dedupeKey: f.dedupeKey,
          })),
        )
        .onConflictDoNothing({
          target: [driftFindings.auditRunId, driftFindings.dedupeKey],
        });
    }

    for (const batch of chunk(args.observedEndpoints, ENDPOINTS_CHUNK_SIZE)) {
      await tx
        .insert(webhookEndpointsObserved)
        .values(
          batch.map((o) => ({
            workspaceId: args.workspaceId,
            auditRunId: args.auditRunId,
            stripeEndpointId: toWebhookEndpointId(o.endpoint.id),
            url: o.endpoint.url,
            enabledEvents: o.endpoint.enabled_events,
            successRatio30d: o.successRatio30d.toFixed(4),
            lastFailureAt: o.lastFailureAt,
            isActive: o.endpoint.status === "enabled",
          })),
        )
        .onConflictDoNothing({
          target: [
            webhookEndpointsObserved.workspaceId,
            webhookEndpointsObserved.stripeEndpointId,
            webhookEndpointsObserved.auditRunId,
          ],
        });
    }
  });
}

// C10: 1000 rows × 12 cols = 12k binds, well under Postgres's 65,535 cap.
const FINDINGS_CHUNK_SIZE = 1000;
// Webhook endpoints are bounded by Stripe-account count (≤16 typically),
// but harmless to apply the same pattern.
const ENDPOINTS_CHUNK_SIZE = 1000;
