// src/lib/ai/pricing.test.ts
//
// Pricing constants verified 2026-05-23 against
// https://platform.claude.com/docs/en/docs/about-claude/pricing :
//   Claude Haiku 4.5: $1 / MTok base input, $5 / MTok output.
// Vercel AI Gateway verified pass-through (zero markup) at
// https://vercel.com/docs/ai-gateway/pricing .
//
// If either of those changes, update pricing.ts AND the assertions below.

import { describe, expect, it } from "vitest";
import { haiku45CallCents } from "./pricing";

describe("haiku45CallCents", () => {
  it("returns 0 when both token counts are 0", () => {
    expect(haiku45CallCents(0, 0)).toBe(0);
  });

  it("returns 0 when both token counts are undefined", () => {
    // Gateway sometimes omits usage on errors — we'd rather record 0 than NaN.
    expect(haiku45CallCents(undefined, undefined)).toBe(0);
  });

  it("rounds up so under-counting never happens", () => {
    // 1 input token = $1 / 1M * 100 cents = 0.0001¢ → rounded up to 1¢.
    // 1 output token = $5 / 1M * 100 cents = 0.0005¢ → also rounded up to 1¢
    // when alone; together they still round to 1¢ because total < 1.
    expect(haiku45CallCents(1, 0)).toBe(1);
    expect(haiku45CallCents(0, 1)).toBe(1);
    expect(haiku45CallCents(1, 1)).toBe(1);
  });

  it("computes a realistic mapping call within budget", () => {
    // Typical: 500 input + 200 output tokens.
    // input = 500 * 1 / 1M * 100 = 0.05¢
    // output = 200 * 5 / 1M * 100 = 0.10¢
    // total = 0.15¢ → ceil = 1¢
    expect(haiku45CallCents(500, 200)).toBe(1);
  });

  it("scales linearly with token counts", () => {
    // 1M input + 1M output = $1 + $5 = 600¢
    expect(haiku45CallCents(1_000_000, 1_000_000)).toBe(600);
    // 100K input only = $0.10 = 10¢
    expect(haiku45CallCents(100_000, 0)).toBe(10);
    // 100K output only = $0.50 = 50¢
    expect(haiku45CallCents(0, 100_000)).toBe(50);
  });

  it("ignores NaN / Infinity in token counts", () => {
    expect(haiku45CallCents(Number.NaN, 100)).toBe(haiku45CallCents(0, 100));
    expect(haiku45CallCents(100, Number.POSITIVE_INFINITY)).toBe(
      haiku45CallCents(100, 0),
    );
  });

  it("treats negative token counts as 0", () => {
    expect(haiku45CallCents(-50, -50)).toBe(0);
  });

  it("locks the per-MTok constants — drift guard", () => {
    // If these break, someone changed pricing constants without checking
    // upstream. The Anthropic and Vercel docs are linked in the file header.
    // 1M input tokens at $1/MTok = $1.00 = 100¢
    expect(haiku45CallCents(1_000_000, 0)).toBe(100);
    // 1M output tokens at $5/MTok = $5.00 = 500¢
    expect(haiku45CallCents(0, 1_000_000)).toBe(500);
    // 1M input + 1M output = 600¢ exactly (no markup, no rounding).
    expect(haiku45CallCents(1_000_000, 1_000_000)).toBe(600);
  });

  it("matches the worked example from the column-mapping path", () => {
    // Realistic worst case for the SUGGEST_MAPPING_BUCKET: 60 headers,
    // 4 sample rows, plus the system prompt — empirically ~2000 input,
    // ~600 output tokens.
    //   input  = 2000 * $1  / 1M * 100¢ = 0.2¢
    //   output = 600  * $5  / 1M * 100¢ = 0.3¢
    //   total  = 0.5¢ → ceil = 1¢
    expect(haiku45CallCents(2000, 600)).toBe(1);
  });
});
