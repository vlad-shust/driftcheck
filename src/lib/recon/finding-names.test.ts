// src/lib/recon/finding-names.test.ts

import { describe, expect, it } from "vitest";
import { findingTypeName } from "./finding-names";
import type { DriftCategory } from "@/lib/types/brand";

const ALL_CATEGORIES: readonly DriftCategory[] = [
  "D1",
  "D2",
  "D3",
  "D4",
  "D5",
  "D6",
  "D7",
];

describe("findingTypeName", () => {
  it("returns a non-empty founder-facing name for every DriftCategory", () => {
    for (const c of ALL_CATEGORIES) {
      const name = findingTypeName(c);
      expect(name.length).toBeGreaterThan(0);
      // Founder-facing names must not leak the internal Dx code.
      expect(name).not.toMatch(/\bD[1-9]\b/);
    }
  });

  it("returns distinct names per category", () => {
    const names = new Set(ALL_CATEGORIES.map((c) => findingTypeName(c)));
    expect(names.size).toBe(ALL_CATEGORIES.length);
  });

  it.each([
    ["D1", "Silent webhook failure"],
    ["D2", "Webhook delivery failure"],
    ["D3", "Subscription state mismatch"],
    ["D4", "Plan price drift"],
    ["D5", "Ghost-active customer"],
    ["D6", "Dunning drift"],
    ["D7", "Trial / period drift"],
  ] as const)("maps %s → %s", (code, expected) => {
    expect(findingTypeName(code)).toBe(expected);
  });
});
