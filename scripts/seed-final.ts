// scripts/seed-final.ts
//
// Adds 2 webhook endpoints + writes a manifest of the seeded state to
// /tmp/.dc-seed-manifest.json (consumed by the matched-CSV builder).

import Stripe from "stripe";
import { readFileSync, writeFileSync } from "node:fs";

const SK = readFileSync("/tmp/.dc-stripe-sk", "utf8").trim();
// SDK uses its own bundled default apiVersion; no need to pin here for a
// one-off seed.
const stripe = new Stripe(SK);

async function main(): Promise<void> {
  // Webhook endpoints
  const existingEps = await stripe.webhookEndpoints.list({ limit: 100 });
  let ep1 = existingEps.data.find(
    (e) => e.url === "https://hooks.dcsmoke.test/healthy",
  );
  let ep2 = existingEps.data.find(
    (e) => e.url === "https://hooks.dcsmoke.test/silent",
  );
  if (!ep1) {
    ep1 = await stripe.webhookEndpoints.create({
      url: "https://hooks.dcsmoke.test/healthy",
      enabled_events: [
        "customer.subscription.updated",
        "invoice.payment_failed",
      ],
    });
  }
  if (!ep2) {
    ep2 = await stripe.webhookEndpoints.create({
      url: "https://hooks.dcsmoke.test/silent",
      enabled_events: ["*"],
    });
  }
  console.log(`webhook endpoints: ${ep1.id}, ${ep2.id}`);

  // Manifest
  const customers = (await stripe.customers.list({ limit: 100 })).data;
  const subs = (await stripe.subscriptions.list({ status: "all", limit: 100 }))
    .data;
  const invoices = (await stripe.invoices.list({ status: "paid", limit: 100 }))
    .data;

  const manifest = {
    customers: customers.map((c) => {
      const s = subs.find((sub) => {
        const cid = typeof sub.customer === "string"
          ? sub.customer
          : sub.customer.id;
        return cid === c.id;
      });
      const paidByCus = invoices
        .filter((i) =>
          (typeof i.customer === "string" ? i.customer : i.customer?.id) === c.id,
        )
        .reduce((sum, i) => sum + (i.amount_paid ?? 0), 0);
      const intent = c.email?.startsWith("active")
        ? "active"
        : c.email?.startsWith("canceled")
          ? "canceled"
          : c.email?.startsWith("pastdue")
            ? "incomplete"
            : c.email?.startsWith("ghost")
              ? "ghost_zero"
              : "unknown";
      return {
        id: c.id,
        email: c.email,
        intent,
        subId: s?.id ?? null,
        subStatus: s?.status ?? null,
        priceId: s?.items.data[0]?.price.id ?? null,
        currentPeriodEnd: s?.items.data[0]?.current_period_end ?? null,
        amountPaidCents: paidByCus,
      };
    }),
    webhookEndpoints: [ep1.id, ep2.id],
  };

  console.log(JSON.stringify(manifest, null, 2));
  writeFileSync(
    "/tmp/.dc-seed-manifest.json",
    JSON.stringify(manifest, null, 2),
  );
}

main().catch((err) => {
  console.error("seed-final FAILED:", err.message ?? err);
  process.exit(1);
});
