// src/lib/recon/detectors/d4-plan-price.ts — §7.4 D4 plan/price drift.

import type { AuditRunId, PriceId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

export interface D4Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  indexedCsv: IndexedCsv;
  /** plan_code → expected price_id. Caller may pass an empty object; D4 silently emits nothing. */
  planMap: Record<string, PriceId>;
}

export interface D4Output {
  findings: Finding[];
}

export function detectD4(input: D4Input): D4Output {
  const findings: Finding[] = [];
  if (Object.keys(input.planMap).length === 0) return { findings };

  for (const sub of input.subscriptions) {
    // V1 reads items.data[0] only; multi-item subscriptions deferred to V1.5.
    const actualPriceId = sub.items?.data[0]?.price?.id;
    if (!actualPriceId) continue;

    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;

    const csvRows = input.indexedCsv.findCustomer(customer.id, customer.email);
    for (const csvRow of csvRows) {
      const expectedPriceId = input.planMap[csvRow.planCode];
      if (!expectedPriceId) continue;
      if (actualPriceId === expectedPriceId) continue;

      const mrrCents = csvRow.mrrCents ?? 0;
      const dollarImpactCents = Math.round(mrrCents * LEAKAGE_PROBS.planDrift);

      findings.push({
        workspaceId: input.workspaceId,
        auditRunId: input.auditRunId,
        category: "D4",
        severity: "high",
        stripeObjectType: "subscription",
        stripeObjectId: sub.id,
        csvRowExternalId: csvRow.externalCustomerId,
        stripeValue: { priceId: actualPriceId },
        csvValue: {
          planCode: csvRow.planCode,
          expectedPriceId,
          externalCustomerId: csvRow.externalCustomerId,
          mrrCents: csvRow.mrrCents ?? null,
        },
        dollarImpactCents,
        explanation: `Stripe subscription ${sub.id} is on price ${actualPriceId}, but your app DB plan_code "${csvRow.planCode}" maps to ${expectedPriceId}. Plan/price drift — billing the wrong amount risks refund disputes and chargebacks.`,
        // H4: identity is (sub, csvRow) — no price-id, so re-pricing doesn't break ack/dismiss state.
        dedupeKey: buildDedupeKey({
          category: "D4",
          stripeObjectId: sub.id,
          csvRowExternalId: csvRow.externalCustomerId,
          normalizedValuePair: "priceId-mismatch",
        }),
      });
    }
  }

  return { findings };
}
