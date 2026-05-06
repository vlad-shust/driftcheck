// scripts/seed-stripe.ts
//
// Seed a Stripe test-mode sandbox with a deterministic mix of customers,
// subscriptions, paid invoices, and webhook endpoints. Designed to make
// every detector (D1–D7) fire when paired with the matched CSV.
//
// Reads sk_test_... from /tmp/.dc-stripe-sk (mode 600, outside repo).
// Run: npx tsx scripts/seed-stripe.ts
//
// Idempotency: each run creates new objects (not deduped). Re-running
// will just add more. To start fresh, delete the test mode data via
// dashboard → Developers → Test mode data → Delete all (or the API).

import Stripe from "stripe";
import { readFileSync } from "node:fs";

const SK = readFileSync("/tmp/.dc-stripe-sk", "utf8").trim();
if (!SK.startsWith("sk_test_")) {
  console.error("Refusing to run without an sk_test_ key.");
  process.exit(1);
}

// SDK uses its own bundled default apiVersion; no need to pin here for a
// one-off seed.
const stripe = new Stripe(SK);

interface SeededCustomer {
  id: string;
  email: string;
  intent: string; // "active" | "canceled" | "past_due" | "ghost_active" | "ghost_one_time"
  subId?: string;
}

async function main(): Promise<void> {
  console.log("=== seeding sandbox ===\n");

  // 1) Product + prices (one of each tier)
  console.log("creating product + 2 prices…");
  const product = await stripe.products.create({
    name: "Driftcheck Smoke Test Plan",
  });
  const priceStarter = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 900,
    recurring: { interval: "month" },
    nickname: "starter",
  });
  const pricePro = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 2900,
    recurring: { interval: "month" },
    nickname: "pro",
  });
  console.log(`  product=${product.id} starter=${priceStarter.id} pro=${pricePro.id}\n`);

  const seeded: SeededCustomer[] = [];

  // 2) 5 active subs (succeeded card)
  console.log("creating 5 active subs…");
  for (let i = 1; i <= 5; i++) {
    const email = `active${i}@dcsmoke.test`;
    const cus = await stripe.customers.create({
      email,
      payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" },
    });
    const sub = await stripe.subscriptions.create({
      customer: cus.id,
      items: [{ price: i % 2 === 0 ? priceStarter.id : pricePro.id }],
      payment_behavior: "default_incomplete",
      payment_settings: { save_default_payment_method: "on_subscription" },
      expand: ["latest_invoice.payment_intent"],
    });
    // Pay the first invoice (test mode auto-pays via the test card)
    const inv = sub.latest_invoice as Stripe.Invoice & { id: string };
    await stripe.invoices.pay(inv.id, { paid_out_of_band: true });
    seeded.push({
      id: cus.id,
      email,
      intent: "active",
      subId: sub.id,
    });
    console.log(`  ${i}. ${email} → ${sub.id}`);
  }

  // 3) 2 canceled subs (create then cancel)
  console.log("\ncreating 2 canceled subs…");
  for (let i = 1; i <= 2; i++) {
    const email = `canceled${i}@dcsmoke.test`;
    const cus = await stripe.customers.create({
      email,
      payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" },
    });
    const sub = await stripe.subscriptions.create({
      customer: cus.id,
      items: [{ price: pricePro.id }],
      payment_behavior: "default_incomplete",
      payment_settings: { save_default_payment_method: "on_subscription" },
      expand: ["latest_invoice"],
    });
    const inv = sub.latest_invoice as Stripe.Invoice & { id: string };
    await stripe.invoices.pay(inv.id, { paid_out_of_band: true });
    const canceled = await stripe.subscriptions.cancel(sub.id);
    seeded.push({
      id: cus.id,
      email,
      intent: "canceled",
      subId: canceled.id,
    });
    console.log(`  ${i}. ${email} → ${canceled.id} (status=${canceled.status})`);
  }

  // 4) 2 past_due subs (declined card → first payment fails → past_due after retry)
  console.log("\ncreating 2 past_due subs (declined card)…");
  for (let i = 1; i <= 2; i++) {
    const email = `pastdue${i}@dcsmoke.test`;
    const cus = await stripe.customers.create({
      email,
      payment_method: "pm_card_chargeCustomerFail",
      invoice_settings: { default_payment_method: "pm_card_chargeCustomerFail" },
    });
    // Create the sub; first invoice will fail because card always declines
    const sub = await stripe.subscriptions.create({
      customer: cus.id,
      items: [{ price: pricePro.id }],
      collection_method: "charge_automatically",
    });
    seeded.push({
      id: cus.id,
      email,
      intent: "past_due",
      subId: sub.id,
    });
    console.log(`  ${i}. ${email} → ${sub.id} (status=${sub.status})`);
  }

  // 5) 3 "ghost" customers (in CSV vs Stripe is the inverse — we need
  // Stripe paid customers MISSING from CSV → ghost finding D5).
  console.log("\ncreating 3 ghost customers (Stripe paid, will be absent from CSV)…");
  for (let i = 1; i <= 3; i++) {
    const email = `ghost${i}@dcsmoke.test`;
    const cus = await stripe.customers.create({
      email,
      payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" },
    });
    // Create + pay a one-time invoice (no subscription) — D5 picks these up
    // via aggregateds-from-paid-invoices.
    const inv = await stripe.invoices.create({
      customer: cus.id,
      collection_method: "send_invoice",
      days_until_due: 30,
    });
    await stripe.invoiceItems.create({
      customer: cus.id,
      invoice: inv.id,
      amount: 4900,
      currency: "usd",
      description: "One-time setup",
    });
    const finalized = await stripe.invoices.finalizeInvoice(inv.id);
    await stripe.invoices.pay(finalized.id, { paid_out_of_band: true });
    seeded.push({
      id: cus.id,
      email,
      intent: "ghost_one_time",
    });
    console.log(`  ${i}. ${email} → ${cus.id} (paid ${finalized.id})`);
  }

  // 6) Two webhook endpoints (for D2 — we'll also tweak one to look broken)
  console.log("\ncreating 2 webhook endpoints…");
  const ep1 = await stripe.webhookEndpoints.create({
    url: "https://hooks.dcsmoke.test/healthy",
    enabled_events: ["customer.subscription.updated", "invoice.payment_failed"],
  });
  const ep2 = await stripe.webhookEndpoints.create({
    url: "https://hooks.dcsmoke.test/silent",
    enabled_events: ["*"],
  });
  console.log(`  ${ep1.id} ${ep1.url}`);
  console.log(`  ${ep2.id} ${ep2.url}`);

  // 7) Print machine-readable summary so the matched-CSV script can read it
  console.log("\n=== SEEDED ===");
  console.log(JSON.stringify({
    product: product.id,
    priceStarter: priceStarter.id,
    pricePro: pricePro.id,
    customers: seeded,
    webhookEndpoints: [ep1.id, ep2.id],
  }, null, 2));
}

main().catch((err) => {
  console.error("seed FAILED:", err);
  process.exit(1);
});
