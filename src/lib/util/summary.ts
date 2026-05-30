// src/lib/util/summary.ts — display-side summary trimming for the on-page
// results view. Findings summaries must never crop mid-sentence; the full
// unmasked detail lives in the PDF.

export const SUMMARY_MAX_CHARS = 320;

// Trim to a finished sentence so summaries never crop mid-thought. Prefer the
// last sentence terminator (. ! ?) within `max`; if none exists, fall back to
// a word boundary + ellipsis. The ellipsis only appears when we couldn't land
// on a real sentence boundary.
export function truncateSummary(
  s: string,
  max: number = SUMMARY_MAX_CHARS,
): string {
  if (s.length <= max) return s;
  const window = s.slice(0, max);
  const lastSentence = window.search(/[.!?](?=[^.!?]*$)/);
  if (lastSentence !== -1) return window.slice(0, lastSentence + 1).trimEnd();
  return window.replace(/\s+\S*$/, "") + "…";
}
