// src/lib/brand.ts
//
// Single source of truth for brand-identity strings used in user-visible
// surfaces (PDF wordmark, email From/To/Subject, status page, expired-link
// page, intake landing, privacy + terms). Routed through this file so any
// future rename is a one-line PR per constant.
//
// Brand decision landed 2026-05-02: Driftcheck (driftcheck.io). The DOMAIN
// is env-overridable so staging / preview deployments can use a different
// host without forking constants.

/** User-visible product name. Shown in PDF wordmark + email From display. */
export const BRAND_NAME = "Driftcheck";

/** Bare domain (no scheme). Used to construct emails + URLs. */
export const BRAND_DOMAIN = process.env["BRAND_DOMAIN"] ?? "driftcheck.io";

/** Canonical https URL. Used in email CTAs + expired-link page. */
export const BRAND_URL = `https://${BRAND_DOMAIN}`;

/** Reply-to address for audit emails + general support. */
export const SUPPORT_EMAIL = `support@${BRAND_DOMAIN}`;

/** From-address for audit emails. */
export const AUDITS_FROM_EMAIL = `audits@${BRAND_DOMAIN}`;

/** Composed From header for Resend (display name + address). */
export const AUDITS_FROM_HEADER = `${BRAND_NAME} <${AUDITS_FROM_EMAIL}>`;

/**
 * Legacy flat monitor price. Kept for grandfathered customers who signed up
 * before the V1.6 tier launch. New signups land on Starter ($39). Used by
 * the existing `/upgrade` checkout until the tier-aware checkout ships.
 */
export const MONITOR_PRICE_USD = 29;

/** Monitor Starter — default new-signup tier. Solo SaaS <$10k MRR. */
export const MONITOR_STARTER_PRICE_USD = 39;

/** Monitor Pro — hourly delta scans, Slack alerts, multi-workspace. */
export const MONITOR_PRO_PRICE_USD = 99;

/** Re-audit — pay-as-you-go re-run of the standard audit, no subscription. */
export const RE_AUDIT_PRICE_USD = 19;

/**
 * One-time paid audit — Stripe key only (5 key-derived detectors). Also the
 * price of an on-demand re-run. Decimal, so render with `.toFixed(2)`.
 */
export const AUDIT_PRICE_USD = 12.99;

/**
 * One-time paid audit — Stripe key + an uploaded CSV of your own data, which
 * unlocks all 10 detectors (ghost customers, plan/price drift, dunning gaps).
 */
export const AUDIT_CSV_PRICE_USD = 20;

/** Deep Audit — one-time, full 12-month lookback + ranked findings PDF. */
export const DEEP_AUDIT_PRICE_USD = 149;

/** Monitor — flat monthly price for continuous reconciliation. */
export const MONITOR_MONTHLY_PRICE_USD = 100;

/** Trial length surfaced on /upgrade + email digest copy. */
export const MONITOR_TRIAL_DAYS = 14;

/** Monitor-trial onboarding copy (landing card 03 → sign-in → trial modal).
 *  The first scan is free; a card is required to start, but nothing is charged
 *  until the trial ends. Kept here so all user-visible strings stay centralized. */
export const MONITOR_TRIAL_HEADLINE = `Start your ${MONITOR_TRIAL_DAYS}-day free trial`;
export const MONITOR_TRIAL_SUBHEAD = `Your first audit is free. Add a card to begin — nothing is charged for ${MONITOR_TRIAL_DAYS} days, and you can cancel anytime. After the first scan, the monitor re-checks your Stripe every night.`;
export const MONITOR_TRIAL_CTA = "Continue to add card";
export const MONITOR_TRIAL_CANCELED =
  "No card added — your trial hasn't started and nothing was charged.";

/**
 * Conservative share of REVENUE the landing leak estimator models as quietly
 * lost to failed payments + billing drift. Deliberately a modeling assumption,
 * NOT a measured webhook-failure rate — there is no published webhook
 * silent-failure statistic (we checked; the one real measured figure is ~0.3%,
 * Dodo Payments). 5% sits at the LOW end of independently-sourced billing-leak
 * ranges, so it under-claims rather than over-claims:
 *   · Stripe — 25% of lapsed subscriptions are purely payment failures
 *   · Baremetrics — avg subscription business loses ~9% of MRR to failed payments
 *   · MGI Research / EY — revenue leakage ≈ 3–5% of revenue
 * Math: `subscribers × avgPlanUsd × 12 × BILLING_LEAK_RATE` = 5% of ARR
 * (e.g. 1,000 subs × $12 × 12 × 5% = $7,200/yr).
 */
