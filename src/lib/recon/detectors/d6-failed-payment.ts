// src/lib/recon/detectors/d6-failed-payment.ts — §7.4 D6 dunning drift.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

const FAILED_SUB_STATUSES: ReadonlySet<StripeSubscription["status"]> = new Set([
  "past_due",
  "unpaid",
]);

export interface D6Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  indexedCsv: IndexedCsv;
}

export interface D6Output {
  findings: Finding[];
}

export function detectD6(input: D6Input): D6Output {
  const findings: Finding[] = [];

  for (const sub of input.subscriptions) {
    if (!FAILED_SUB_STATUSES.has(sub.status)) continue;

    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;

    const csvRows = input.indexedCsv.findCustomer(customer.id, customer.email);
    // C4 multi-valued: emit one finding per matching CSV row (multi-sub
    // customers indexed by shared email).
    for (const csvRow of csvRows) {
      if (csvRow.status !== "active") continue;
      // App already knows; suppress per §7.4 D6 trigger.
      if (csvRow.isPaymentFailed === true) continue;

      // H4: dedupe key uses (category, sub.id, csvRow.externalCustomerId).
      // Dropped mrrCents from the normalized payload — it churns the dedupe
      // identity when CSV pricing changes between scans, breaking ack flow.

      const mrrCents = csvRow.mrrCents ?? 0;
      const dollarImpactCents = Math.round(mrrCents * LEAKAGE_PROBS.pastDue);

      findings.push({
        workspaceId: input.workspaceId,
        auditRunId: input.auditRunId,
        category: "D6",
        severity: "high",
        stripeObjectType: "subscription",
        stripeObjectId: sub.id,
        csvRowExternalId: csvRow.externalCustomerId,
        stripeValue: { status: sub.status, customerId: customer.id },
        csvValue: {
          status: csvRow.status,
          externalCustomerId: csvRow.externalCustomerId,
          mrrCents: csvRow.mrrCents ?? null,
          isPaymentFailed: csvRow.isPaymentFailed ?? null,
        },
        dollarImpactCents,
        explanation: `Stripe subscription ${sub.id} is ${sub.status} but your app DB has user ${csvRow.externalCustomerId} marked "active" with no payment-failed flag. Dunning drift — user retains access while billing fails. Estimated churn-weighted impact: ${(dollarImpactCents / 100).toFixed(2)} USD/mo.`,
        // H4: include plan so two distinct CSV rows for one external id (a
        // duplicate-customer export) don't collapse to one dedupeKey and drop
        // the second finding on persist. plan_code is stable across re-scans.
        dedupeKey: buildDedupeKey({
          category: "D6",
          stripeObjectId: sub.id,
          csvRowExternalId: csvRow.externalCustomerId,
          normalizedValuePair: `stripe=${sub.status}|csv=${csvRow.status}|plan=${csvRow.planCode}`,
        }),
      });
    }
  }

  return { findings };
}
