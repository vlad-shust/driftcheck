// scripts/smoke-stripe.ts
//
// One-off smoke test that exercises StripeClient + probeRestrictedKey
// against REAL Stripe (test mode). Reads the key from STRIPE_RK env var
// so it's not committed.
//
// Run: STRIPE_RK=rk_test_... npx tsx scripts/smoke-stripe.ts

import { StripeClient } from "../src/lib/recon/stripe-client";
import { probeRestrictedKey } from "../src/lib/stripe/probe";

async function main(): Promise<void> {
  const apiKey = process.env["STRIPE_RK"];
  if (!apiKey || !apiKey.startsWith("rk_test_")) {
    console.error("Set STRIPE_RK=rk_test_... before running.");
    process.exit(1);
  }

  console.log("=== probeRestrictedKey ===");
  const probe = await probeRestrictedKey(apiKey, { fetch: globalThis.fetch });
  console.log(JSON.stringify(probe, null, 2));
  if (!probe.ok) {
    console.error("Probe failed; aborting.");
    process.exit(1);
  }

  console.log("\n=== StripeClient via paginator ===");
  const client = new StripeClient({ fetch: globalThis.fetch, apiKey });

  console.log("listWebhookEndpoints…");
  let endpoints = 0;
  for await (const _ep of client.listWebhookEndpoints()) endpoints++;
  console.log(`  ${endpoints} endpoint(s)`);

  console.log("listSubscriptionsCreatedSince(90d)…");
  const since = Math.floor(Date.now() / 1000) - 90 * 86400;
  let subs = 0;
  const subStatuses: Record<string, number> = {};
  for await (const s of client.listSubscriptionsCreatedSince(since)) {
    subs++;
    subStatuses[s.status] = (subStatuses[s.status] ?? 0) + 1;
  }
  console.log(`  ${subs} sub(s) — ${JSON.stringify(subStatuses)}`);

  console.log("listPaidInvoicesSince(90d)…");
  let invoices = 0;
  let totalPaid = 0;
  for await (const inv of client.listPaidInvoicesSince(since)) {
    invoices++;
    totalPaid += inv.amount_paid;
  }
  console.log(`  ${invoices} invoice(s), total amount_paid=${totalPaid} cents`);

  console.log("listEventsSince(30d)…");
  const events_since = Math.floor(Date.now() / 1000) - 30 * 86400;
  let events = 0;
  const evTypes: Record<string, number> = {};
  for await (const ev of client.listEventsSince(events_since)) {
    events++;
    evTypes[ev.type] = (evTypes[ev.type] ?? 0) + 1;
  }
  console.log(`  ${events} event(s) — ${JSON.stringify(evTypes)}`);

  console.log("\n=== summary ===");
  console.log(`account: ${probe.accountId}`);
  console.log(`scopes ok: customers=${probe.customersReadable} webhooks=${probe.webhookEndpointsReadable}`);
  console.log(`data: ${endpoints} endpoints, ${subs} subs, ${invoices} paid invoices, ${events} events`);
}

main().catch((err) => {
  console.error("smoke FAILED:", err);
  process.exit(1);
});
