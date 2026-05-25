// src/lib/ai/pricing.ts
//
// Per-model token pricing for the AI gateway. Cents-as-integer math
// throughout so the daily ceiling counter stays exact (no float drift
// accumulating across 100k+ small calls).
//
// Hardcoded for V1.6 — one model, one route. If a second AI route ever
// lands, move this to a (model, kind) config table.

/** Anthropic Haiku 4.5 list price, in USD per 1M tokens. */
const HAIKU_INPUT_USD_PER_MTOK = 1;
const HAIKU_OUTPUT_USD_PER_MTOK = 5;

const CENTS_PER_USD = 100;
const TOKENS_PER_MTOK = 1_000_000;

/**
 * Compute the cents cost of one Haiku 4.5 call. Rounds UP — under-counting
 * spend is the failure mode the ceiling exists to prevent, so any
 * fractional cent is charged in full.
 *
 * Returns 0 when both token counts are 0/undefined (e.g., a gateway that
 * didn't report usage; better to record 0 than NaN).
 */
export function haiku45CallCents(
  inputTokens: number | undefined,
  outputTokens: number | undefined,
): number {
  const inT = Number.isFinite(inputTokens) ? Math.max(0, inputTokens ?? 0) : 0;
  const outT = Number.isFinite(outputTokens) ? Math.max(0, outputTokens ?? 0) : 0;
  if (inT === 0 && outT === 0) return 0;
  const inputCents =
    (inT * HAIKU_INPUT_USD_PER_MTOK * CENTS_PER_USD) / TOKENS_PER_MTOK;
  const outputCents =
    (outT * HAIKU_OUTPUT_USD_PER_MTOK * CENTS_PER_USD) / TOKENS_PER_MTOK;
  return Math.ceil(inputCents + outputCents);
}
