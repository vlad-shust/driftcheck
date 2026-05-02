// src/lib/util/format-dollars.ts
//
// Single-source dollar formatter for cents → "$1,234". Used by the email
// and (eventually) the PDF / status-page surfaces. The locale is fixed to
// `en-US` so server-rendered output (PDF / email HTML) matches across
// runtimes regardless of process locale. We never show fractional dollars
// on user-facing surfaces — leakage is directional, not accounting-precise.

export function formatDollars(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}
