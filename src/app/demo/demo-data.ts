// src/app/demo/demo-data.ts
//
// Anonymized, representative sample for the public /demo front door. It mirrors
// a real mid-size SaaS leak audit (clearly labeled "sample" in the UI) so a
// cold visitor feels the aha before connecting anything. Not real customer
// data. `createdAt` is computed fresh so the report's relative timestamp reads
// naturally under ISR.

import type { RunSnapshot } from "@/app/audits/[runId]/audit-status";

export function demoSnapshot(): RunSnapshot {
  return {
    status: "completed",
    findingsCount: 14,
    totalLeakageCents: 931_300,
    hasPdf: false,
    pdfDownloadUrl: null,
    rerunAvailable: false,
    emailedToUserAt: null,
    createdAt: new Date(Date.now() - 7 * 60_000).toISOString(),
    partialErrors: null,
    errorMessage: null,
    report: {
      severityCounts: { critical: 2, high: 5, medium: 5, low: 2 },
      perDetector: [
        { category: "D5", name: "Customer-existence drift", count: 3, cents: 342_000 },
        { category: "D3", name: "Subscription state mismatch", count: 2, cents: 218_000 },
        { category: "D6", name: "Failed-payment / dunning", count: 2, cents: 154_000 },
        { category: "D1", name: "Webhook silent failure", count: 2, cents: 113_000 },
        { category: "D4", name: "Plan / price drift", count: 1, cents: 56_000 },
        { category: "D7", name: "Trial / period drift", count: 1, cents: 30_000 },
        { category: "D8", name: "Expired coupon still applied", count: 1, cents: 18_300 },
        { category: "D2", name: "Webhook delivery failure", count: 2, cents: 0 },
      ],
      topFindings: [
        {
          name: "Ghost customer — paying in Stripe, absent in your DB",
          category: "D5",
          severity: "critical",
          cents: 184_000,
          summary:
            "Stripe shows an active subscription and $1,840 of paid invoices, but no row in your customer export. Classic signup webhook that returned 200 and then silently failed to insert.",
        },
        {
          name: "Serving a canceled subscription for free",
          category: "D3",
          severity: "critical",
          cents: 112_000,
          summary:
            "Your database marks this customer active, but Stripe canceled the subscription 94 days ago. You've been delivering the product with nothing billed.",
        },
        {
          name: "Past-due invoice still counted as MRR",
          category: "D6",
          severity: "high",
          cents: 92_000,
          summary:
            "An invoice has been past_due for 21 days with no successful retry, yet the subscription still reports active — phantom revenue in your dashboards.",
        },
        {
          name: "Plan grant outruns the Stripe price",
          category: "D4",
          severity: "high",
          cents: 56_000,
          summary:
            "Stripe bills this customer the $49 price, but your DB grants the $99 plan's limits — you're giving away the upgrade.",
        },
        {
          name: "Webhook 200s that never landed",
          category: "D1",
          severity: "high",
          cents: 48_000,
          summary:
            "12 customer.subscription.updated events returned 200 at your endpoint but never reached your database, so plan changes silently diverged.",
        },
      ],
      csvProvided: true,
      detectorsFired: 8,
      detectorsPossible: 10,
      endpointsObserved: 2,
      avgSuccessRatio: 0.972,
    },
  };
}
