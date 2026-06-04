// scripts/diagnose-live-audit.ts
//
// LOCAL diagnostic — read-only, no email, no DB. Pulls every non-canceled
// subscription from a Stripe account (expanding latest_invoice + item prices),
// prints each sub's collection state, then runs our key-only detectors
// (D8/D9/D10) on the same data to show exactly what Driftcheck flags today.
//
// Run:  node --import tsx scripts/diagnose-live-audit.ts
// Key:  read from /tmp/.dc-live-rk (chmod 600) or STRIPE_KEY env.

import { readFileSync } from "node:fs";
import { detectD8 } from "@/lib/recon/detectors/d8-expired-coupon";
import { detectD9 } from "@/lib/recon/detectors/d9-card-expiry";
import { detectD10 } from "@/lib/recon/detectors/d10-uncollected-subscription";
import type { StripeSubscription } from "@/lib/recon/types";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";

const KEY =
  process.env["STRIPE_KEY"] ??
  readFileSync("/tmp/.dc-live-rk", "utf8").trim();

if (!KEY.startsWith("rk_")) {
  console.error("Expected a restricted key (rk_...).");
  process.exit(1);
}

const BASE = "https://api.stripe.com/v1";

async function stripeGet(path: string): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${KEY}` },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(
      `Stripe ${res.status} on ${path}: ${JSON.stringify(body).slice(0, 300)}`,
    );
  }
  return body;
}

function fmtMoney(amount: number | null | undefined, currency: string): string {
  if (amount == null) return "—";
  return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

async function main(): Promise<void> {
  console.log("== Stripe account ==");
  try {
    const acct = await stripeGet("/account");
    console.log(`account: ${acct.id}  country=${acct.country}  default_currency=${acct.default_currency}`);
  } catch (e) {
    console.log(`(/account not readable: ${(e as Error).message})`);
  }

  // Every non-canceled sub, expanded the way we'd need to judge collection.
  const params = new URLSearchParams({ status: "all", limit: "100" });
  params.append("expand[]", "data.latest_invoice");
  params.append("expand[]", "data.items.data.price");
  params.append("expand[]", "data.customer");
  params.append("expand[]", "data.discounts");
  const subsResp = await stripeGet(`/subscriptions?${params.toString()}`);
  const subs: any[] = subsResp.data ?? [];

  console.log(`\n== ${subs.length} subscription(s) ==`);
  for (const s of subs) {
    const price = s.items?.data?.[0]?.price;
    const cur = price?.currency ?? s.currency ?? "usd";
    const inv = s.latest_invoice;
    console.log(
      [
        `\nsub ${s.id}`,
        `  status:        ${s.status}`,
        `  created:       ${new Date(s.created * 1000).toISOString()}`,
        `  trial_end:     ${s.trial_end ? new Date(s.trial_end * 1000).toISOString() : "—"}`,
        `  unit/interval: ${fmtMoney(price?.unit_amount, cur)} / ${price?.recurring?.interval ?? "?"}`,
        `  discount:      ${(s.discounts?.length ?? (s.discount ? 1 : 0)) > 0 ? "yes" : "none"}`,
        `  latest_invoice:` +
          (inv
            ? ` id=${inv.id} status=${inv.status} paid=${inv.paid} ` +
              `amount_paid=${fmtMoney(inv.amount_paid, inv.currency ?? cur)} ` +
              `amount_due=${fmtMoney(inv.amount_due, inv.currency ?? cur)} ` +
              `billing_reason=${inv.billing_reason}`
            : " (none)"),
      ].join("\n"),
    );
  }

  // Feed the SAME subs to our key-only detectors. Raw Stripe JSON is
  // structurally compatible with StripeSubscription (same field names).
  const typedSubs = subs as unknown as StripeSubscription[];
  const wsId = WorkspaceId("00000000-0000-0000-0000-000000000000");
  const runId = AuditRunId("00000000-0000-0000-0000-000000000000");
  const scanAt = new Date();

  const d8 = detectD8({ workspaceId: wsId, auditRunId: runId, subscriptions: typedSubs, scanAt });
  const d9 = detectD9({ workspaceId: wsId, auditRunId: runId, subscriptions: typedSubs, scanAt });
  const d10 = detectD10({ workspaceId: wsId, auditRunId: runId, subscriptions: typedSubs, scanAt });
  const all = [...d8.findings, ...d9.findings, ...d10.findings];

  console.log(`\n== What Driftcheck flags today (key-only D8/D9/D10) ==`);
  if (all.length === 0) {
    console.log("NOTHING. No key-only findings on these subscriptions.");
  } else {
    for (const f of all) {
      console.log(`[${f.category}] ${f.severity} ${f.stripeObjectId} → $${(f.dollarImpactCents / 100).toFixed(2)}`);
    }
  }

  // Verdict on the phantom-MRR gap.
  const mrrButUncollected = subs.filter((s) => {
    const counted = s.status === "active" || s.status === "trialing";
    const inv = s.latest_invoice;
    const collectedNothing = !inv || inv.paid !== true || (inv.amount_paid ?? 0) === 0;
    return counted && collectedNothing;
  });
  console.log(`\n== Phantom-MRR check ==`);
  console.log(
    `${mrrButUncollected.length} sub(s) count toward MRR (active/trialing) but show NO collected payment:`,
  );
  for (const s of mrrButUncollected) {
    const flagged = all.some((f) => f.stripeObjectId === s.id);
    console.log(`  ${s.id} status=${s.status} latest_invoice=${s.latest_invoice?.status ?? "none"} → Driftcheck flags it: ${flagged ? "YES" : "NO ❌"}`);
  }
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
