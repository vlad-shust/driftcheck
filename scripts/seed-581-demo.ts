// scripts/seed-581-demo.ts
//
// Seed a Stripe TEST-mode sandbox that, paired with `driftcheck-demo-581.csv`,
// makes a Driftcheck audit report EXACTLY $581.00 of leakage. Built for a demo
// video.
//
//   Total = $581.00
//   ├─ D5 ghost (Stripe paid, missing from CSV)   $150 + $120 + $80 = $350
//   └─ D7 period-end drift (mrr_cents × 0.20)      $100 +  $80 + $51 = $231
//   plus $0 narrative findings (D3 leaked-service + D1 silent-webhook on
//   the ghosts) that don't change the total.
//
// SAFETY: refuses anything that is not an sk_test_ key. NEVER point this at a
// live account — it CREATES customers, subscriptions and invoices.
//
// Key: reads sk_test_... from $STRIPE_SK, else from /tmp/.dc-stripe-sk (mode 600).
// Run: STRIPE_SK=sk_test_... npx tsx scripts/seed-581-demo.ts
//
// Idempotent by email: re-running skips any customer that already exists, so a
// second run won't double the total. For a clean $581, seed into a FRESH test
// account (Dashboard → Developers → Test data → Delete all) so no pre-existing
// subscriptions/invoices/coupons add their own findings.

import Stripe from "stripe";
import { readFileSync } from "node:fs";

function loadKey(): string {
  const fromEnv = process.env.STRIPE_SK?.trim();
  if (fromEnv) return fromEnv;
  try {
    return readFileSync("/tmp/.dc-stripe-sk", "utf8").trim();
  } catch {
    return "";
  }
}

const SK = loadKey();
if (!SK.startsWith("sk_test_")) {
  console.error(
    "Refusing to run without an sk_test_ key. Set STRIPE_SK=sk_test_... (this script writes data — never run it against live).",
  );
  process.exit(1);
}

const stripe = new Stripe(SK);

const CARD = "pm_card_visa"; // succeeds + far-future expiry (keeps D9 quiet)

// Emails are the join key with driftcheck-demo-581.csv. Keep them in sync.
const GHOST_ACTIVE = [
  { email: "ghost-active-1@driftdemo.test", amountCents: 15000 }, // → D5 $150 (critical)
  { email: "ghost-active-2@driftdemo.test", amountCents: 12000 }, // → D5 $120 (critical)
] as const;
const GHOST_ONETIME = {
  email: "ghost-onetime-1@driftdemo.test",
  amountCents: 8000, // → D5 $80 (high)
} as const;
// drift-* / leaked-* are present in the CSV; the seed only needs an active sub
// per email. D7's dollar comes from the CSV's mrr_cents, not this price.
const PRESENT = [
  "drift-1@driftdemo.test", // CSV mrr 50000 → D7 $100
  "drift-2@driftdemo.test", // CSV mrr 40000 → D7 $80
  "drift-3@driftdemo.test", // CSV mrr 25500 → D7 $51
  "leaked-1@driftdemo.test", // CSV status canceled, Stripe active → D3 (leaked service, $0)
] as const;

async function customerExists(email: string): Promise<boolean> {
  const found = await stripe.customers.list({ email, limit: 1 });
  return found.data.length > 0;
}

async function createPaidActiveSub(
  email: string,
  priceId: string,
): Promise<{ customerId: string; subId: string }> {
  const cus = await stripe.customers.create({
    email,
    payment_method: CARD,
    invoice_settings: { default_payment_method: CARD },
  });
  // Default PM is a succeeding test card → first invoice auto-pays → active.
  const sub = await stripe.subscriptions.create({
    customer: cus.id,
    items: [{ price: priceId }],
  });
  return { customerId: cus.id, subId: sub.id };
}

async function createPaidOneTime(
  email: string,
  amountCents: number,
): Promise<string> {
  const cus = await stripe.customers.create({
    email,
    payment_method: CARD,
    invoice_settings: { default_payment_method: CARD },
  });
  await stripe.invoiceItems.create({
    customer: cus.id,
    amount: amountCents,
    currency: "usd",
    description: "One-time setup",
  });
  const inv = await stripe.invoices.create({
    customer: cus.id,
    collection_method: "charge_automatically",
  });
  const invId = inv.id;
  if (invId === undefined) throw new Error("invoice has no id");
  const finalized = await stripe.invoices.finalizeInvoice(invId);
  const finalizedId = finalized.id;
  if (finalizedId === undefined) throw new Error("finalized invoice has no id");
  await stripe.invoices.pay(finalizedId); // charges the test card → paid
  return cus.id;
}

