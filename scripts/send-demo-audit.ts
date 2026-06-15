// scripts/send-demo-audit.ts
//
// Sends a realistic SAMPLE audit (PDF attachment + the real audit-ready email)
// to a recipient, WITHOUT running the Stripe→recon pipeline. Findings are
// synthetic and hand-summed to a target leakage total so demos can show a
// specific figure. Reuses the production PDF + email renderers.
//
// Run (Node 22+, env from .env.local):
//   EMAIL=you@example.com node --env-file=.env.local --import tsx scripts/send-demo-audit.ts
//
// Requires RESEND_API_KEY (sends from audits@driftcheck.io — domain must be
// verified in the Resend account). The recipient should be the Resend account
// owner unless the domain is verified for arbitrary recipients.

import { Resend } from "resend";
import { generateAuditPdf } from "../src/lib/pdf/generate";
import { renderAuditEmail, pickVariant } from "../src/lib/email/render";
import { uploadPdf, getPdfSignedUrl } from "../src/lib/storage/pdf";
import { AuditRunId, WorkspaceId } from "../src/lib/types/brand";
import { AUDITS_FROM_HEADER, SUPPORT_EMAIL, BRAND_URL } from "../src/lib/brand";
import type { Finding } from "../src/lib/recon/types";

const EMAIL = process.env["EMAIL"] ?? "vlad.shusterman.dev@gmail.com";
const WS = WorkspaceId("ws_demo");
const RUN = AuditRunId("run_demo");

