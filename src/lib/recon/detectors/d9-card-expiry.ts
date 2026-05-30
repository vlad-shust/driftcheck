// src/lib/recon/detectors/d9-card-expiry.ts — §7.4 D9 expiring-card drift.
//
// Key-only (no CSV). An active/trialing subscription whose default card
// expires in the current or next calendar month (or has already expired) is
// heading for an involuntary-churn payment failure unless the card is updated.
// We read the card off the subscription's expanded default_payment_method; a
// sub that inherits the customer-level default (no sub-level PM) is skipped —
// a documented V1 limitation, since chasing the customer default needs a
// deeper expand than the pull does.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import {
  buildDedupeKey,
  expandedPaymentMethod,
  type Finding,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

const LIVE_STATUSES: ReadonlySet<StripeSubscription["status"]> = new Set([
  "active",
  "trialing",
]);

export interface D9Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  scanAt: Date;
}

export interface D9Output {
  findings: Finding[];
}

export function detectD9(input: D9Input): D9Output {
  const findings: Finding[] = [];
  // Months since year 0, 1-based month. Flag cards expiring this month, next
  // month, or already past.
  const scanYM =
    input.scanAt.getUTCFullYear() * 12 + (input.scanAt.getUTCMonth() + 1);

  for (const sub of input.subscriptions) {
    if (!LIVE_STATUSES.has(sub.status)) continue;

    const pm = expandedPaymentMethod(sub.default_payment_method);
    const card = pm?.card;
    if (!card) continue;

    const expiryYM = card.exp_year * 12 + card.exp_month;
    if (expiryYM > scanYM + 1) continue; // expires later than next month

    const unitAmount = sub.items?.data[0]?.price?.unit_amount ?? null;
    const dollarImpactCents =
      unitAmount != null
        ? Math.round(unitAmount * LEAKAGE_PROBS.expiringCard)
        : 0;

    const expLabel = `${String(card.exp_month).padStart(2, "0")}/${card.exp_year}`;
    const already = expiryYM < scanYM;

    findings.push({
      workspaceId: input.workspaceId,
      auditRunId: input.auditRunId,
      category: "D9",
      severity: "high",
      stripeObjectType: "subscription",
      stripeObjectId: sub.id,
      csvRowExternalId: null,
      stripeValue: {
        subscriptionId: sub.id,
        paymentMethodId: pm.id,
        brand: card.brand,
        last4: card.last4,
        expMonth: card.exp_month,
        expYear: card.exp_year,
        alreadyExpired: already,
      },
      csvValue: null,
      dollarImpactCents,
      explanation: `Subscription ${sub.id} bills a ${card.brand} card ending ${card.last4} that ${already ? "expired" : "expires"} ${expLabel}. With no updated card, the next renewal fails silently and you lose them. Estimated at-risk revenue: ${(dollarImpactCents / 100).toFixed(2)} USD/mo.`,
      // H4: stable identity = (category, sub, expiry). Same card expiry across
      // re-scans → same key; a replaced card changes expiry → fresh finding.
      dedupeKey: buildDedupeKey({
        category: "D9",
        stripeObjectId: sub.id,
        csvRowExternalId: null,
        normalizedValuePair: `card_exp=${card.exp_year}-${card.exp_month}`,
      }),
    });
  }

  return { findings };
}
