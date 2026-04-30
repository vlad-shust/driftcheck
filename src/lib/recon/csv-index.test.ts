// src/lib/recon/csv-index.test.ts
import { describe, expect, it } from "vitest";
import { buildIndexedCsv } from "./csv-index";
import type { ParsedRow } from "@/lib/csv/parser";

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cust_1",
    email: "a@b.c",
    planCode: "pro",
    status: "active",
    ...overrides,
  };
}

describe("buildIndexedCsv", () => {
  it("indexes rows by lowercased email and external_customer_id (multi-valued maps)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cust_1", email: "a@b.c" }),
      row({ externalCustomerId: "cust_2", email: "d@e.f" }),
    ]);
    expect(idx.totalRows).toBe(2);
    expect(idx.byEmail.get("a@b.c")?.[0]?.externalCustomerId).toBe("cust_1");
    expect(idx.byExternalCustomerId.get("cust_2")?.[0]?.email).toBe("d@e.f");
  });

  it("C4: appends both rows on duplicate email or external_customer_id (no last-write-wins)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cust_1", email: "a@b.c", planCode: "starter" }),
      row({ externalCustomerId: "cust_1", email: "a@b.c", planCode: "pro" }),
    ]);
    const byEmail = idx.byEmail.get("a@b.c");
    expect(byEmail).toHaveLength(2);
    expect(byEmail?.map((r) => r.planCode)).toEqual(["starter", "pro"]);
    const byId = idx.byExternalCustomerId.get("cust_1");
    expect(byId).toHaveLength(2);
    expect(byId?.map((r) => r.planCode)).toEqual(["starter", "pro"]);
    expect(idx.totalRows).toBe(2);
  });

  it("returns empty maps for an empty input", () => {
    const idx = buildIndexedCsv([]);
    expect(idx.totalRows).toBe(0);
    expect(idx.byEmail.size).toBe(0);
    expect(idx.byExternalCustomerId.size).toBe(0);
  });

  describe("findCustomer (id-first, email-fallback)", () => {
    it("matches by external_customer_id first (single-row case)", () => {
      const idx = buildIndexedCsv([
        row({ externalCustomerId: "cus_x", email: "a@b.c" }),
      ]);
      const matches = idx.findCustomer("cus_x", "different@x.io");
      expect(matches).toHaveLength(1);
      expect(matches[0]?.email).toBe("a@b.c");
    });

    it("falls back to lowercased email when id misses", () => {
      const idx = buildIndexedCsv([
        row({ externalCustomerId: "internal_42", email: "a@b.c" }),
      ]);
      const matches = idx.findCustomer("cus_no_match", "A@B.C");
      expect(matches).toHaveLength(1);
      expect(matches[0]?.externalCustomerId).toBe("internal_42");
    });

    it("returns empty array when neither matches", () => {
      const idx = buildIndexedCsv([row()]);
      expect(idx.findCustomer("nope", "missing@x.io")).toEqual([]);
    });

    it("returns empty array when email is null/empty and id misses", () => {
      const idx = buildIndexedCsv([row()]);
      expect(idx.findCustomer("nope", null)).toEqual([]);
      expect(idx.findCustomer("nope", "")).toEqual([]);
    });

    it("C4: returns ALL rows when multiple share the lookup email", () => {
      const idx = buildIndexedCsv([
        row({ externalCustomerId: "cust_a", email: "shared@x.io", planCode: "starter" }),
        row({ externalCustomerId: "cust_b", email: "shared@x.io", planCode: "pro" }),
      ]);
      // id miss → email fallback → both rows returned
      const matches = idx.findCustomer("cus_unknown", "shared@x.io");
      expect(matches).toHaveLength(2);
      expect(matches.map((r) => r.planCode).sort()).toEqual(["pro", "starter"]);
    });
  });
});
