import { describe, it, expect } from "vitest";
import { truncateSummary, SUMMARY_MAX_CHARS } from "./summary";

describe("truncateSummary", () => {
  it("returns the string unchanged when under the limit", () => {
    const s = "Short summary. Nothing to trim.";
    expect(truncateSummary(s, SUMMARY_MAX_CHARS)).toBe(s);
  });

  it("returns unchanged when exactly at the limit", () => {
    const s = "a".repeat(SUMMARY_MAX_CHARS);
    expect(truncateSummary(s)).toBe(s);
  });

  it("cuts at the last full sentence within the limit (no ellipsis)", () => {
    const s =
      "Endpoint has 18 high-severity events that did not drain. " +
      "Each one represents revenue that may be silently lost forever and ever.";
    const out = truncateSummary(s, 60);
    expect(out).toBe("Endpoint has 18 high-severity events that did not drain.");
    expect(out.endsWith("…")).toBe(false);
  });

  it("respects ! and ? as sentence terminators", () => {
    const s = "Is this real? " + "x".repeat(50);
    expect(truncateSummary(s, 30)).toBe("Is this real?");
  });

  it("falls back to a word boundary + ellipsis when no sentence ends in window", () => {
    const s =
      "this is one very long run-on clause with no terminator at all anywhere here";
    const out = truncateSummary(s, 30);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(31);
    // never cuts mid-word
    expect(out.slice(0, -1).endsWith(" ")).toBe(false);
    expect(s.startsWith(out.slice(0, -1))).toBe(true);
  });

  it("trims trailing whitespace before the terminator slice", () => {
    const s = "Done.   " + "y".repeat(400);
    expect(truncateSummary(s, 350)).toBe("Done.");
  });
});
