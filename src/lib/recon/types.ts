// src/lib/recon/types.ts
//
// Shared types for the reconciliation engine. Detectors are pure functions
// that take Stripe + CSV inputs and return `Finding[]`; the orchestrator
// concatenates the per-detector outputs and persists them.

import { createHash } from "node:crypto";
import type {
  AuditRunId,
  DriftCategory,
  DriftSeverity,
  WorkspaceId,
} from "@/lib/types/brand";

/** Per-finding shape that gets persisted to `drift_findings` (§7.3). */
export interface Finding {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  category: DriftCategory;
  severity: DriftSeverity;
  stripeObjectType: string | null;
  stripeObjectId: string | null;
  csvRowExternalId: string | null;
  stripeValue: unknown;
  csvValue: unknown;
  dollarImpactCents: number;
  explanation: string;
  /** Stable hash for re-run dedupe (§6 D2 architecture decisions). */
  dedupeKey: string;
}

/**
 * Dedupe key per §6 D2 architecture decisions:
 *   `hash(category, stripe_object_id, csv_row_external_id, normalized_value_pair)`
 * Re-runs of the same scan link to prior findings via `deduped_finding_id`.
 */
export function buildDedupeKey(input: {
  category: DriftCategory;
  stripeObjectId: string | null;
  csvRowExternalId: string | null;
  normalizedValuePair: string;
}): string {
  const h = createHash("sha256");
  h.update(input.category);
  h.update("|");
  h.update(input.stripeObjectId ?? "");
  h.update("|");
  h.update(input.csvRowExternalId ?? "");
  h.update("|");
  h.update(input.normalizedValuePair);
  return h.digest("hex").slice(0, 32);
}

/** Stripe API row shapes we care about (just the fields we read). */
export interface StripeWebhookEndpoint {
  id: string;
  url: string;
  enabled_events: string[];
  status: "enabled" | "disabled";
  created: number; // epoch seconds
}

export interface StripeEvent {
  id: string;
  type: string;
  created: number; // epoch seconds
  pending_webhooks: number;
  request: { id: string | null; idempotency_key: string | null } | null;
  data: { object: { id?: string; [k: string]: unknown } };
}

/** Snapshot of one endpoint observed during a scan. */
export interface ObservedEndpoint {
  endpoint: StripeWebhookEndpoint;
  successRatio30d: number; // 0..1
  undrainedHighSeverityEvents: string[]; // event IDs
}

/** Subset of `/v1/customers` we read. We expand customer on invoices. */
export interface StripeCustomer {
  id: string;
  email: string | null;
  deleted?: boolean;
}

/**
 * Subset of `/v1/invoices` we read. `customer` is the id; on the wire we ask
 * for `expand[]=data.customer` so it arrives as a `StripeCustomer` object —
 * the helper below normalises both shapes.
 */
export interface StripeInvoice {
  id: string;
  status: string;
  amount_paid: number;
  created: number; // epoch seconds
  customer: string | StripeCustomer | null;
}

export interface StripeSubscription {
  id: string;
  status:
    | "incomplete"
    | "incomplete_expired"
    | "trialing"
    | "active"
    | "past_due"
    | "canceled"
    | "unpaid"
    | "paused";
  customer: string | StripeCustomer;
  created: number;
  /**
   * Epoch seconds, top-level. Deprecated as of Stripe API version
   * 2025-03-31 (Basil) — moved to `items.data[].current_period_end`.
   * D7 reads `items` first, falls back to this for legacy versions.
   */
  current_period_end?: number;
  /** Epoch seconds; D7 prefers this over current_period_end when status === "trialing". */
  trial_end?: number | null;
  /**
   * Subscription items. Stripe Basil 2025-03-31+ moves billing periods
   * here. D7 reads `current_period_end`; D4 reads `price.id`.
   */
  items?: {
    data: Array<{
      current_period_end?: number;
      price?: { id: string; unit_amount?: number | null };
    }>;
  };
  /**
   * D8: active discounts on the subscription. Basil uses the `discounts`
   * array; older API versions use the singular `discount`. We read both.
   * Expanded so each entry carries its full `coupon` object.
   */
  discounts?: ReadonlyArray<string | StripeDiscount> | null;
  discount?: StripeDiscount | null;
  /**
   * D9: the card Stripe charges for this subscription. Expanded from
   * `default_payment_method`; null when the sub inherits the customer default
   * (which we don't chase in V1 — documented limitation).
   */
  default_payment_method?: string | StripePaymentMethod | null;
}

/** Subset of `/v1/coupons` we read (via an expanded discount). */
export interface StripeCoupon {
  id: string;
  /** false once redeem_by has passed or max redemptions hit — but existing
   *  discounts keep applying, which is exactly the D8 leak. */
  valid: boolean;
  percent_off: number | null;
  amount_off: number | null;
  duration: "forever" | "once" | "repeating";
  /** Epoch seconds; the date the coupon was meant to stop being usable. */
  redeem_by: number | null;
  name?: string | null;
}

/** A discount applied to a subscription/customer; carries its coupon. */
export interface StripeDiscount {
  id: string;
  coupon: StripeCoupon;
}

/** Card details off a `card`-type payment method. */
export interface StripeCard {
  brand: string;
  last4: string;
  exp_month: number; // 1–12
  exp_year: number; // 4-digit
}

/** Subset of `/v1/payment_methods` we read. */
export interface StripePaymentMethod {
  id: string;
  type: string;
  card?: StripeCard | null;
}

/** Resolve `expand`-able fields uniformly. */
export function expandedCustomer(
  v: string | StripeCustomer | null,
): StripeCustomer | null {
  if (v === null) return null;
  return typeof v === "string" ? { id: v, email: null } : v;
}

/** Resolve an `expand`-able default_payment_method uniformly. */
export function expandedPaymentMethod(
  v: string | StripePaymentMethod | null | undefined,
): StripePaymentMethod | null {
  if (v === null || v === undefined) return null;
  return typeof v === "string" ? { id: v, type: "card" } : v;
}

/** Flatten a subscription's discounts (array + legacy singular) to coupons. */
export function subscriptionDiscounts(
  sub: StripeSubscription,
): StripeDiscount[] {
  const out: StripeDiscount[] = [];
  if (sub.discount && typeof sub.discount === "object") out.push(sub.discount);
  for (const d of sub.discounts ?? []) {
    if (typeof d === "object" && d !== null) out.push(d);
  }
  return out;
}
