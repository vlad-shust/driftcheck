// src/lib/csv/scrub-samples.test.ts
import { describe, expect, it } from "vitest";
import { scrubCell, scrubSamples } from "./scrub-samples";

describe("scrubCell", () => {
  it("masks a whole-cell email but keeps the TLD", () => {
    expect(scrubCell("jane.doe@acme.io")).toBe("***@***.io");
  });

  it("lowercases the preserved TLD", () => {
    expect(scrubCell("x@y.COM")).toBe("***@***.com");
  });

  it("masks an email embedded in a longer cell", () => {
    expect(scrubCell("contact: jane@acme.io (primary)")).toBe(
      "contact: ***@***.io (primary)",
    );
  });

  it("masks every email when a cell holds more than one", () => {
    expect(scrubCell("a@x.com, b@y.org")).toBe("***@***.com, ***@***.org");
  });

  it("masks Stripe object ids but keeps the prefix", () => {
    expect(scrubCell("cus_ABC123xyz")).toBe("cus_***");
    expect(scrubCell("sub_9988")).toBe("sub_***");
    expect(scrubCell("price_1MfooBAR")).toBe("price_***");
    expect(scrubCell("inv_0001")).toBe("inv_***");
  });

  it("redacts secret-key-shaped values entirely", () => {
    expect(scrubCell("sk_live_51HxyzABCdef")).toBe("[redacted]");
    expect(scrubCell("sk_test_51HxyzABCdef")).toBe("[redacted]");
    expect(scrubCell("rk_live_abcd1234")).toBe("[redacted]");
    expect(scrubCell("whsec_abcd1234efgh")).toBe("[redacted]");
  });

  it("redacts a secret embedded in surrounding text", () => {
    expect(scrubCell("key=sk_live_51HxyzABCdef (old)")).toBe("[redacted]");
  });

  it("truncates long free text to 40 chars + ellipsis", () => {
    expect(scrubCell("a".repeat(80))).toBe(`${"a".repeat(40)}…`);
  });

  it("leaves short, non-PII values untouched", () => {
    expect(scrubCell("active")).toBe("active");
    expect(scrubCell("2025-01-15")).toBe("2025-01-15");
    expect(scrubCell("pro")).toBe("pro");
    expect(scrubCell("4999")).toBe("4999");
  });

  it("trims and returns empty for blank cells", () => {
    expect(scrubCell("   ")).toBe("");
    expect(scrubCell("")).toBe("");
  });

  it("does not mistake a plain UUID for a secret or email", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    expect(scrubCell(uuid)).toBe(uuid);
  });
});

describe("scrubSamples", () => {
  it("scrubs every cell and preserves grid shape", () => {
    const grid = [
      ["cus_ABC", "jane@acme.io", "pro"],
      ["cus_DEF", "joe@acme.io", "free"],
    ];
    expect(scrubSamples(grid)).toEqual([
      ["cus_***", "***@***.io", "pro"],
      ["cus_***", "***@***.io", "free"],
    ]);
  });
});
