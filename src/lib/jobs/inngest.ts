// src/lib/jobs/inngest.ts
//
// Inngest worker handlers. The lightweight `inngest` client itself lives in
// `./inngest-client` so route handlers that only need to fire events don't
// pull in this module's heavy deps (Playwright, react-dom/server, Resend).
// The Inngest serve endpoint at `/api/inngest` is the only consumer of the
// handlers exported here.
//
// Iteration 13: split the audit-run pipeline into 3 explicit Inngest steps
// (recon → pdf → email). Each step's failure mode is independent — a Resend
// hiccup never re-pulls the 5-way Stripe data; a PDF retry never re-renders
// findings. Inngest persists step results so retries resume from the failed
// step.

import { decryptBytes, decryptString } from "@/lib/crypto/sealed-box";
import { runScan } from "@/lib/recon/run-scan";
import { StripeClient } from "@/lib/recon/stripe-client";
import {
  buildLoadCsv,
  loadAuditRunForEmail,
  loadAuditRunForPdf,
  loadContext,
  markCompleted,
  markEmailSent,
  markFailed,
  markRunning,
  persistFindings,
  setAuditPlanMap,
} from "@/lib/recon/db-adapters";
import { AuditRunId } from "@/lib/types/brand";
import { inngest } from "./inngest-client";
export { inngest } from "./inngest-client";
export type { AuditRunRequestedEvent } from "./inngest-client";
import { generateAndStorePdf } from "./generate-pdf-step";
import { sendAuditEmail } from "@/lib/email/send";
import { getPdfSignedUrl } from "@/lib/storage/pdf";
import { loggerSafe } from "@/lib/log/safe";

// Inngest v4 createFunction takes (config, handler) — triggers live inside config.
export const auditRunRequested = inngest.createFunction(
  {
    id: "audit-run-requested",
    triggers: [{ event: "audit.run.requested" }],
  },
  async ({ event, step }) => {
    const auditRunId = AuditRunId(String(event.data.auditRunId));

    // ── Step 1: recon ─────────────────────────────────────────────────────
    // Pure detector run. Side effects are bounded to audit_runs +
    // drift_findings DB writes (markRunning, persistFindings, markCompleted).
    // Returns the recon result; PDF + email steps run only on `ok: true`.
    const result = await step.run("runScan", async () => {
      const pubKey = process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
      const secKey = process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"];
      const stripeApiVersion = process.env["STRIPE_API_VERSION"];
      if (!pubKey || !secKey) {
        throw new Error(
          "LIBSODIUM_RECIPIENT_{PUBLIC,SECRET}_KEY are required to decrypt the Stripe key. Set them in .env.local.",
        );
      }
      return runScan(auditRunId, {
        loadContext,
        decryptKey: (cipher) => decryptString(cipher, pubKey, secKey),
        loadCsv: buildLoadCsv((cipher) => decryptBytes(cipher, pubKey, secKey)),
        buildStripeClient: (apiKey) => {
          const client = new StripeClient({
            fetch: globalThis.fetch,
            apiKey,
            ...(stripeApiVersion ? { apiVersion: stripeApiVersion } : {}),
          });
          return {
            listWebhookEndpoints: () => client.listWebhookEndpoints(),
            listEventsSince: (since) => client.listEventsSince(since),
            listPaidInvoicesSince: (since) =>
              client.listPaidInvoicesSince(since),
            listSubscriptionsForCustomer: (id) =>
              client.listSubscriptionsForCustomer(id),
            listSubscriptionsCreatedSince: (since) =>
              client.listSubscriptionsCreatedSince(since),
          };
        },
        markRunning,
        persistFindings,
        markCompleted,
        markFailed,
        setAuditPlanMap,
      });
    });

    if (!result.ok) return result;

    // ── Step 2: PDF ──────────────────────────────────────────────────────
    // Reload the audit run row + persisted findings so this step is
    // idempotent on retry (findings are durable post-recon; the in-memory
    // result returned from step 1 isn't carried in Inngest replay payloads
    // beyond what's serialized as the step return value).
    const pdfRes = await step.run("generate-pdf", async () => {
      const ctx = await loadAuditRunForPdf(auditRunId);
      if (ctx === null) {
        // eslint-disable-next-line no-console
        console.warn(
          "[inngest/generate-pdf] audit_run vanished post-recon — skipping",
          loggerSafe({ auditRunId }),
        );
        return null;
      }
      return generateAndStorePdf({
        workspaceId: ctx.workspaceId,
        auditRunId,
        workspaceDisplayName: ctx.workspaceDisplayName,
        stripeAccountIdLast4: ctx.stripeAccountIdLast4,
        csvProvided: ctx.csvProvided,
        scanAt: ctx.scanAt,
        findings: ctx.findings,
        findingsCount: ctx.findingsCount,
        totalLeakageCents: ctx.totalLeakageCents,
        partialErrors: ctx.partialErrors,
      });
    });

    if (pdfRes === null) {
      // PDF step failed (logged inside generateAndStorePdf). Audit row is
      // already `completed`; we skip email this run rather than send "your
      // audit is ready (no link)". A V1.5 `pdf_resend` cron retries the
      // pipeline.
      return { ok: true, pdfSkipped: true };
    }

    // ── Step 3: email ─────────────────────────────────────────────────────
    // Loads recipient + counts; renders HTML/text; sends via Resend; marks
    // emailed_to_user_at on success. Throws on transient (5xx) so Inngest
    // retries the email step alone — recon + PDF are not redone.
    await step.run("send-email", async () => {
      return sendAuditEmail(auditRunId, {
        loadContext: async (id) => {
          const ctx = await loadAuditRunForEmail(id);
          if (ctx === null) {
            // Vanished row — surface as no-pdf skip; the flag handles the
            // missing-recipient case the same way.
            return {
              auditRunId: id,
              emailedToUserAt: null,
              recipientEmail: "",
              findingsCount: 0,
              totalLeakageCents: 0,
              partialErrors: null,
              stripeAccountIdLast4: "????",
              pdfBlobRef: null,
            };
          }
          return { auditRunId: id, ...ctx };
        },
        mintPdfUrl: (blobRef, ttl) => getPdfSignedUrl(blobRef, ttl),
        markEmailSent,
      });
    });

    return { ok: true };
  },
);

export const allFunctions = [auditRunRequested];