async function main(): Promise<void> {
  console.log("=== seeding $581 demo into Stripe test mode ===\n");

  // Skip everything if it already looks seeded (idempotent re-runs).
  const allEmails = [
    ...GHOST_ACTIVE.map((g) => g.email),
    GHOST_ONETIME.email,
    ...PRESENT,
  ];
  const present = await Promise.all(allEmails.map(customerExists));
  const missing = allEmails.filter((_, i) => present[i] === false);
  if (missing.length === 0) {
    console.log("All demo customers already exist — nothing to do.");
    console.log("(To re-seed, delete test data first: Dashboard → Developers → Test data → Delete all.)");
    return;
  }
  if (missing.length < allEmails.length) {
    console.log(
      `Partial seed detected — ${allEmails.length - missing.length}/${allEmails.length} already exist. ` +
        "For an exact $581, wipe test data and re-run on a clean account.\n",
    );
  }

  console.log("creating product + prices…");
  const product = await stripe.products.create({ name: "Driftcheck Demo Plan" });
  const price150 = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 15000,
    recurring: { interval: "month" },
    nickname: "ghost-150",
  });
  const price120 = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 12000,
    recurring: { interval: "month" },
    nickname: "ghost-120",
  });
  const price29 = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 2900,
    recurring: { interval: "month" },
    nickname: "present-29",
  });
  console.log(`  product=${product.id}\n`);

  const summary: Array<{ email: string; role: string; ids: string }> = [];

  // D5 ghost-active: active sub + paid invoice, email absent from CSV.
  for (const g of GHOST_ACTIVE) {
    if (await customerExists(g.email)) {
      console.log(`  skip (exists): ${g.email}`);
      continue;
    }
    const priceId = g.amountCents === 15000 ? price150.id : price120.id;
    const { customerId, subId } = await createPaidActiveSub(g.email, priceId);
    summary.push({
      email: g.email,
      role: `D5 ghost-active $${g.amountCents / 100}`,
      ids: `${customerId} / ${subId}`,
    });
    console.log(`  ghost-active ${g.email} → ${customerId}`);
  }

  // D5 ghost-one-time: paid one-time invoice, no sub, absent from CSV.
  if (!(await customerExists(GHOST_ONETIME.email))) {
    const cid = await createPaidOneTime(
      GHOST_ONETIME.email,
      GHOST_ONETIME.amountCents,
    );
    summary.push({
      email: GHOST_ONETIME.email,
      role: `D5 ghost-one-time $${GHOST_ONETIME.amountCents / 100}`,
      ids: cid,
    });
    console.log(`  ghost-one-time ${GHOST_ONETIME.email} → ${cid}`);
  } else {
    console.log(`  skip (exists): ${GHOST_ONETIME.email}`);
  }

  // Present customers: active sub each. CSV drives D7 ($100/$80/$51) and D3.
  for (const email of PRESENT) {
    if (await customerExists(email)) {
      console.log(`  skip (exists): ${email}`);
      continue;
    }
    const { customerId, subId } = await createPaidActiveSub(email, price29.id);
    summary.push({
      email,
      role: email.startsWith("leaked") ? "D3 leaked-service ($0)" : "D7 drift",
      ids: `${customerId} / ${subId}`,
    });
    console.log(`  present ${email} → ${customerId}`);
  }

  console.log("\n=== SEEDED ===");
  for (const s of summary) {
    console.log(`  ${s.role.padEnd(26)} ${s.email.padEnd(32)} ${s.ids}`);
  }
  console.log(
    "\nNext: run a Driftcheck audit with a READ-ONLY rk_test_ key for THIS account",
  );
  console.log("and upload driftcheck-demo-581.csv → report should show $581.00.\n");
}

main().catch((err: unknown) => {
  console.error("seed FAILED:", err);
  process.exit(1);
});
