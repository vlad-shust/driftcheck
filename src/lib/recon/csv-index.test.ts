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
  it("indexes rows by lowercased email and external_customer_id", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cust_1", email: "a@b.c" }),
      row({ externalCustomerId: "cust_2", email: "d@e.f" }),
    ]);
    expect(idx.totalRows).toBe(2);
    expect(idx.byEmail.get("a@b.c")?.externalCustomerId).toBe("cust_1");
    expect(idx.byExternalCustomerId.get("cust_2")?.email).toBe("d@e.f");
  });

  it("last-write-wins on duplicate keys", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cust_1", email: "a@b.c", planCode: "starter" }),
      row({ externalCustomerId: "cust_1", email: "a@b.c", planCode: "pro" }),
    ]);
    expect(idx.byEmail.get("a@b.c")?.planCode).toBe("pro");
    expect(idx.byExternalCustomerId.get("cust_1")?.planCode).toBe("pro");
    expect(idx.totalRows).toBe(2);
  });

  it("returns empty maps for an empty input", () => {
    const idx = buildIndexedCsv([]);
    expect(idx.totalRows).toBe(0);
    expect(idx.byEmail.size).toBe(0);
    expect(idx.byExternalCustomerId.size).toBe(0);
  });

  describe("findCustomer (id-first, email-fallback)", () => {
    it("matches by external_customer_id first", () => {
      const idx = buildIndexedCsv([
        row({ externalCustomerId: "cus_x", email: "a@b.c" }),
      ]);
      expect(idx.findCustomer("cus_x", "different@x.io")?.email).toBe("a@b.c");
    });

    it("falls back to lowercased email when id misses", () => {
      const idx = buildIndexedCsv([
        row({ externalCustomerId: "internal_42", email: "a@b.c" }),
      ]);
      expect(idx.findCustomer("cus_no_match", "A@B.C")?.externalCustomerId).toBe(
        "internal_42",
      );
    });

    it("returns undefined when neither matches", () => {
      const idx = buildIndexedCsv([row()]);
      expect(idx.findCustomer("nope", "missing@x.io")).toBeUndefined();
    });

    it("returns undefined when email is null/empty and id misses", () => {
      const idx = buildIndexedCsv([row()]);
      expect(idx.findCustomer("nope", null)).toBeUndefined();
      expect(idx.findCustomer("nope", "")).toBeUndefined();
    });
  });
});
