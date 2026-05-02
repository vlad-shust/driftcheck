// src/lib/jobs/inngest.ts
//
// Inngest client + the `audit.run.requested` event handler — now wired to
// the real `runScan` orchestrator (D2 detector lands findings as of
// iteration 2). D5+ will add the cron schedules (`hourly delta poll`,
// `nightly full reconcile`).

import { Inngest } from "inngest";
import { decryptBytes, decryptString } from "@/lib/crypto/sealed-box";
import { runScan } from "@/lib/recon/run-scan";
import { StripeClient } from "@/lib/recon/stripe-client";
import {
  buildLoadCsv,
  loadContext,
  markCompleted,
  markFailed,
  markRunning,
  persistFindings,
  setAuditPlanMap,
  setAuditRunPdf,
} from "@/lib/recon/db-adapters";
import { AuditRunId } from "@/lib/types/brand";
import type { AuditId, WorkspaceId } from "@/lib/types/brand";
import { generateAuditPdf } from "@/lib/pdf/generate";
import { uploadPdf } from "@/lib/storage/pdf";

const PDF_SIGNED_URL_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days, §7.7

export interface AuditRunRequestedEvent {
  name: "audit.run.requested";
  data: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  };
}

export const inngest = new Inngest({ id: "stripetruth" });

// Inngest v4 createFunction takes (config, handler) — triggers live inside config.
export const auditRunRequested = inngest.createFunction(
  {
    id: "audit-run-requested",
    triggers: [{ event: "audit.run.requested" }],
  },
  async ({ event, step }) => {
    const auditRunId = AuditRunId(String(event.data.auditRunId));
    return step.run("recon-runScan", async () => {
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
        generateAndStorePdf: async (args) => {
          const buffer = await generateAuditPdf({
            workspaceDisplayName: args.workspaceDisplayName,
            scanAt: args.scanAt,
            stripeAccountIdLast4: args.stripeAccountIdLast4,
            csvProvided: args.csvProvided,
            findings: args.findings,
            findingsCount: args.findingsCount,
            totalLeakageCents: args.totalLeakageCents,
            partialErrors: args.partialErrors,
          });
          const upload = await uploadPdf(
            args.workspaceId,
            args.auditRunId,
            buffer,
          );
          const expiresAt = new Date(
            args.scanAt.getTime() + PDF_SIGNED_URL_TTL_SECONDS * 1000,
          );
          await setAuditRunPdf(args.auditRunId, upload.path, expiresAt);
        },
      });
    });
  },
);

export const allFunctions = [auditRunRequested];
