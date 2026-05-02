// src/lib/recon/db-adapters.ts

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { chunk } from "@/lib/util/chunk";
import {
  auditRuns,
  audits,
  driftFindings,
  webhookEndpointsObserved,
  workspaces,
} from "@/lib/db/schema";
import {
  AuditId,
  WorkspaceId as toWorkspaceId,
  WebhookEndpointId as toWebhookEndpointId,
} from "@/lib/types/brand";
import type { AuditRunId, PriceId } from "@/lib/types/brand";
import type { Finding, StripeWebhookEndpoint } from "./types";
import { buildIndexedCsv, type IndexedCsv } from "./csv-index";
import { loadCsvFromStorage } from "@/lib/csv/from-storage";
import { downloadEncryptedCsv } from "@/lib/storage/csv";
import { parseCsv } from "@/lib/csv/parser";

export async function loadContext(auditRunId: AuditRunId): Promise<{
  workspaceId: ReturnType<typeof toWorkspaceId>;
  auditId: AuditId;
  encryptedStripeKey: string;
  csvBlobRef: string | null;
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

/** Throws on download/decrypt/parse failure. */
export function buildLoadCsv(decryptBytes: (cipher: Uint8Array) => Promise<Uint8Array>): (
  blobRef: string,
) => Promise<IndexedCsv> {
  return async (blobRef) => {
    const result = await loadCsvFromStorage(blobRef, {
      download: downloadEncryptedCsv,
      decryptBytes,
      parse: parseCsv,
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
