// src/lib/jobs/recon-deps.ts
//
// Shared factory that builds the `RunScanDeps` object for `runScan`.
// Both the V1 manual `audit.run.requested` handler and the V1.5 nightly
// monitor scan need the same wiring: read libsodium keys + Stripe API
// version from env, construct a customer-side `StripeClient`, and forward
// to the db-adapters. Factored here so adding new triggers in V1.5+
// doesn't grow the duplication.

import { decryptBytes, decryptString } from "@/lib/crypto/sealed-box";
import {
  buildLoadCsv,
  loadContext,
  markCompleted,
  markFailed,
  markRunning,
  persistFindings,
  setAuditPlanMap,
} from "@/lib/recon/db-adapters";
import type { RunScanDeps } from "@/lib/recon/run-scan";
import { StripeClient } from "@/lib/recon/stripe-client";

export function buildReconDeps(): RunScanDeps {
  const pubKey = process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
  const secKey = process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"];
  const stripeApiVersion = process.env["STRIPE_API_VERSION"];
  if (!pubKey || !secKey) {
    throw new Error(
      "LIBSODIUM_RECIPIENT_{PUBLIC,SECRET}_KEY are required to decrypt the Stripe key. Set them in .env.local.",
    );
  }
  return {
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
        listPaidInvoicesSince: (since) => client.listPaidInvoicesSince(since),
        listSubscriptionsForCustomer: (id) =>
          client.listSubscriptionsForCustomer(id),
        listSubscriptionsCreatedSince: (since) =>
          client.listSubscriptionsCreatedSince(since),
        listActiveSubscriptions: () => client.listActiveSubscriptions(),
      };
    },
    markRunning,
    persistFindings,
    markCompleted,
    markFailed,
    setAuditPlanMap,
  };
}
