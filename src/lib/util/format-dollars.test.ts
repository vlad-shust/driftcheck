// src/lib/util/format-dollars.test.ts
import { describe, expect, it } from "vitest";
import { formatDollars } from "./format-dollars";

describe("formatDollars", () => {
  it("formats whole-dollar values with $ + thousands separator", () => {
    expect(formatDollars(0)).toBe("$0");
    expect(formatDollars(100)).toBe("$1");
    expect(formatDollars(1_482_000)).toBe("$14,820");
  });

  it("rounds sub-dollar cents away (severity-weighted estimate, not accounting)", () => {
    expect(formatDollars(99)).toBe("$1");
    expect(formatDollars(50)).toBe("$1");
    expect(formatDollars(49)).toBe("$0");
  });

  it("handles large numbers without exponent notation", () => {
    expect(formatDollars(100_000_000)).toBe("$1,000,000");
  });
});
