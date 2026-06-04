// src/lib/recon/detectors/d10-uncollected-subscription.test.ts
import { describe, expect, it } from "vitest";
import { detectD10 } from "./d10-uncollected-subscription";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "../types";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
const SCAN = new Date("2026-06-03T00:00:00Z");

function sub(opts: {
  id?: string;
  status?: StripeSubscription["status"];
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
  };
}

function run(subscriptions: StripeSubscription[]) {
  return detectD10({ workspaceId: WS, auditRunId: RUN, scanAt: SCAN, subscriptions });
}

describe("D10 detector — uncollected subscription", () => {
  it("HIGH: past_due sub → impact = unit × 0.65", () => {
    const out = run([sub({ status: "past_due", unitAmount: 2900 })]);
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D10");
    expect(f?.severity).toBe("high");
    expect(f?.stripeObjectType).toBe("subscription");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.dollarImpactCents).toBe(1885); // round(2900 * 0.65)
    expect(f?.explanation).toMatch(/past due/);
  });

  it("CRITICAL: unpaid sub → impact = unit × 0.9", () => {
    const out = run([sub({ id: "sub_u", status: "unpaid", unitAmount: 10000 })]);
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("critical");
    expect(f?.dollarImpactCents).toBe(9000); // round(10000 * 0.9)
    expect(f?.explanation).toMatch(/unpaid/);
  });

  it("NOT FIRED: active / trialing / paused / canceled are collecting or gone", () => {
    const out = run([
      sub({ id: "a", status: "active" }),
      sub({ id: "t", status: "trialing" }),
      sub({ id: "p", status: "paused" }),
      sub({ id: "c", status: "canceled" }),
    ]);
    expect(out.findings).toHaveLength(0);
  });

  it("unknown unit_amount → impact 0 but still flagged", () => {
    const out = run([
      {
        id: "sub_no_price",
        status: "past_due",
        customer: { id: "cus_1", email: null },
        created: 1700000000,
      },
    ]);
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
  });

  it("dedupe key stable across identical scans, distinct per status", () => {
    const a = run([sub({ status: "past_due" })]);
    const b = run([sub({ status: "past_due" })]);
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
    const unpaid = run([sub({ status: "unpaid" })]);
    // same sub id, different status → different identity
    expect(unpaid.findings[0]?.dedupeKey).not.toBe(a.findings[0]?.dedupeKey);
  });
});
