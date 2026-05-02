// src/lib/brand.ts
//
// Single source of truth for brand-identity strings used in user-visible
// surfaces (PDF wordmark, email From/To/Subject, status page, expired-link
// page). Routed through this file so the in-flight rename is a one-line
// PR per constant.
//
// Iteration 13 ships with placeholder values so the rest of the pipeline
// can land independently of the brand decision. Email send is gated on
// RESEND_API_KEY in env (set only in prod once DNS lands). Tests rely on
// these constants being parseable but do not assert on the placeholder
// text.

const PLACEHOLDER_DOMAIN = "stripe-truth.example";

/** User-visible product name. Shown in PDF wordmark + email From display. */
export const BRAND_NAME = "{{BRAND_TBD}}";

/** Bare domain (no scheme). Used to construct emails + URLs. */
export const BRAND_DOMAIN = process.env["BRAND_DOMAIN"] ?? PLACEHOLDER_DOMAIN;

/** Canonical https URL. Used in email CTAs + expired-link page. */
export const BRAND_URL = `https://${BRAND_DOMAIN}`;

/** Reply-to address for audit emails. */
export const SUPPORT_EMAIL = `support@${BRAND_DOMAIN}`;

/** From-address for audit emails. */
export const AUDITS_FROM_EMAIL = `audits@${BRAND_DOMAIN}`;

/** Composed From header for Resend (display name + address). */
export const AUDITS_FROM_HEADER = `${BRAND_NAME} <${AUDITS_FROM_EMAIL}>`;
