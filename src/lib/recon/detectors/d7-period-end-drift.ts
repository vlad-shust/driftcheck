// src/lib/recon/detectors/d7-period-end-drift.ts
//
// D7 — Trial / period-end drift (§7.4). Compares Stripe sub's renewal
// boundary against the CSV's current_period_end. Catches both:
//   - trialing subs (use trial_end as the reference)
//   - non-trialing subs (use current_period_end)
// Tolerance: 24h. Anything beyond → finding. Severity: high.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";

const TOLERANCE_MS = 24 * 60 * 60 * 1000;
// Spec heuristic: probability period-end drift converts to refund / churn / charge dispute.
const CHURN_PROB_AT_PERIOD_DRIFT = 0.2;

export interface D7Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  indexedCsv: IndexedCsv;
}

export interface D7Output {
  findings: Finding[];
}

export function detectD7(input: D7Input): D7Output {
  const findings: Finding[] = [];

  for (const sub of input.subscriptions) {
    const stripeRef = stripeReferenceMs(sub);
    if (stripeRef === null) continue;

    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;

    const csvRows = input.indexedCsv.findCustomer(customer.id, customer.email);
    // C4 multi-valued: one finding per matching CSV row.
    for (const csvRow of csvRows) {
      const csvMs = csvRow.currentPeriodEnd?.getTime();
      if (csvMs === undefined) continue;

      const deltaMs = Math.abs(stripeRef - csvMs);
      if (deltaMs <= TOLERANCE_MS) continue;

      const refField =
        sub.status === "trialing" && sub.trial_end != null
          ? "trial_end"
          : "current_period_end";

      const mrrCents = csvRow.mrrCents ?? 0;
      const dollarImpactCents = Math.round(mrrCents * CHURN_PROB_AT_PERIOD_DRIFT);

      findings.push({
        workspaceId: input.workspaceId,
        auditRunId: input.auditRunId,
        category: "D7",
        severity: "high",
        stripeObjectType: "subscription",
        stripeObjectId: sub.id,
        csvRowExternalId: csvRow.externalCustomerId,
        stripeValue: {
          status: sub.status,
          refField,
          refEpochSeconds: Math.floor(stripeRef / 1000),
        },
        csvValue: {
          externalCustomerId: csvRow.externalCustomerId,
          currentPeriodEnd: csvRow.currentPeriodEnd?.toISOString() ?? null,
          mrrCents: csvRow.mrrCents ?? null,
        },
        dollarImpactCents,
        explanation: `Stripe subscription ${sub.id} ${refField} disagrees with your app DB current_period_end for user ${csvRow.externalCustomerId} by ${Math.round(deltaMs / 3600000)} hours (>${TOLERANCE_MS / 3600000}h tolerance). Wrong renewal date in the customer-facing UI — risks refund disputes and confused churn signals.`,
        dedupeKey: buildDedupeKey({
          category: "D7",
          stripeObjectId: sub.id,
          csvRowExternalId: csvRow.externalCustomerId,
          // Bucket by day so re-payments don't churn the dedupe row.
          normalizedValuePair: `field=${refField}|deltaDays=${Math.floor(deltaMs / (24 * 3600 * 1000))}`,
        }),
      });
    }
  }

  return { findings };
}

function stripeReferenceMs(sub: StripeSubscription): number | null {
  if (sub.status === "trialing" && sub.trial_end != null) {
    return sub.trial_end * 1000;
  }
  // Basil 2025-03-31+ moved current_period_end to items.data[]. Try the
  // per-item field first, fall back to the deprecated top-level field
  // for pre-Basil API versions.
  const itemEnd = sub.items?.data[0]?.current_period_end;
  if (itemEnd != null) return itemEnd * 1000;
  if (sub.current_period_end != null) return sub.current_period_end * 1000;
  return null;
}
