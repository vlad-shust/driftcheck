// scripts/demo-v1-deliverable.ts
//
// Renders the actual V1 user-facing deliverables (PDF + email HTML/text)
// using realistic findings, so we can SEE what a customer receives without
// running the full Stripe pipeline. Useful for pre-launch QA + demos.
//
// Run: npx tsx scripts/demo-v1-deliverable.ts
// Output:
//   /tmp/driftcheck-v1.pdf            (open in Preview)
//   /tmp/driftcheck-v1-email.html     (open in browser)
//   /tmp/driftcheck-v1-email.txt      (terminal-readable mirror)

import { writeFileSync } from "node:fs";
import { generateAuditPdf } from "../src/lib/pdf/generate";
import { renderAuditEmail, pickVariant } from "../src/lib/email/render";
import { AuditRunId, WorkspaceId } from "../src/lib/types/brand";
import type { Finding } from "../src/lib/recon/types";

const WS = WorkspaceId("ws_demo");
const RUN = AuditRunId("run_demo");

// 14 plausible findings across all 7 detectors, mirroring shapes the real
// smoke-real run produced against live Stripe test mode.
const findings: Finding[] = [
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D5",
    severity: "critical",
    stripeObjectType: "customer",
    stripeObjectId: "cus_PfXZ8aB2Cdef1g",
    csvRowExternalId: null,
    stripeValue: { customerId: "cus_PfXZ8aB2Cdef1g", email: "alice@example.com", paidIn90dCents: 8700, subStatus: "active" },
    csvValue: null,
    dollarImpactCents: 8700,
    explanation:
      "Stripe customer cus_PfXZ8aB2Cdef1g (alice@example.com) has an active subscription and 87.00 USD of paid invoices in the last 90 days, but no row in your application's user CSV. Likely cause: signup webhook silently failed and the user was never created in your DB.",
    dedupeKey: "D5|cus_PfXZ8aB2Cdef1g||status=active",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D3",
    severity: "critical",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf4tDKqiDZZTQlAbCdEfGh",
    csvRowExternalId: "u_2901",
    stripeValue: { subId: "sub_1Pf4tDKqiDZZTQlAbCdEfGh", customerId: "cus_Pf4tBaSqWy9uVw", status: "active" },
    csvValue: { externalCustomerId: "u_2901", status: "canceled", mrrCents: 2900 },
    dollarImpactCents: 2900,
    explanation:
      "Stripe subscription sub_1Pf4tDKqiDZZTQlAbCdEfGh is active but your app DB has user u_2901 marked \"canceled\". You are billing them while they cannot use the product — refund liability.",
    dedupeKey: "D3|sub_1Pf4tDKqiDZZTQlAbCdEfGh|u_2901|phantom",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "critical",
    stripeObjectType: "invoice",
    stripeObjectId: "in_1Pf6ScDKqiDZZTQl7DB6YpBb",
    csvRowExternalId: null,
    stripeValue: { eventId: "evt_1Pf6SeDKqiDZZTQl1jM114yK", type: "invoice.payment_succeeded", customerId: "cus_PfNew1234567" },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Stripe charged a successful payment (event evt_1Pf6SeDKqiDZZTQl1jM114yK) but app DB has no row for this customer. Paying user not provisioned — invoice.paid webhook likely silent.",
    dedupeKey: "D1|in_1Pf6ScDKqiDZZTQl7DB6YpBb||invoice.payment_succeeded",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D6",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6QXDKqiDZZTQlGBZu4yRh",
    csvRowExternalId: "u_4421",
    stripeValue: { subId: "sub_1Pf6QXDKqiDZZTQlGBZu4yRh", customerId: "cus_Pf6QVlwyITYNvpK", status: "past_due" },
    csvValue: { externalCustomerId: "u_4421", status: "active", mrrCents: 2900, isPaymentFailed: false },
    dollarImpactCents: 1885,
    explanation:
      "Stripe subscription sub_1Pf6QXDKqiDZZTQlGBZu4yRh is past_due (3 failed retries) but app DB has u_4421 still as active without is_payment_failed flag. Dunning state not reflected — user unaware of failed payment, you're not capturing the recovery email.",
    dedupeKey: "D6|sub_1Pf6QXDKqiDZZTQlGBZu4yRh|u_4421|past_due",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D7",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6PxDKqiDZZTQlN6FtA7gM",
    csvRowExternalId: "u_3140",
    stripeValue: { subId: "sub_1Pf6PxDKqiDZZTQlN6FtA7gM", currentPeriodEnd: 1781308827 },
    csvValue: { externalCustomerId: "u_3140", currentPeriodEnd: "2026-06-17T08:00:27.000Z", mrrCents: 2900 },
    dollarImpactCents: 580,
    explanation:
      "Stripe subscription sub_1Pf6PxDKqiDZZTQlN6FtA7gM current_period_end disagrees with your app DB current_period_end for user u_3140 by 120 hours (>24h tolerance). Wrong renewal date in the customer-facing dashboard / dunning emails.",
    dedupeKey: "D7|sub_1Pf6PxDKqiDZZTQlN6FtA7gM|u_3140|cpe",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D5",
    severity: "high",
    stripeObjectType: "customer",
    stripeObjectId: "cus_PfXZGhostOne",
    csvRowExternalId: null,
    stripeValue: { customerId: "cus_PfXZGhostOne", email: "ghost-checkout@example.com", paidIn90dCents: 2900, subStatus: "one_time_only" },
    csvValue: null,
    dollarImpactCents: 2900,
    explanation:
      "Stripe customer cus_PfXZGhostOne (ghost-checkout@example.com) paid 29.00 USD on one-time invoices in the last 90 days, but no row in your CSV. Either a guest checkout that never created an account, or a webhook drop on customer.created.",
    dedupeKey: "D5|cus_PfXZGhostOne||status=one_time_only",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D3",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6QCDKqiDZZTQlUUmKFle8",
    csvRowExternalId: "u_5519",
    stripeValue: { subId: "sub_1Pf6QCDKqiDZZTQlUUmKFle8", customerId: "cus_Pf6dRhtizLjiC", status: "canceled" },
    csvValue: { externalCustomerId: "u_5519", status: "active", mrrCents: 2900 },
    dollarImpactCents: 0,
    explanation:
      "Stripe subscription sub_1Pf6QCDKqiDZZTQlUUmKFle8 is canceled but your app DB has user u_5519 marked \"active\". They have ongoing access without billing — revenue leak.",
    dedupeKey: "D3|sub_1Pf6QCDKqiDZZTQlUUmKFle8|u_5519|leaked",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D4",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6Q7DKqiDZZTQlpactSNSn",
    csvRowExternalId: "u_8807",
    stripeValue: { subId: "sub_1Pf6Q7DKqiDZZTQlpactSNSn", priceId: "price_1Pf6PlDKqiDZZTQlTUtukNQ7" },
    csvValue: { externalCustomerId: "u_8807", planCode: "pro", mrrCents: 9900 },
    dollarImpactCents: 990,
    explanation:
      "Stripe subscription sub_1Pf6Q7DKqiDZZTQlpactSNSn is on price_1Pf6PlDKqiDZZTQlTUtukNQ7 but your app DB has user u_8807 marked \"pro\". Plan/price drift — wrong tier surfaced in your app vs what they're being charged.",
    dedupeKey: "D4|sub_1Pf6Q7DKqiDZZTQlpactSNSn|u_8807|plan",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6PsDKqiDZZTQlTLqfgKIQ",
    csvRowExternalId: "u_2901",
    stripeValue: { eventId: "evt_1Pf6PwDKqiDZZTQl5XFICyS7", type: "customer.subscription.updated" },
    csvValue: { externalCustomerId: "u_2901", status: "canceled" },
    dollarImpactCents: 270,
    explanation:
      "Stripe subscription update set status=active (event evt_1Pf6PwDKqiDZZTQl5XFICyS7) but app DB has u_2901 as canceled. Reactivation webhook likely silent.",
    dedupeKey: "D1|sub_1Pf6PsDKqiDZZTQlTLqfgKIQ|u_2901|sub.updated.active",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D2",
    severity: "high",
    stripeObjectType: "webhook_endpoint",
    stripeObjectId: "we_1Pf6U9DKqiDZZTQlnRbF3KBQ",
    csvRowExternalId: null,
    stripeValue: { endpointId: "we_1Pf6U9DKqiDZZTQlnRbF3KBQ", url: "https://api.example.com/webhooks/stripe", successRatio30d: 0.87, undrainedHighSeverity: 4 },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Endpoint https://api.example.com/webhooks/stripe has 4 high-severity events (subscription/invoice/checkout) that did not drain to pending_webhooks=0 within 24h. Each one likely means a state change in Stripe that your app never received. Last failure: 2026-05-04T14:22:11Z.",
    dedupeKey: "D2|we_1Pf6U9DKqiDZZTQlnRbF3KBQ||delivery",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "high",
    stripeObjectType: "customer",
    stripeObjectId: "cus_PfQX7iLatest",
    csvRowExternalId: null,
    stripeValue: { eventId: "evt_1Pf6QIDKqiDZZTQlT4Qgssw3", type: "customer.created" },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Stripe created customer (event evt_1Pf6QIDKqiDZZTQlT4Qgssw3) but app DB has no row for them. customer.created webhook likely silent.",
    dedupeKey: "D1|cus_PfQX7iLatest||customer.created",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D7",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6Q1TrialDrift",
    csvRowExternalId: "u_9921",
    stripeValue: { subId: "sub_1Pf6Q1TrialDrift", trialEnd: 1780151227, status: "trialing" },
    csvValue: { externalCustomerId: "u_9921", currentPeriodEnd: "2026-05-29T00:00:00.000Z", mrrCents: 2900 },
    dollarImpactCents: 580,
    explanation:
      "Stripe subscription sub_1Pf6Q1TrialDrift trial_end disagrees with your app DB current_period_end for user u_9921 by 72 hours (>24h tolerance). Trial-to-paid transition will fire on the wrong day.",
    dedupeKey: "D7|sub_1Pf6Q1TrialDrift|u_9921|trial",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "medium",
    stripeObjectType: "event",
    stripeObjectId: "evt_1Pf6QStuckPay",
    csvRowExternalId: null,
    stripeValue: { eventId: "evt_1Pf6QStuckPay", type: "invoice.payment_succeeded", pendingWebhooks: 1, ageHours: 31 },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Event evt_1Pf6QStuckPay (invoice.payment_succeeded) still has pending_webhooks=1 after 31 hours. State-changing event that hasn't drained — partial confidence finding (no CSV to cross-reference).",
    dedupeKey: "D1|evt_1Pf6QStuckPay||stuck",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D6",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1Pf6QPastDue2",
    csvRowExternalId: "u_3357",
    stripeValue: { subId: "sub_1Pf6QPastDue2", status: "past_due" },
    csvValue: { externalCustomerId: "u_3357", status: "active", mrrCents: 4900, isPaymentFailed: false },
    dollarImpactCents: 3185,
    explanation:
      "Stripe subscription sub_1Pf6QPastDue2 is past_due but app DB has u_3357 still marked active without is_payment_failed flag. Higher-tier customer ($49/mo) — payment recovery email never sent.",
    dedupeKey: "D6|sub_1Pf6QPastDue2|u_3357|past_due",
  },
];

