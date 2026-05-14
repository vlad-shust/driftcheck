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

/** Monitor product price in whole USD. PDF CTA + /upgrade copy. */
export const MONITOR_PRICE_USD = 29;

/** Trial length surfaced on /upgrade + email digest copy. */
export const MONITOR_TRIAL_DAYS = 14;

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
