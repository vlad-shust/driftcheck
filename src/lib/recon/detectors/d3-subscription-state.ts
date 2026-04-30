// src/lib/recon/detectors/d3-subscription-state.ts
//
// D3 — Subscription state mismatch (§7.4). Two direction-locked findings:
// "leaked service" (Stripe-active + CSV-canceled, refund liability) and
// "phantom" (Stripe-canceled + CSV-active, revenue leak). Other status
// combos defer to V1.5 — D6 will cover the dunning direction.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeSubscription,
} from "../types";
import type { ParsedRow } from "@/lib/csv/parser";

export interface D3Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  indexedCsv: IndexedCsv;
}

export interface D3Output {
  findings: Finding[];
}

export function detectD3(input: D3Input): D3Output {
  const findings: Finding[] = [];

  for (const sub of input.subscriptions) {
    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;

    const csvRows = input.indexedCsv.findCustomer(customer.id, customer.email);
    // C4 multi-valued: a single Stripe sub may match several CSV rows
    // (multi-sub customers indexed by shared email). One finding per row;
    // dedupe key already discriminates by csvRow.externalCustomerId.
    for (const csvRow of csvRows) {
      const direction = compareStatus(sub.status, csvRow.status);
      if (!direction) continue;

      const severity = direction === "leaked_service" ? "critical" : "high";
      const explanation =
        direction === "leaked_service"
          ? `Stripe subscription ${sub.id} is active but your app DB has user ${csvRow.externalCustomerId} marked "canceled". You are billing them while they cannot use the product — refund liability.`
          : `Stripe subscription ${sub.id} is canceled but your app DB has user ${csvRow.externalCustomerId} marked "active". They have ongoing access without billing — revenue leak.`;

      findings.push({
        workspaceId: input.workspaceId,
        auditRunId: input.auditRunId,
        category: "D3",
        severity,
        stripeObjectType: "subscription",
        stripeObjectId: sub.id,
        csvRowExternalId: csvRow.externalCustomerId,
        stripeValue: { status: sub.status, customerId: customer.id },
        csvValue: { status: csvRow.status, externalCustomerId: csvRow.externalCustomerId },
        // §7.4 leaves the formula unspecified; severity carries urgency.
        dollarImpactCents: 0,
        explanation,
        dedupeKey: buildDedupeKey({
          category: "D3",
          stripeObjectId: sub.id,
          csvRowExternalId: csvRow.externalCustomerId,
          normalizedValuePair: `stripe=${sub.status}|csv=${csvRow.status}`,
        }),
      });
    }
  }

  return { findings };
}

function compareStatus(
  stripeStatus: StripeSubscription["status"],
  csvStatus: ParsedRow["status"],
): "leaked_service" | "phantom" | null {
  if (stripeStatus === "active" && csvStatus === "canceled") {
    return "leaked_service";
  }
  if (stripeStatus === "canceled" && csvStatus === "active") {
    return "phantom";
  }
  return null;
}
