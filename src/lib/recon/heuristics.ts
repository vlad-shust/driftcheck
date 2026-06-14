// src/lib/recon/heuristics.ts
//
// Spec-defined leakage-probability heuristics shared across detectors.
// Centralised so the PDF cover and any future dashboard read the same
// numbers. Revisit when there's enough cohort data to fit per-tenant.

export const LEAKAGE_PROBS = {
  /** D6: probability a past_due / unpaid sub churns by attempt 3. */
  pastDue: 0.65,
  /** D7: probability period-end drift converts to refund / dispute. */
  periodDrift: 0.2,
  /** D4: probability plan/price drift converts to refund / chargeback. */
  planDrift: 0.1,
  /** D1: probability a silent-webhook mismatch converts to refund / churn. */
  silentWebhook: 0.3,
  /** D9: probability an expiring card causes involuntary churn if not updated. */
  expiringCard: 0.5,
  /** D10: probability an `unpaid` sub (retries exhausted) is unrecoverable
   *  revenue. Higher than `pastDue` — past_due reuses pastDue (still retrying). */
  unpaidSub: 0.9,
} as const;

/** D4 plan_code → price_id auto-derivation thresholds (§7.4). */
export const PLAN_MAP_DERIVATION = {
  /** Min matched subscriptions per plan_code before we'll emit a mapping
   *  (one vote per subscription — see derivePlanMap). */
  minSample: 3,
  /** Min modal share (most common price / total) before we trust the mapping. */
  minModalShare: 0.7,
} as const;
