// src/lib/recon/detectors/d9-card-expiry.test.ts
import { describe, expect, it } from "vitest";
import { detectD9 } from "./d9-card-expiry";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripePaymentMethod, StripeSubscription } from "../types";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
// Scan in May 2026 → "this + next month" window covers May & June 2026.
const SCAN = new Date("2026-05-30T00:00:00Z");

function pm(expMonth: number, expYear: number): StripePaymentMethod {
  return {
    id: "pm_1",
    type: "card",
    card: { brand: "visa", last4: "4242", exp_month: expMonth, exp_year: expYear },
  };
}

function sub(opts: {
  id?: string;
  status?: StripeSubscription["status"];
  pm?: StripePaymentMethod | string | null;
  unitAmount?: number | null;
}): StripeSubscription {
  return {
    id: opts.id ?? "sub_1",
    status: opts.status ?? "active",
    customer: { id: "cus_1", email: "a@b.com" },
    created: 1700000000,
    items: {
      data: [{ price: { id: "price_1", unit_amount: opts.unitAmount ?? 2900 } }],
    },
    ...(opts.pm !== undefined ? { default_payment_method: opts.pm } : {}),
  };
}

describe("D9 detector — card expiring soon", () => {
  it("HIGH: card expires this month → impact = unit × 0.5", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: pm(5, 2026), unitAmount: 2900 })],
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D9");
    expect(f?.severity).toBe("high");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.dollarImpactCents).toBe(1450); // round(2900 * 0.5)
    expect(f?.explanation).toMatch(/ending 4242 that expires 05\/2026/);
  });

  it("HIGH: card expires next month (June 2026)", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: pm(6, 2026) })],
    });
    expect(out.findings).toHaveLength(1);
  });

  it("HIGH: already-expired card (last month) is flagged + labeled 'expired'", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: pm(4, 2026) })],
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.explanation).toMatch(/expired 04\/2026/);
  });

  it("year-boundary: Dec scan flags Jan-next-year card", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: new Date("2026-12-15T00:00:00Z"),
      subscriptions: [sub({ pm: pm(1, 2027) })],
    });
    expect(out.findings).toHaveLength(1);
  });

  it("NOT FIRED: card expires in 2 months (July 2026) — outside the window", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: pm(7, 2026) })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: card expires far in the future", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: pm(12, 2030) })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: canceled subscription (no live revenue)", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ status: "canceled", pm: pm(5, 2026) })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: no default payment method on the sub (inherits customer default)", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: null })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: default PM is an unexpanded id string (can't read card)", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [sub({ pm: "pm_unexpanded" })],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: non-card payment method", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        sub({ pm: { id: "pm_sepa", type: "sepa_debit", card: null } }),
      ],
    });
    expect(out.findings).toHaveLength(0);
  });

  it("unknown unit_amount → impact 0 but still flagged", () => {
    const out = detectD9({
      workspaceId: WS,
      auditRunId: RUN,
      scanAt: SCAN,
      subscriptions: [
        {
          id: "sub_no_price",
          status: "active",
          customer: { id: "cus_1", email: null },
          created: 1700000000,
          default_payment_method: pm(5, 2026),
        },
      ],
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
  });

  it("dedupe keys stable across identical scans", () => {
    const subs = [sub({ pm: pm(5, 2026) })];
    const a = detectD9({ workspaceId: WS, auditRunId: RUN, scanAt: SCAN, subscriptions: subs });
    const b = detectD9({ workspaceId: WS, auditRunId: RUN, scanAt: SCAN, subscriptions: subs });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });
});