// Compute totalLeakageCents using max-per-stripeObjectId (CLAUDE.md §7.7)
const byObj = new Map<string, number>();
for (const f of findings) {
  if (f.severity !== "critical" && f.severity !== "high") continue;
  const key = f.stripeObjectId ?? `noid-${f.dedupeKey}`;
  byObj.set(key, Math.max(byObj.get(key) ?? 0, f.dollarImpactCents));
}
const totalLeakageCents = [...byObj.values()].reduce((a, b) => a + b, 0);

const props = {
  workspaceDisplayName: "Acme SaaS Inc.",
  scanAt: new Date("2026-05-09T18:30:00Z"),
  stripeAccountIdLast4: "ZTQl",
  csvProvided: true,
  findings,
  findingsCount: findings.length,
  totalLeakageCents,
  partialErrors: null,
  upgradeUrl:
    "https://driftcheck.io/upgrade?email=demo%40driftcheck.io&audit_run=run_demo",
};

async function main(): Promise<void> {
  console.log(`=== rendering V1 deliverables ===`);
  console.log(`findings: ${findings.length}`);
  console.log(`totalLeakageCents: ${totalLeakageCents} ($${(totalLeakageCents / 100).toFixed(2)})`);
  console.log(`severity mix: ${countBySeverity(findings)}`);
  console.log();

  // PDF
  console.log("rendering PDF via Playwright…");
  const t0 = Date.now();
  const pdfBuf = await generateAuditPdf(props);
  console.log(`  ${pdfBuf.byteLength} bytes in ${Date.now() - t0}ms`);
  writeFileSync("/tmp/driftcheck-v1.pdf", pdfBuf);
  console.log(`  → /tmp/driftcheck-v1.pdf`);

  // Email
  const variant = pickVariant({
    findingsCount: findings.length,
    partialErrors: null,
  });
  const email = await renderAuditEmail({
    variant,
    findingsCount: findings.length,
    totalLeakageCents,
    pdfDownloadUrl:
      "https://app.driftcheck.io/audits/run_demo/pdf?sig=demo-signed-url-7d-ttl",
    stripeAccountIdLast4: "ZTQl",
    upgradeUrl:
      "https://driftcheck.io/upgrade?email=demo%40driftcheck.io&audit_run=run_demo",
  });
  console.log(`\nemail variant: ${variant}`);
  console.log(`subject: ${email.subject}`);
  writeFileSync("/tmp/driftcheck-v1-email.html", email.html);
  writeFileSync("/tmp/driftcheck-v1-email.txt", email.text);
  console.log(`  → /tmp/driftcheck-v1-email.html`);
  console.log(`  → /tmp/driftcheck-v1-email.txt`);

  console.log("\n=== done ===");
  console.log("open /tmp/driftcheck-v1.pdf");
  console.log("open /tmp/driftcheck-v1-email.html");
}

function countBySeverity(fs: Finding[]): string {
  const out: Record<string, number> = {};
  for (const f of fs) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return JSON.stringify(out);
}

main().catch((err) => {
  console.error("demo FAILED:", err);
  process.exit(1);
});