// Critical + high findings, each on a UNIQUE stripeObjectId so the max-per-
// object rollup (CLAUDE.md §7.8) sums them straight. Hand-tuned to total
// 152,485¢ = $1,524.85 — the odd cents ride on the two D5 ghost-invoice
// amounts (real paid invoices carry tax/proration), the rest are round plan
// prices. The two $0 findings add detector variety without moving the total.
const findings: Finding[] = [
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D5",
    severity: "critical",
    stripeObjectType: "customer",
    stripeObjectId: "cus_Qk7RbGhostActive",
    csvRowExternalId: null,
    stripeValue: { customerId: "cus_Qk7RbGhostActive", email: "dana.olsen@example.com", paidIn90dCents: 54318, subStatus: "active" },
    csvValue: null,
    dollarImpactCents: 54318,
    explanation:
      "Stripe customer cus_Qk7RbGhostActive (dana.olsen@example.com) has an active subscription and 543.18 USD of paid invoices in the last 90 days, but no row in your application's user CSV. Likely cause: the signup webhook silently failed and the user was never created in your DB.",
    dedupeKey: "D5|cus_Qk7RbGhostActive||status=active",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D10",
    severity: "critical",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkUnpaidTeam",
    csvRowExternalId: null,
    stripeValue: { subId: "sub_1QkUnpaidTeam", customerId: "cus_QkTeamPlan", status: "unpaid", mrrCents: 24900 },
    csvValue: null,
    dollarImpactCents: 24900,
    explanation:
      "Stripe subscription sub_1QkUnpaidTeam is status=unpaid ($249/mo Team plan) yet Stripe still counts it toward MRR. Every dunning retry has failed and collection has stopped — phantom revenue you are reporting but no longer receiving.",
    dedupeKey: "D10|sub_1QkUnpaidTeam||unpaid",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D3",
    severity: "critical",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkPhantomActive",
    csvRowExternalId: "u_2188",
    stripeValue: { subId: "sub_1QkPhantomActive", customerId: "cus_QkPhantom", status: "active" },
    csvValue: { externalCustomerId: "u_2188", status: "canceled", mrrCents: 19900 },
    dollarImpactCents: 19900,
    explanation:
      "Stripe subscription sub_1QkPhantomActive is active but your app DB has user u_2188 marked \"canceled\". You are billing them 199.00 USD/mo while they cannot use the product — refund liability.",
    dedupeKey: "D3|sub_1QkPhantomActive|u_2188|phantom",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D5",
    severity: "high",
    stripeObjectType: "customer",
    stripeObjectId: "cus_Qk7RbOneTime",
    csvRowExternalId: null,
    stripeValue: { customerId: "cus_Qk7RbOneTime", email: "guest-checkout@example.com", paidIn90dCents: 13267, subStatus: "one_time_only" },
    csvValue: null,
    dollarImpactCents: 13267,
    explanation:
      "Stripe customer cus_Qk7RbOneTime (guest-checkout@example.com) paid 132.67 USD on one-time invoices in the last 90 days, but no row in your CSV. Either a guest checkout that never created an account, or a webhook drop on customer.created.",
    dedupeKey: "D5|cus_Qk7RbOneTime||status=one_time_only",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D6",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkPastDue99",
    csvRowExternalId: "u_4471",
    stripeValue: { subId: "sub_1QkPastDue99", customerId: "cus_QkPd99", status: "past_due" },
    csvValue: { externalCustomerId: "u_4471", status: "active", mrrCents: 9900, isPaymentFailed: false },
    dollarImpactCents: 9900,
    explanation:
      "Stripe subscription sub_1QkPastDue99 is past_due but your app DB has u_4471 still marked active without an is_payment_failed flag. Higher-tier customer ($99/mo) — the recovery email was never sent.",
    dedupeKey: "D6|sub_1QkPastDue99|u_4471|past_due",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D7",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkPeriod99",
    csvRowExternalId: "u_3390",
    stripeValue: { subId: "sub_1QkPeriod99", currentPeriodEnd: 1781308827 },
    csvValue: { externalCustomerId: "u_3390", currentPeriodEnd: "2026-06-17T08:00:27.000Z", mrrCents: 9900 },
    dollarImpactCents: 9900,
    explanation:
      "Stripe subscription sub_1QkPeriod99 current_period_end disagrees with your app DB current_period_end for user u_3390 by 120 hours (>24h tolerance). Wrong renewal date in the customer-facing dashboard and dunning emails.",
    dedupeKey: "D7|sub_1QkPeriod99|u_3390|cpe",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkReactivate",
    csvRowExternalId: "u_6052",
    stripeValue: { subId: "sub_1QkReactivate", eventId: "evt_1QkReactivate5XF", type: "customer.subscription.updated", mrrCents: 9900 },
    csvValue: { externalCustomerId: "u_6052", status: "canceled" },
    dollarImpactCents: 9900,
    explanation:
      "Stripe set subscription sub_1QkReactivate to status=active (event evt_1QkReactivate5XF) but your app DB still has u_6052 as canceled. The $99/mo reactivation webhook likely failed silently — they pay, but the app locks them out.",
    dedupeKey: "D1|sub_1QkReactivate|u_6052|sub.updated.active",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D6",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkPastDue49",
    csvRowExternalId: "u_5026",
    stripeValue: { subId: "sub_1QkPastDue49", customerId: "cus_QkPd49", status: "past_due" },
    csvValue: { externalCustomerId: "u_5026", status: "active", mrrCents: 4900, isPaymentFailed: false },
    dollarImpactCents: 4900,
    explanation:
      "Stripe subscription sub_1QkPastDue49 is past_due (2 failed retries) but your app DB has u_5026 still active without the is_payment_failed flag. Dunning state not reflected — the user is unaware of the failed payment.",
    dedupeKey: "D6|sub_1QkPastDue49|u_5026|past_due",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D4",
    severity: "high",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1QkPlanDrift",
    csvRowExternalId: "u_7714",
    stripeValue: { subId: "sub_1QkPlanDrift", priceId: "price_1QkScaleMonthly" },
    csvValue: { externalCustomerId: "u_7714", planCode: "growth", mrrCents: 5500 },
    dollarImpactCents: 5500,
    explanation:
      "Stripe subscription sub_1QkPlanDrift is on price_1QkScaleMonthly ($55/mo Scale) but your app DB has user u_7714 marked \"growth\". Plan/price drift — the wrong tier is surfaced in your app versus what they're charged.",
    dedupeKey: "D4|sub_1QkPlanDrift|u_7714|plan",
  },
  // $0 findings — detector variety, no effect on the leakage total.
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D2",
    severity: "high",
    stripeObjectType: "webhook_endpoint",
    stripeObjectId: "we_1QkEndpointMain",
    csvRowExternalId: null,
    stripeValue: { endpointId: "we_1QkEndpointMain", url: "https://api.acme-saas.com/webhooks/stripe", successRatio30d: 0.91, undrainedHighSeverity: 3 },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Endpoint https://api.acme-saas.com/webhooks/stripe has 3 high-severity events (subscription/invoice/checkout) that did not drain within 24h. Each likely means a Stripe state change your app never received.",
    dedupeKey: "D2|we_1QkEndpointMain||delivery",
  },
  {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D1",
    severity: "medium",
    stripeObjectType: "event",
    stripeObjectId: "evt_1QkStuckPay",
    csvRowExternalId: null,
    stripeValue: { eventId: "evt_1QkStuckPay", type: "invoice.payment_succeeded", pendingWebhooks: 1, ageHours: 28 },
    csvValue: null,
    dollarImpactCents: 0,
    explanation:
      "Event evt_1QkStuckPay (invoice.payment_succeeded) still has pending_webhooks=1 after 28 hours — a state-changing event that hasn't drained. Partial-confidence finding (no CSV to cross-reference).",
    dedupeKey: "D1|evt_1QkStuckPay||stuck",
  },
];

