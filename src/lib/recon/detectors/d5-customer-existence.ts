// src/lib/recon/detectors/d5-customer-existence.ts
//
// D5 — Customer-existence drift (§7.4).
// Stripe customer with ≥1 paid invoice in 90d AND no CSV row by lowercased
// email = ghost. Severity: critical if active sub, else high. Inverse
// direction is intentionally NOT a finding.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeInvoice,
  type StripeSubscription,
} from "../types";

const ACTIVE_SUB_STATUSES: ReadonlySet<StripeSubscription["status"]> = new Set([
  "active",
  "trialing",
  "past_due",
]);

// Live subscription relationship that simply isn't collecting right now — NOT a
// one-time/guest purchase. Kept distinct so the explanation doesn't claim
// "guest checkout" for someone Stripe still has a (paused/unpaid) sub for.
const UNCOLLECTED_SUB_STATUSES: ReadonlySet<StripeSubscription["status"]> =
  new Set(["unpaid", "paused"]);

export type GhostSubStatus = "active" | "uncollected" | "one_time_only";

export interface AggregatedCustomer {
  customerId: string;
  email: string;
  paidCents: number;
}

export interface D5Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  aggregates: ReadonlyMap<string, AggregatedCustomer>;
  indexedCsv: IndexedCsv;
  ghostSubStatus: ReadonlyMap<string, GhostSubStatus>;
}

export interface D5Output {
  findings: Finding[];
  ghostCustomerIds: string[];
}

export function detectD5(input: D5Input): D5Output {
  const findings: Finding[] = [];
  const ghostCustomerIds: string[] = [];

  for (const agg of input.aggregates.values()) {
    if (input.indexedCsv.byEmail.has(agg.email)) continue;

    ghostCustomerIds.push(agg.customerId);

    const status = input.ghostSubStatus.get(agg.customerId) ?? "one_time_only";
    const severity = status === "active" ? "critical" : "high";

    const explanation =
      status === "active"
        ? `Stripe customer ${agg.customerId} (${agg.email}) has an active subscription and ${(agg.paidCents / 100).toFixed(2)} USD of paid invoices in the last 90 days, but no row in your application's user CSV. Likely cause: signup webhook silently failed and the user was never created in your DB.`
        : status === "uncollected"
          ? `Stripe customer ${agg.customerId} (${agg.email}) has a subscription that isn't currently collecting (unpaid or paused) and ${(agg.paidCents / 100).toFixed(2)} USD of paid invoices in the last 90 days, but no row in your CSV. The subscription relationship exists — likely a signup webhook drop, not a guest checkout.`
          : `Stripe customer ${agg.customerId} (${agg.email}) paid ${(agg.paidCents / 100).toFixed(2)} USD on one-time invoices in the last 90 days, but no row in your CSV. Either a guest checkout that never created an account, or a webhook drop on customer.created.`;

    findings.push({
      workspaceId: input.workspaceId,
      auditRunId: input.auditRunId,
      category: "D5",
      severity,
      stripeObjectType: "customer",
      stripeObjectId: agg.customerId,
      csvRowExternalId: null,
      stripeValue: {
        customerId: agg.customerId,
        email: agg.email,
        paidIn90dCents: agg.paidCents,
        subStatus: status,
      },
      csvValue: null,
      dollarImpactCents: agg.paidCents,
      explanation,
      // H4: dedupe identity is (category, customerId, status-direction).
      // Status flip (active ↔ one_time_only) is a real direction change worth
      // a fresh ack; paidCents is excluded because every new invoice would
      // otherwise churn the bucket and break V1.5 ack/dismiss survival.
      dedupeKey: buildDedupeKey({
        category: "D5",
        stripeObjectId: agg.customerId,
        csvRowExternalId: null,
        normalizedValuePair: `status=${status}`,
      }),
    });
  }

  return { findings, ghostCustomerIds };
}

export function aggregatePaidByCustomer(
  invoices: readonly StripeInvoice[],
): Map<string, AggregatedCustomer> {
  const out = new Map<string, AggregatedCustomer>();
  for (const inv of invoices) {
    const customer = expandedCustomer(inv.customer);
    if (!customer) continue;
    if (customer.deleted === true) continue;
    const email = customer.email?.toLowerCase().trim() ?? "";
    // Can't join without email; skip silently per §7.4.
    if (email === "") continue;

    const existing = out.get(customer.id);
    if (existing) {
      existing.paidCents += inv.amount_paid;
    } else {
      out.set(customer.id, {
        customerId: customer.id,
        email,
        paidCents: inv.amount_paid,
      });
    }
  }
  return out;
}

export function classifyGhostStatus(
  subStatuses: readonly StripeSubscription["status"][],
): GhostSubStatus {
  if (subStatuses.some((s) => ACTIVE_SUB_STATUSES.has(s))) return "active";
  if (subStatuses.some((s) => UNCOLLECTED_SUB_STATUSES.has(s))) {
    return "uncollected";
  }
  return "one_time_only";
}
