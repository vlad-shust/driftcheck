// src/lib/email/send.ts
//
// Audit-ready email orchestrator. Mirrors runScan's dep-injection pattern:
// the Inngest handler wires production adapters; tests stub everything.
//
// Lifecycle within Inngest's `step.run("send-email", ...)`:
//   1. Skip if `emailed_to_user_at` is already set (visibility check; Inngest
//      step replay also gates this, but the DB flag drives the status-page
//      "Also sent to your inbox" tag).
//   2. Mint a fresh PDF download URL (5-min poll TTL is too short for an
//      email; we mint a 7-day signed URL just for the email).
//   3. Render → send → mark.
//   4. On `transient: false` (4xx) — log + return. Throwing would retry a
//      permanent failure forever.
//   5. On `transient: true` (5xx / network) — throw. Inngest retries the
//      step with exponential backoff (default 4 attempts).

import type { AuditRunId } from "@/lib/types/brand";
import { AUDITS_FROM_HEADER, BRAND_URL, SUPPORT_EMAIL } from "@/lib/brand";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { appendEmailError } from "@/lib/recon/db-adapters";
import { pickVariant, renderAuditEmail } from "./render";
import { sendEmail, type SendEmailResult } from "./resend-client";

/** Email TTL (longer than the polling-endpoint mint; this URL goes in user inbox). */
const EMAIL_PDF_URL_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days, §7.7 / plan IA

export interface SendAuditEmailContext {
  auditRunId: AuditRunId;
  /** Already-sent flag from the row. Skip and return when truthy. */
  emailedToUserAt: Date | null;
  /** User email. Null only for legacy anonymous rows (email is now required
   *  at intake) — the step skips rather than send. */
  recipientEmail: string | null;
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: string[] | null;
  stripeAccountIdLast4: string;
  /** PDF storage path (`pdfs/{ws}/{run}.pdf`). Email step skips if null. */
  pdfBlobRef: string | null;
}

export interface SendAuditEmailDeps {
  /** Loads the row + workspace + user email for the run. */
  loadContext: (auditRunId: AuditRunId) => Promise<SendAuditEmailContext>;
  /** Mint a fresh signed URL for the PDF. Returns null in dev / local mode. */
  mintPdfUrl: (
    blobRef: string,
    ttlSeconds: number,
  ) => Promise<string | null>;
  /** SDK call — defaults to the live Resend client at the boundary. */
  send?: typeof sendEmail;
  /** Stamp `emailed_to_user_at = now()` after a successful send. */
  markEmailSent: (auditRunId: AuditRunId) => Promise<boolean>;
}

export type SendAuditEmailResult =
  | {
      ok: true;
      skipped:
        | "already-sent"
        | "no-pdf"
        | "no-recipient"
        | "no-pdf-url";
    }
  | { ok: true; sent: true; messageId: string | null }
  | { ok: false; permanent: true; status: number; message: string };

/**
 * Orchestrate the audit-ready email. Throws ONLY on `transient: true` Resend
 * failures so Inngest retries; every other path returns a structured result
 * the handler can short-circuit on.
 */
export async function sendAuditEmail(
  auditRunId: AuditRunId,
  deps: SendAuditEmailDeps,
): Promise<SendAuditEmailResult> {
  const ctx = await deps.loadContext(auditRunId);

  if (ctx.emailedToUserAt !== null) {
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] already-sent — skipping",
      loggerSafe({ auditRunId }),
    );
    return { ok: true, skipped: "already-sent" };
  }

  if (ctx.pdfBlobRef === null) {
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] no PDF blob — skipping (PDF step failed or pending)",
      loggerSafe({ auditRunId }),
    );
    return { ok: true, skipped: "no-pdf" };
  }

  if (!ctx.recipientEmail) {
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] no recipient email on workspace — skipping",
      loggerSafe({ auditRunId }),
    );
    return { ok: true, skipped: "no-recipient" };
  }

  const pdfUrl = await deps.mintPdfUrl(
    ctx.pdfBlobRef,
    EMAIL_PDF_URL_TTL_SECONDS,
  );
  if (pdfUrl === null) {
    // Local-storage mode (no Supabase) returns null. Skip rather than
    // mail an "about:blank" link to nowhere. Production mintPdfUrl throws
    // on real failures, which we let propagate as transient.
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] no signed PDF url (local-storage mode) — skipping",
      loggerSafe({ auditRunId }),
    );
    return { ok: true, skipped: "no-pdf-url" };
  }
  // G04: mail the STABLE re-minting route, not the raw 7-day signed URL. The
  // signed-URL mint above still gates send (null → local-storage mode → skip),
  // but the link the user clicks is `/api/audit-runs/<id>/pdf`, which mints a
  // fresh short-lived URL on every click and 302s to it — so the email link
  // never expires (the PDF blob lives 90 days). The old raw signed URL
  // dead-ended on a bare Supabase "token expired" page after 7 days.
  const downloadUrl = `${BRAND_URL}/api/audit-runs/${auditRunId}/pdf`;

  const variant = pickVariant({
    findingsCount: ctx.findingsCount,
    partialErrors: ctx.partialErrors,
  });

  const rendered = await renderAuditEmail({
    variant,
    findingsCount: ctx.findingsCount,
    totalLeakageCents: ctx.totalLeakageCents,
    pdfDownloadUrl: downloadUrl,
    stripeAccountIdLast4: ctx.stripeAccountIdLast4,
  });

  const sender = deps.send ?? sendEmail;
  let result: SendEmailResult;
  try {
    result = await sender({
      from: AUDITS_FROM_HEADER,
      to: ctx.recipientEmail,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      replyTo: SUPPORT_EMAIL,
    });
  } catch (err) {
    // The wrapper itself shouldn't throw, but defend against it: treat as
    // transient so Inngest retries.
    const msg = describeError(err);
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] sender threw — retrying via Inngest",
      loggerSafe({ auditRunId, error: msg }),
    );
    throw err;
  }

  if (result.ok) {
    // The send already succeeded. If the DB stamp fails we MUST NOT throw,
    // because Inngest would replay the step and re-send the email — the
    // idempotency check above keys off `emailed_to_user_at`. Log loudly
    // instead; the only consequence is the status-page "Also sent to your
    // inbox" tag may be missing for this run.
    try {
      await deps.markEmailSent(auditRunId);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        "[sendAuditEmail] CRITICAL: markEmailSent failed AFTER successful send — DB will not show emailed_to_user_at; do NOT retry",
        loggerSafe({
          auditRunId,
          messageId: result.id,
          error: describeError(err),
        }),
      );
    }
    return { ok: true, sent: true, messageId: result.id };
  }

  if (result.transient) {
    // eslint-disable-next-line no-console
    console.warn(
      "[sendAuditEmail] transient failure — Inngest will retry",
      loggerSafe({
        auditRunId,
        status: result.status,
        message: result.message,
      }),
    );
    throw new Error(
      `Resend transient failure ${result.status}: ${result.message}`,
    );
  }

  // eslint-disable-next-line no-console
  console.warn(
    "[sendAuditEmail] permanent 4xx — logged, not retrying",
    loggerSafe({
      auditRunId,
      status: result.status,
      message: result.message,
    }),
  );
  await appendEmailError(
    auditRunId,
    `permanent ${result.status}: ${scrubString(result.message)}`,
  ).catch(() => {});
  return {
    ok: false,
    permanent: true,
    status: result.status,
    message: result.message,
  };
}
