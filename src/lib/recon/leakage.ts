// src/lib/recon/leakage.ts
//
// Aggregate dollar impact across detectors without double-counting subs
// that fire on multiple checks (e.g. D6 past_due + D7 period drift on
// the same subscription). For each stripeObjectId, take the MAX impact
// across detectors and sum across distinct objects. Findings without
// a stripeObjectId (e.g. D2 endpoint-level) keep simple Σ semantics.

import type { Finding } from "./types";

const LEAKAGE_SEVERITIES: ReadonlySet<Finding["severity"]> = new Set([
  "critical",
  "high",
]);

export function computeTotalLeakageCents(findings: readonly Finding[]): number {
  const maxByStripeObject = new Map<string, number>();
  let withoutObjectId = 0;

  for (const f of findings) {
    if (!LEAKAGE_SEVERITIES.has(f.severity)) continue;
    if (f.stripeObjectId === null) {
      withoutObjectId += f.dollarImpactCents;
      continue;
    }
    const prev = maxByStripeObject.get(f.stripeObjectId) ?? 0;
    if (f.dollarImpactCents > prev) {
      maxByStripeObject.set(f.stripeObjectId, f.dollarImpactCents);
    }
  }

  let total = withoutObjectId;
  for (const v of maxByStripeObject.values()) total += v;
  return total;
}
