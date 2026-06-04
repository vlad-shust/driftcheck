// src/lib/recon/detectors/d10-uncollected-subscription.ts — §7.4 D10
// uncollected-subscription drift.
//
// Key-only (no CSV). A subscription Stripe still counts toward MRR but is no
// longer collecting: status `past_due` (a payment has failed, dunning in
// progress) or `unpaid` (retries exhausted, service typically still on). This
// is the "MRR you're counting but not collecting" leak — detectable from the
// Stripe key alone, off the same active-subscriptions pull D8/D9 use
// (`listActiveSubscriptions` applies no status filter, so Stripe returns every
// non-canceled sub, including past_due/unpaid). D6 is the CSV-comparison
// dunning detector; D10 is its Stripe-only sibling.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

// Statuses where the sub is still live in MRR but not collecting.
const UNCOLLECTED: ReadonlySet<StripeSubscription["status"]> = new Set([
  "past_due",
  "unpaid",
]);

export interface D10Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  scanAt: Date;
}

export interface D10Output {
  findings: Finding[];
}

export function detectD10(input: D10Input): D10Output {
  const findings: Finding[] = [];

  for (const sub of input.subscriptions) {
    if (!UNCOLLECTED.has(sub.status)) continue;

    const unitAmount = sub.items?.data[0]?.price?.unit_amount ?? null;
    // `unpaid` = retries done, confirmed loss → critical + higher prob.
    // `past_due` = still retrying, at-risk → high.
    const unpaid = sub.status === "unpaid";
    const prob = unpaid ? LEAKAGE_PROBS.unpaidSub : LEAKAGE_PROBS.pastDue;
    const dollarImpactCents =
      unitAmount != null ? Math.round(unitAmount * prob) : 0;
    const customerId = expandedCustomer(sub.customer)?.id ?? null;

    findings.push({
      workspaceId: input.workspaceId,
      auditRunId: input.auditRunId,
      category: "D10",
      severity: unpaid ? "critical" : "high",
      stripeObjectType: "subscription",
      stripeObjectId: sub.id,
      csvRowExternalId: null,
      stripeValue: {
        subscriptionId: sub.id,
        status: sub.status,
        customerId,
        unitAmount,
      },
      csvValue: null,
      dollarImpactCents,
      explanation: `Subscription ${sub.id} is ${
        unpaid ? "unpaid (Stripe stopped retrying)" : "past due (a payment has failed)"
      } but still counts toward your MRR — you're billing it on paper while collecting nothing. ${
        unpaid
          ? "Service is usually still on, so this revenue is actively leaking."
          : "Without a successful charge it churns silently."
      } Estimated at-risk revenue: ${(dollarImpactCents / 100).toFixed(2)} USD/period.`,
      // H4: stable identity = (category, sub, status). A sub that recovers to
      // active drops out; one that worsens past_due→unpaid gets a fresh key.
      dedupeKey: buildDedupeKey({
        category: "D10",
        stripeObjectId: sub.id,
        csvRowExternalId: null,
        normalizedValuePair: `status=${sub.status}`,
      }),
    });
  }

  return { findings };
}
