// src/lib/recon/detectors/d8-expired-coupon.test.ts
import { describe, expect, it } from "vitest";
import { detectD8 } from "./d8-expired-coupon";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type {
  StripeCoupon,
  StripeDiscount,
  StripeSubscription,
} from "../types";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
const SCAN = new Date("2026-05-30T00:00:00Z");
const SCAN_SEC = Math.floor(SCAN.getTime() / 1000);
const DAY = 24 * 3600;

function coupon(overrides: Partial<StripeCoupon> = {}): StripeCoupon {
  return {
    id: "co_blackfriday",
    valid: true,
    percent_off: 20,
    amount_off: null,
    duration: "forever",
    redeem_by: null,
    name: "BLACKFRIDAY",
    ...overrides,
  };
}

function discount(c: StripeCoupon): StripeDiscount {
  return { id: "di_1", coupon: c };
}

function sub(opts: {
  id?: string;
  status?: StripeSubscription["status"];
  discounts?: StripeDiscount[];
  discount?: StripeDiscount | null;
  unitAmount?: number | null;
}): StripeSubscription {
  return {
    id: opts.id ?? "sub_1",
    status: opts.status ?? "active",
    customer: { id: "cus_1", email: "a@b.com" },
    created: 1700000000,
    items: {
      data: [{ price: { id: "price_1", unit_amount: opts.unitAmount ?? 5000 } }],
    },
    ...(opts.discounts ? { discounts: opts.discounts } : {}),
    ...(opts.discount !== undefined ? { discount: opts.discount } : {}),
  };
}

describe("D8 detector — expired coupon still applied", () => {
  it("HIGH: redeem_by in the past, still applied → percent_off × unit_amount", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          discounts: [discount(coupon({ redeem_by: SCAN_SEC - 30 * DAY }))],
          unitAmount: 5000,
        }),
      ],
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D8");
    expect(f?.severity).toBe("high");
    expect(f?.stripeObjectType).toBe("subscription");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.dollarImpactCents).toBe(1000); // 20% of 5000
    expect(f?.explanation).toMatch(/redemption window has closed/i);
  });

  it("HIGH: coupon valid=false flags even with no redeem_by", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({ discounts: [discount(coupon({ valid: false, redeem_by: null }))] }),
      ],
    });
    expect(out.findings).toHaveLength(1);
  });

  it("amount_off coupon → impact is the flat amount, ignores unit price", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          unitAmount: 9900,
          discounts: [
            discount(
              coupon({
                percent_off: null,
                amount_off: 1500,
                redeem_by: SCAN_SEC - DAY,
              }),
            ),
          ],
        }),
      ],
    });
    expect(out.findings[0]?.dollarImpactCents).toBe(1500);
  });

  it("percent_off but unknown unit_amount → impact 0 (still flagged)", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        {
          id: "sub_no_price",
          status: "active",
          customer: { id: "cus_1", email: null },
          created: 1700000000,
          discounts: [discount(coupon({ redeem_by: SCAN_SEC - DAY }))],
        },
      ],
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
  });

  it("reads the legacy singular `discount` field too", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({ discount: discount(coupon({ redeem_by: SCAN_SEC - DAY })) }),
      ],
    });
    expect(out.findings).toHaveLength(1);
  });

  it("NOT FIRED: coupon still within its redemption window", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({ discounts: [discount(coupon({ redeem_by: SCAN_SEC + 30 * DAY }))] }),
      ],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: valid coupon with no redeem_by (an intentional forever discount)", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ discounts: [discount(coupon())] })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: canceled subscription with an expired coupon (no live revenue)", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          status: "canceled",
          discounts: [discount(coupon({ redeem_by: SCAN_SEC - DAY }))],
        }),
      ],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: subscription with no discount", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({})],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("dedupe keys stable across identical scans", () => {
    const subs = [sub({ discounts: [discount(coupon({ redeem_by: SCAN_SEC - DAY }))] })];
    const a = detectD8({ workspaceId: WS, auditRunId: RUN, scanAt: SCAN, subscriptions: subs });
    const b = detectD8({ workspaceId: WS, auditRunId: RUN, scanAt: SCAN, subscriptions: subs });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });

  it("trialing subscription with expired coupon is flagged", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({ status: "trialing", discounts: [discount(coupon({ redeem_by: SCAN_SEC - DAY }))] }),
      ],
    });
    expect(out.findings).toHaveLength(1);
  });

  // Bug #7: a `once` coupon discounts a single invoice — it must be MEDIUM
  // (excluded from the recurring leakage rollup), not a per-month leak.
  it("MEDIUM + one-time copy: duration=once coupon isn't recurring leakage", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          unitAmount: 5000,
          discounts: [
            discount(
              coupon({ duration: "once", percent_off: 20, redeem_by: SCAN_SEC - DAY }),
            ),
          ],
        }),
      ],
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("medium"); // excluded from computeTotalLeakageCents
    expect(f?.dollarImpactCents).toBe(1000);
    expect(f?.explanation).toMatch(/one-time give-away/i);
    expect(f?.explanation).not.toMatch(/\/mo/);
  });

  it("forever coupon stays HIGH + recurring", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          unitAmount: 5000,
          discounts: [
            discount(
              coupon({ duration: "forever", percent_off: 20, redeem_by: SCAN_SEC - DAY }),
            ),
          ],
        }),
      ],
    });
    expect(out.findings[0]?.severity).toBe("high");
    expect(out.findings[0]?.explanation).toMatch(/USD\/mo/);
  });

  // Bug #8: amount_off must be capped at the line price — Stripe never
  // discounts an invoice below zero.
  it("amount_off is capped at unit_amount", () => {
    const out = detectD8({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({
          unitAmount: 1000,
          discounts: [
            discount(
              coupon({
                percent_off: null,
                amount_off: 1500, // exceeds the 1000 line price
                redeem_by: SCAN_SEC - DAY,
              }),
            ),
          ],
        }),
      ],
    });
    expect(out.findings[0]?.dollarImpactCents).toBe(1000); // not 1500
  });
});
