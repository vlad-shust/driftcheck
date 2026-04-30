// src/lib/recon/heuristics.ts
//
// Spec-defined churn-probability heuristics shared across detectors.
// Centralised so the PDF cover and any future dashboard read the same
// numbers. Revisit when there's enough cohort data to fit per-tenant.

export const CHURN_PROBS = {
  /** D6: probability a past_due / unpaid sub churns by attempt 3. */
  pastDue: 0.65,
  /** D7: probability period-end drift converts to refund / dispute. */
  periodDrift: 0.2,
} as const;
