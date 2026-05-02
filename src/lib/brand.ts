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
