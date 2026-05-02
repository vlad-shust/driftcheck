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
} from "@/lib/recon/db-adapters";
import { AuditRunId } from "@/lib/types/brand";
import type { AuditId, WorkspaceId } from "@/lib/types/brand";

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
      });
    });
  },
);

export const allFunctions = [auditRunRequested];
