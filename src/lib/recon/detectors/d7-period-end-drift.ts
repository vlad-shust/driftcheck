// src/lib/recon/detectors/d7-period-end-drift.ts — §7.4 D7 period-end drift.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TOLERANCE_MS = DAY_MS;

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
      const dollarImpactCents = Math.round(mrrCents * LEAKAGE_PROBS.periodDrift);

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
        explanation: `Stripe subscription ${sub.id} ${refField} disagrees with your app DB current_period_end for user ${csvRow.externalCustomerId} by ${Math.round(deltaMs / HOUR_MS)} hours (>${TOLERANCE_MS / HOUR_MS}h tolerance). Wrong renewal date in the customer-facing UI — risks refund disputes and confused churn signals.`,
        // H4: dedupe key uses (category, sub.id, csvRow.externalCustomerId).
        // Dropped deltaDays bucket — drift magnitude churns the dedupe
        // identity when retries land on different bucket boundaries,
        // creating false-new findings on each scan.
        dedupeKey: buildDedupeKey({
          category: "D7",
          stripeObjectId: sub.id,
          csvRowExternalId: csvRow.externalCustomerId,
          normalizedValuePair: `field=${refField}`,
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