// totalLeakageCents — max per stripeObjectId across critical/high (CLAUDE.md §7.8).
const byObj = new Map<string, number>();
for (const f of findings) {
  if (f.severity !== "critical" && f.severity !== "high") continue;
  const key = f.stripeObjectId ?? `noid-${f.dedupeKey}`;
  byObj.set(key, Math.max(byObj.get(key) ?? 0, f.dollarImpactCents));
}
const totalLeakageCents = [...byObj.values()].reduce((a, b) => a + b, 0);

async function main(): Promise<void> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    console.error("RESEND_API_KEY is required (load .env.local with --env-file).");
    process.exit(1);
  }

  console.log(`=== sample audit → ${EMAIL} ===`);
  console.log(`findings: ${findings.length}`);
  console.log(`totalLeakageCents: ${totalLeakageCents} ($${(totalLeakageCents / 100).toFixed(2)})`);

  console.log("rendering PDF (Playwright)…");
  const pdf = await generateAuditPdf({
    workspaceDisplayName: "Acme SaaS Inc.",
    scanAt: new Date(),
    stripeAccountIdLast4: "n4K2",
    csvProvided: true,
    findings,
    findingsCount: findings.length,
    totalLeakageCents,
    partialErrors: null,
    upgradeUrl: `${BRAND_URL}/upgrade?audit_run=run_demo`,
  });
  console.log(`  PDF ${pdf.byteLength} bytes`);

  // Upload + mint a real signed URL so the email's "Download your audit (PDF)"
  // button actually serves the PDF — mirroring the production send.ts path.
  // (Previously this passed BRAND_URL, so the button dead-linked to the
  // homepage instead of the PDF.) The PDF is also attached below.
  console.log("uploading PDF + minting signed URL…");
  const uploaded = await uploadPdf(WS, RUN, pdf);
  const PDF_URL_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days, mirrors send.ts
  const pdfDownloadUrl = await getPdfSignedUrl(uploaded.path, PDF_URL_TTL_SECONDS);
  if (!pdfDownloadUrl) {
    console.error(
      "no signed PDF URL — set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in .env.local " +
        "(otherwise the download button would dead-link).",
    );
    process.exit(1);
  }
  console.log(`  signed URL minted (${uploaded.path})`);

  const variant = pickVariant({ findingsCount: findings.length, partialErrors: null });
  const email = await renderAuditEmail({
    variant,
    findingsCount: findings.length,
    totalLeakageCents,
    pdfDownloadUrl,
    stripeAccountIdLast4: "n4K2",
  });
  console.log(`  email variant=${variant} subject="${email.subject}"`);

  console.log("sending via Resend…");
  const resend = new Resend(apiKey);
  const res = await resend.emails.send({
    from: AUDITS_FROM_HEADER,
    to: EMAIL,
    replyTo: SUPPORT_EMAIL,
    subject: email.subject,
    html: email.html,
    text: email.text,
    attachments: [
      {
        filename: "driftcheck-audit-sample.pdf",
        content: Buffer.from(pdf),
      },
    ],
  });

  if (res.error) {
    console.error("SEND FAILED:", res.error);
    process.exit(1);
  }
  console.log(`✓ sent — Resend id: ${res.data?.id ?? "(none)"}`);
}

main().catch((err) => {
  console.error("FAILED:", err);
  process.exit(1);
});
