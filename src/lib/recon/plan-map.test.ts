// src/lib/recon/plan-map.test.ts
import { describe, expect, it } from "vitest";
import { derivePlanMap } from "./plan-map";
import { PLAN_MAP_DERIVATION } from "./heuristics";
import { buildIndexedCsv } from "./csv-index";
import type { ParsedRow } from "@/lib/csv/parser";
import type { StripeSubscription } from "./types";

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cus_default",
    email: "default@x.io",
    planCode: "pro",
    status: "active",
    ...overrides,
  };
}

function sub(opts: {
  id: string;
  customerId: string;
  email?: string | null;
  priceId?: string | null;
}): StripeSubscription {
  const base: StripeSubscription = {
    id: opts.id,
    status: "active",
    customer: { id: opts.customerId, email: opts.email ?? null },
    created: 1735689600,
  };
  if (opts.priceId === undefined) return base;
  if (opts.priceId === null) return { ...base, items: { data: [] } };
  return { ...base, items: { data: [{ price: { id: opts.priceId } }] } };
}

describe("derivePlanMap", () => {
  it("emits modal price when sample ≥ 3 and modal share ≥ 0.70", () => {
    const idx = buildIndexedCsv(
      ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    const subs = ["a", "b", "c"].map((id) =>
      sub({ id: `sub_${id}`, customerId: `cus_${id}`, email: `${id}@x.io`, priceId: "price_pro" }),
    );
    expect(derivePlanMap(idx, subs)).toEqual({ pro: "price_pro" });
  });

  it("skips plan_code when modal share is below threshold", () => {
    // 4 customers on plan_code=pro: 2 price_a, 2 price_b → modal share = 0.5
    const idx = buildIndexedCsv(
      ["a", "b", "c", "d"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    const subs = [
      sub({ id: "s1", customerId: "cus_a", email: "a@x.io", priceId: "price_a" }),
      sub({ id: "s2", customerId: "cus_b", email: "b@x.io", priceId: "price_a" }),
      sub({ id: "s3", customerId: "cus_c", email: "c@x.io", priceId: "price_b" }),
      sub({ id: "s4", customerId: "cus_d", email: "d@x.io", priceId: "price_b" }),
    ];
    expect(derivePlanMap(idx, subs)).toEqual({});
  });

  it("skips plan_code when sample is below MIN_SAMPLE", () => {
    const idx = buildIndexedCsv(
      ["a", "b"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    const subs = ["a", "b"].map((id) =>
      sub({ id: `s_${id}`, customerId: `cus_${id}`, email: `${id}@x.io`, priceId: "price_pro" }),
    );
    expect(derivePlanMap(idx, subs)).toEqual({});
  });

  it("emits per-plan_code mappings when both clear thresholds independently", () => {
    const rows: ParsedRow[] = [];
    for (const id of ["a", "b", "c"]) {
      rows.push(row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }));
    }
    for (const id of ["d", "e", "f"]) {
      rows.push(
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "scale" }),
      );
    }
    const idx = buildIndexedCsv(rows);
    const subs: StripeSubscription[] = [
      sub({ id: "s_a", customerId: "cus_a", email: "a@x.io", priceId: "price_pro" }),
      sub({ id: "s_b", customerId: "cus_b", email: "b@x.io", priceId: "price_pro" }),
      sub({ id: "s_c", customerId: "cus_c", email: "c@x.io", priceId: "price_pro" }),
      sub({ id: "s_d", customerId: "cus_d", email: "d@x.io", priceId: "price_scale" }),
      sub({ id: "s_e", customerId: "cus_e", email: "e@x.io", priceId: "price_scale" }),
      sub({ id: "s_f", customerId: "cus_f", email: "f@x.io", priceId: "price_scale" }),
    ];
    expect(derivePlanMap(idx, subs)).toEqual({
      pro: "price_pro",
      scale: "price_scale",
    });
  });

  it("returns empty map for empty inputs", () => {
    const idx = buildIndexedCsv([]);
    expect(derivePlanMap(idx, [])).toEqual({});
  });

  it("ignores subs with no items / no price", () => {
    const idx = buildIndexedCsv(
      ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    const subs = [
      sub({ id: "s_a", customerId: "cus_a", email: "a@x.io", priceId: null }), // no items
      sub({ id: "s_b", customerId: "cus_b", email: "b@x.io" }), // items undefined
      sub({ id: "s_c", customerId: "cus_c", email: "c@x.io", priceId: "price_pro" }),
    ];
    // Only sub_c counts → sample = 1, below MIN_SAMPLE.
    expect(derivePlanMap(idx, subs)).toEqual({});
  });

  it("thresholds in PLAN_MAP_DERIVATION match the documented values", () => {
    expect(PLAN_MAP_DERIVATION.minSample).toBe(3);
    expect(PLAN_MAP_DERIVATION.minModalShare).toBeCloseTo(0.7);
  });

  // T1+T2: lock the two derivation predicates separately.
  it("emits when modal share is exactly at the 0.70 threshold (10 customers, 7 modal)", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const idx = buildIndexedCsv(
      ids.map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    // 7 of 10 on price_pro → exactly 0.70 share. Predicate is `<` not `<=`,
    // so this should EMIT.
    const subs = ids.map((id, i) =>
      sub({
        id: `s_${id}`,
        customerId: `cus_${id}`,
        email: `${id}@x.io`,
        priceId: i < 7 ? "price_pro" : "price_legacy",
      }),
    );
    expect(derivePlanMap(idx, subs)).toEqual({ pro: "price_pro" });
  });

  it("skips when sample=3 but modal share = 2/3 ≈ 0.67 (below 0.70)", () => {
    const idx = buildIndexedCsv(
      ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
    );
    const subs = [
      sub({ id: "s_a", customerId: "cus_a", email: "a@x.io", priceId: "price_pro" }),
      sub({ id: "s_b", customerId: "cus_b", email: "b@x.io", priceId: "price_pro" }),
      sub({ id: "s_c", customerId: "cus_c", email: "c@x.io", priceId: "price_legacy" }),
    ];
    expect(derivePlanMap(idx, subs)).toEqual({});
  });

  // Bug #9: the modal vote was counted per matched CSV row, not per
  // subscription. The LOCKED email-fallback returns every row sharing an email,
  // so one subscription whose Stripe customer id is absent from the CSV could
  // cast N votes and defeat the modal-consensus threshold.
  it("counts ONE vote per subscription even when email-fallback returns duplicate rows", () => {
    const rows: ParsedRow[] = [];
    // 3 real customers on price_pro, matched 1:1 by external id.
    for (const id of ["a", "b", "c"]) {
      rows.push(
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      );
    }
    // 4 duplicate rows sharing one email, all plan_code=pro.
    for (let i = 0; i < 4; i++) {
      rows.push(
        row({ externalCustomerId: `team_${i}`, email: "team@x.io", planCode: "pro" }),
      );
    }
    const idx = buildIndexedCsv(rows);
    const subs = [
      sub({ id: "s_a", customerId: "cus_a", email: "a@x.io", priceId: "price_pro" }),
      sub({ id: "s_b", customerId: "cus_b", email: "b@x.io", priceId: "price_pro" }),
      sub({ id: "s_c", customerId: "cus_c", email: "c@x.io", priceId: "price_pro" }),
      // Stripe customer id absent from the CSV index → email-falls-back to the
      // 4 team@x.io rows. Per-row counting would cast 4 votes for price_legacy
      // → modal share 3/7 ≈ 0.43 < 0.70 → mapping dropped. Per-sub counting →
      // {price_pro:3, price_legacy:1} → modal 0.75 → maps pro→price_pro.
      sub({
        id: "s_team",
        customerId: "cus_team_absent",
        email: "team@x.io",
        priceId: "price_legacy",
      }),
    ];
    expect(derivePlanMap(idx, subs)).toEqual({ pro: "price_pro" });
  });

  // C2 regression: malicious plan_code values must not return Object.prototype methods.
  it("plan_code values like '__proto__' / 'toString' don't poison the lookup", () => {
    const idx = buildIndexedCsv(
      ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "__proto__" }),
      ),
    );
    const subs = ["a", "b", "c"].map((id) =>
      sub({ id: `s_${id}`, customerId: `cus_${id}`, email: `${id}@x.io`, priceId: "price_x" }),
    );
    const result = derivePlanMap(idx, subs);
    // The plan_code is stored as an own key on a null-prototype object.
    expect(result["__proto__"]).toBe("price_x");
    // Non-existent keys must not return inherited Object.prototype methods.
    expect(result["toString"]).toBeUndefined();
    expect(result["hasOwnProperty"]).toBeUndefined();
  });
});