export const BILLING_LEAK_RATE = 0.05;

/** Default inputs for the landing leak estimator (the canonical example). */
export const LEAK_ESTIMATOR_DEFAULTS = {
  subscribers: 1000,
  avgPlanUsd: 12,
} as const;

/**
 * Optional walkthrough video for creating a read-only Stripe restricted key,
 * shown inside the intake form's "How to create a read-only key" details.
 * Hosted on Vercel Blob; set the public URL via env so the asset can be
 * swapped without a redeploy. Unset (dev/preview without the recording) →
 * the player is omitted and the written steps stand alone.
 */
export const KEY_WALKTHROUGH_VIDEO_URL =
  process.env["NEXT_PUBLIC_KEY_WALKTHROUGH_VIDEO_URL"] ?? null;

/** Optional poster frame shown before the walkthrough video plays. */
export const KEY_WALKTHROUGH_POSTER_URL =
  process.env["NEXT_PUBLIC_KEY_WALKTHROUGH_POSTER_URL"] ?? null;

/** Caption under the walkthrough video. */
export const KEY_WALKTHROUGH_CAPTION =
  "Watch: creating a read-only restricted key in Stripe.";

/**
 * Optional walkthrough videos for the remaining "How it works" steps. Same
 * env-swappable Vercel Blob pattern as KEY_WALKTHROUGH_* (= step 01). Named by
 * step meaning, not number, so reordering a step doesn't strand an env var.
 * Unset → the step renders text-only (no empty player).
 */
export const STEP_FIND_VIDEO_URL =
  process.env["NEXT_PUBLIC_STEP_FIND_VIDEO_URL"] ?? null;
export const STEP_FIND_POSTER_URL =
  process.env["NEXT_PUBLIC_STEP_FIND_POSTER_URL"] ?? null;
export const STEP_FIND_CAPTION =
  "Watch: how Driftcheck scans 90 days of activity and your subscriptions.";

export const STEP_REPORT_VIDEO_URL =
  process.env["NEXT_PUBLIC_STEP_REPORT_VIDEO_URL"] ?? null;
export const STEP_REPORT_POSTER_URL =
  process.env["NEXT_PUBLIC_STEP_REPORT_POSTER_URL"] ?? null;
export const STEP_REPORT_CAPTION =
  "Watch: reading your leak report.";

/** Canonical upgrade URL (deep-linked from PDF CTA + audit-ready email). */
export const UPGRADE_URL = `${BRAND_URL}/upgrade`;

/** Account/billing landing after a successful Stripe Checkout. Built by Spec 6. */
export const ACCOUNT_URL = `${BRAND_URL}/account`;

/**
 * Build an /upgrade URL deep-linked from a free-audit deliverable.
 *
 * Passing `email` and `auditRunId` lets /upgrade prefill the email field
 * (Spec 2) and lets the Stripe webhook bind the resulting subscription
 * back to the originating audit's workspace via `client_reference_id`
 * (Spec 3). Omit either arg for non-audit-attributed CTAs (e.g., a
 * marketing-page link).
 */
export function buildUpgradeUrl(args: {
  email?: string | null;
  auditRunId?: string | null;
}): string {
  const params = new URLSearchParams();
  if (args.email) params.set("email", args.email);
  if (args.auditRunId) params.set("audit_run", args.auditRunId);
  const qs = params.toString();
  return qs ? `${UPGRADE_URL}?${qs}` : UPGRADE_URL;
}

/**
 * Build an /account URL, optionally carrying an `email` hint. /account is the
 * dashboard CTA in transactional emails; a click with no session (e.g. a new
 * device) is forwarded by /account to /signin, where this hint prefills the
 * OTP email field. The email is the recipient's own address — non-sensitive.
 */
export function buildAccountUrl(args: { email?: string | null }): string {
  if (!args.email) return ACCOUNT_URL;
  const params = new URLSearchParams({ email: args.email });
  return `${ACCOUNT_URL}?${params.toString()}`;
}
