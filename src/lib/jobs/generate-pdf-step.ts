// src/lib/jobs/generate-pdf-step.ts
//
// PDF generation step. Extracted out of `runScan` (which now returns a pure
// recon result) and out of `inngest.ts` (which orchestrates the 3-step flow).
// Same swallow-errors semantics as the prior in-runScan implementation: a
// Playwright/storage hiccup must not retroactively fail an otherwise-
// successful audit. Returns null on failure so the caller can decide
// whether to skip the email step (per plan: PDF failure → no email this
// run; status page still shows findings).
//
// This module deliberately stays thin — it composes existing primitives
// (`generateAuditPdf`, `uploadPdf`, `setAuditRunPdf`) and owns only the
// signed-URL TTL constant + the error-swallow contract.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { Finding } from "@/lib/recon/types";
import { generateAuditPdf } from "@/lib/pdf/generate";
import { uploadPdf } from "@/lib/storage/pdf";
import { appendPdfError, setAuditRunPdf } from "@/lib/recon/db-adapters";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe, scrubString } from "@/lib/log/safe";

const PDF_SIGNED_URL_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days, §7.7

export interface GenerateAndStorePdfArgs {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  workspaceDisplayName: string | null;
  stripeAccountIdLast4: string;
  csvProvided: boolean;
  scanAt: Date;
  findings: readonly Finding[];
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: string[] | null;
  /** Spec 7: deep-link target for the PDF's last-page CTA. Built upstream
   *  via `buildUpgradeUrl({ email, auditRunId })`. */
  upgradeUrl: string;
}

export interface GenerateAndStorePdfDeps {
  /** Defaults to the production `generateAuditPdf` (Playwright). Tests stub. */
  generate?: typeof generateAuditPdf;
  /** Defaults to the production `uploadPdf` (Supabase / local fallback). */
  upload?: typeof uploadPdf;
  /** Defaults to the production DB adapter that writes pdf_blob_ref + ttl. */
  persist?: typeof setAuditRunPdf;
}

export interface PdfStepResult {
  pdfPath: string;
  signedUrlExpiresAt: Date;
}

/**
 * Generate, upload, and persist the PDF for a completed audit run. Returns
 * `null` on any failure — caller should log + skip the email step. Does
 * NOT throw: an Inngest step.run that throws would retry the whole step,
 * but a PDF generation failure is permanent for this run (Playwright OOM,
 * malformed React tree, storage 4xx) and retrying buys nothing. The
 * `pdf_resend` cron (V1.5) will retry the full pipeline if needed.
 */
export async function generateAndStorePdf(
  args: GenerateAndStorePdfArgs,
  deps: GenerateAndStorePdfDeps = {},
): Promise<PdfStepResult | null> {
  const generate = deps.generate ?? generateAuditPdf;
  const upload = deps.upload ?? uploadPdf;
  const persist = deps.persist ?? setAuditRunPdf;

  try {
    const buffer = await generate({
      workspaceDisplayName: args.workspaceDisplayName,
      scanAt: args.scanAt,
      stripeAccountIdLast4: args.stripeAccountIdLast4,
      csvProvided: args.csvProvided,
      findings: args.findings,
      findingsCount: args.findingsCount,
      totalLeakageCents: args.totalLeakageCents,
      partialErrors: args.partialErrors,
      upgradeUrl: args.upgradeUrl,
    });
    const uploaded = await upload(args.workspaceId, args.auditRunId, buffer);
    const expiresAt = new Date(
      args.scanAt.getTime() + PDF_SIGNED_URL_TTL_SECONDS * 1000,
    );
    await persist(args.auditRunId, uploaded.path, expiresAt);
    return { pdfPath: uploaded.path, signedUrlExpiresAt: expiresAt };
  } catch (err) {
    const errStr = describeError(err);
    // eslint-disable-next-line no-console
    console.warn(
      "[generateAndStorePdf] failed — audit stays completed, email step will skip",
      loggerSafe({ auditRunId: args.auditRunId, error: errStr }),
    );
    // Persist the (scrubbed) error to audit_runs.partial_errors so it's
    // queryable via /api/audit-runs/{id} for prod diagnosis. Best-effort —
    // a DB failure here can't recover the PDF anyway.
    await appendPdfError(args.auditRunId, scrubString(errStr)).catch(() => {});
    return null;
  }
}
