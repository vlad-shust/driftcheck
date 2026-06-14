// src/lib/recon/detectors/d8-expired-coupon.ts — §7.4 D8 expired-coupon drift.
//
// Key-only (no CSV). A coupon's `redeem_by` only blocks NEW redemptions —
// discounts already attached to a subscription keep applying for the coupon's
// `duration`. So a "Black Friday, redeem by Nov 30" coupon with duration
// `forever`/`repeating` keeps discounting existing subscribers months later.
// We flag any active/trialing subscription still carrying a discount whose
// coupon is past its redeem_by (or Stripe already marked it valid:false).

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import {
  buildDedupeKey,
  subscriptionDiscounts,
  type Finding,
  type StripeCoupon,
  type StripeSubscription,
} from "../types";

const LIVE_STATUSES: ReadonlySet<StripeSubscription["status"]> = new Set([
  "active",
  "trialing",
]);

export interface D8Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  subscriptions: readonly StripeSubscription[];
  scanAt: Date;
}

export interface D8Output {
  findings: Finding[];
}

/** Per-cycle revenue given away by this coupon, in cents. amount_off is capped
 *  at the line price — Stripe never discounts an invoice below zero. */
function discountCents(coupon: StripeCoupon, unitAmount: number | null): number {
  if (coupon.amount_off != null) {
    return unitAmount != null
      ? Math.min(coupon.amount_off, unitAmount)
      : coupon.amount_off;
  }
  if (coupon.percent_off != null && unitAmount != null) {
    return Math.round((unitAmount * coupon.percent_off) / 100);
  }
  return 0;
}

export function detectD8(input: D8Input): D8Output {
  const findings: Finding[] = [];
  const scanSec = Math.floor(input.scanAt.getTime() / 1000);

  for (const sub of input.subscriptions) {
    if (!LIVE_STATUSES.has(sub.status)) continue;

    const unitAmount = sub.items?.data[0]?.price?.unit_amount ?? null;

    for (const discount of subscriptionDiscounts(sub)) {
      const coupon = discount.coupon;
      const pastRedeemBy = coupon.redeem_by != null && coupon.redeem_by < scanSec;
      const expired = coupon.valid === false || pastRedeemBy;
      if (!expired) continue;

      const perCycleCents = discountCents(coupon, unitAmount);
      const couponName = coupon.name ?? coupon.id;
      const off =
        coupon.percent_off != null
          ? `${coupon.percent_off}% off`
          : coupon.amount_off != null
            ? `${(coupon.amount_off / 100).toFixed(2)} off`
            : "a discount";

      // A `once` coupon discounts a single invoice, not every cycle — it's a
      // one-time give-away, so it must NOT feed the recurring monthly leakage
      // rollup (medium is excluded from computeTotalLeakageCents). `forever` /
      // `repeating` keep applying, so they stay high + recurring.
      const oneTime = coupon.duration === "once";
      const severity = oneTime ? "medium" : "high";
      const dollarImpactCents = perCycleCents;
      const explanation = oneTime
        ? `Subscription ${sub.id} still carries coupon "${couponName}" (${off}) whose redemption window has closed. Its duration is "once", so it discounts a single invoice — a one-time give-away of ${(dollarImpactCents / 100).toFixed(2)} USD, not a recurring leak.`
        : `Subscription ${sub.id} still carries coupon "${couponName}" (${off}) whose redemption window has closed — Stripe stopped new sign-ups from using it, but this existing discount keeps applying every cycle. Estimated give-away: ${(dollarImpactCents / 100).toFixed(2)} USD/mo.`;

      findings.push({
        workspaceId: input.workspaceId,
        auditRunId: input.auditRunId,
        category: "D8",
        severity,
        stripeObjectType: "subscription",
        stripeObjectId: sub.id,
        csvRowExternalId: null,
        stripeValue: {
          subscriptionId: sub.id,
          couponId: coupon.id,
          couponName: coupon.name ?? null,
          duration: coupon.duration,
          redeemBy: coupon.redeem_by,
          valid: coupon.valid,
          percentOff: coupon.percent_off,
          amountOff: coupon.amount_off,
        },
        csvValue: null,
        dollarImpactCents,
        explanation,
        // H4: stable identity = (category, sub, coupon). No amounts — those
        // churn the dedupe key across re-scans if pricing changes.
        dedupeKey: buildDedupeKey({
          category: "D8",
          stripeObjectId: sub.id,
          csvRowExternalId: null,
          normalizedValuePair: `coupon=${coupon.id}`,
        }),
      });
    }
  }

  return { findings };
}
