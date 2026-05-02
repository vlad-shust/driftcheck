// src/lib/recon/detectors/d4-plan-price.test.ts
import { describe, expect, it } from "vitest";
import { detectD4 } from "./d4-plan-price";
import { buildIndexedCsv } from "../csv-index";
import { AuditRunId, PriceId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "../types";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cus_app",
    email: "user@x.io",
    planCode: "pro",
    status: "active",
    mrrCents: 2900,
    ...overrides,
  };
}

function sub(opts: {
  id: string;
  customerId: string;
  email?: string | null;
  priceId?: string;
  /** When true, items.data exists but the entry has no price field. */
  itemsNoPrice?: boolean;
  /** When true, items is undefined entirely. */
  noItems?: boolean;
  /** When true, items.data is an empty array. */
  emptyItemsData?: boolean;
}): StripeSubscription {
  const base: StripeSubscription = {
    id: opts.id,
    status: "active",
    customer: { id: opts.customerId, email: opts.email ?? null },
    created: 1735689600,
  };
  if (opts.noItems) return base;
  if (opts.emptyItemsData) return { ...base, items: { data: [] } };
  if (opts.itemsNoPrice) return { ...base, items: { data: [{}] } };
  return {
    ...base,
    items: { data: [{ price: { id: opts.priceId ?? "price_pro" } }] },
  };
}

describe("D4 detector — plan/price drift", () => {
  it("NO FINDING: stripe price matches expected price for plan_code", () => {
    const idx = buildIndexedCsv([row()]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_1", customerId: "cus_app", email: "user@x.io", priceId: "price_pro" })],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro") },
    });
    expect(out.findings).toHaveLength(0);
  });

  it("HIGH: drift → impact = round(mrr × 0.10)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_drift", mrrCents: 2900 })]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_2", customerId: "cus_drift", email: "user@x.io", priceId: "price_legacy" }),
      ],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro") },
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D4");
    expect(f?.severity).toBe("high");
    expect(f?.stripeObjectId).toBe("sub_2");
    expect(f?.csvRowExternalId).toBe("cus_drift");
    // 2900 * 0.10 = 290
    expect(f?.dollarImpactCents).toBe(290);
    expect(f?.stripeValue).toEqual({ priceId: "price_legacy" });
    expect(f?.csvValue).toMatchObject({ planCode: "pro", expectedPriceId: "price_pro" });
  });

  it("SKIP: plan_code missing from planMap → no finding", () => {
    const idx = buildIndexedCsv([row({ planCode: "unknown_plan" })]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_3", customerId: "cus_app", email: "user@x.io", priceId: "price_legacy" })],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro") },
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: sub has no price field → no finding", () => {
    const idx = buildIndexedCsv([row()]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_4", customerId: "cus_app", email: "user@x.io", itemsNoPrice: true }),
        sub({ id: "sub_5", customerId: "cus_app", email: "user@x.io", noItems: true }),
        sub({ id: "sub_6e", customerId: "cus_app", email: "user@x.io", emptyItemsData: true }),
      ],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro") },
    });
    expect(out.findings).toHaveLength(0);
  });

  it("HIGH: drift with mrrCents missing → impact = 0 but finding still emitted", () => {
    const noMrrRow: ParsedRow = {
      externalCustomerId: "cus_no_mrr",
      email: "user@x.io",
      planCode: "pro",
      status: "active",
    };
    const idx = buildIndexedCsv([noMrrRow]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_6", customerId: "cus_no_mrr", email: "user@x.io", priceId: "price_legacy" })],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro") },
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("C4: emits one finding per CSV row when email maps to multiple rows on different plans", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cust_a", email: "shared@x.io", planCode: "pro", mrrCents: 1000 }),
      row({ externalCustomerId: "cust_b", email: "shared@x.io", planCode: "scale", mrrCents: 2000 }),
    ]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        // sub price = price_legacy → drifts vs both expected prices.
        sub({ id: "sub_x", customerId: "cus_unknown", email: "shared@x.io", priceId: "price_legacy" }),
      ],
      indexedCsv: idx,
      planMap: { pro: PriceId("price_pro"), scale: PriceId("price_scale") },
    });
    expect(out.findings).toHaveLength(2);
    const byExt = new Map(out.findings.map((f) => [f.csvRowExternalId, f]));
    expect(byExt.get("cust_a")?.dollarImpactCents).toBe(100); // 1000 * 0.10
    expect(byExt.get("cust_b")?.dollarImpactCents).toBe(200); // 2000 * 0.10
    // Distinct csvRowExternalId → distinct dedupe keys (regression guard:
    // dropping csvRowExternalId from the dedupe payload would collapse these).
    expect(out.findings[0]?.dedupeKey).not.toBe(out.findings[1]?.dedupeKey);
  });

  it("EMPTY: empty planMap → no findings even on price mismatch", () => {
    const idx = buildIndexedCsv([row()]);
    const out = detectD4({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_7", customerId: "cus_app", email: "user@x.io", priceId: "price_legacy" })],
      indexedCsv: idx,
      planMap: {},
    });
    expect(out.findings).toHaveLength(0);
  });

  it("dedupe key is stable across re-runs (no impact-dependent fields)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_dup", mrrCents: 2900 })]);
    const planMap = { pro: PriceId("price_pro") };
    const stripeSub = sub({ id: "sub_dup", customerId: "cus_dup", email: "user@x.io", priceId: "price_legacy" });
    const a = detectD4({ workspaceId: WS, auditRunId: RUN, subscriptions: [stripeSub], indexedCsv: idx, planMap });
    // Re-run with a different mrrCents on the CSV row — dedupe key must NOT change.
    const idx2 = buildIndexedCsv([row({ externalCustomerId: "cus_dup", mrrCents: 9999 })]);
    const b = detectD4({ workspaceId: WS, auditRunId: RUN, subscriptions: [stripeSub], indexedCsv: idx2, planMap });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });
});
