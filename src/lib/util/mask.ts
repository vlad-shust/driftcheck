// src/lib/util/mask.ts
//
// Display-time masking for the public on-page audit report. The full,
// unmasked findings live only in the PDF; the results page (reachable by
// anyone with the unguessable run UUID) shows masked identifiers so a leaked
// link doesn't hand over raw customer IDs / emails.
//
// This is for HUMAN-READABLE display, distinct from `scrubString` in
// lib/log/safe.ts (which scrubs for log safety, not presentation).

// Stripe object IDs: a lowercase prefix + "_" + an opaque token, e.g.
// `cus_NfX9aB2cQ7`, `sub_1OpZ...`, `in_1Op...`, `evt_...`, `price_...`.
const STRIPE_ID_RE = /\b([a-z]{2,12})_[A-Za-z0-9]{6,}\b/g;
const EMAIL_RE = /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g;

const BULLET = "••••";

/**
 * Mask a single Stripe object id: keep the type prefix and the last 4 chars,
 * bullet the middle. `cus_NfX9aB2cQ7` → `cus_••••2cQ7`. Inputs without the
 * `prefix_token` shape are masked generically (first char + bullets + last 2).
 */
export function maskStripeId(id: string): string {
  const us = id.indexOf("_");
  if (us > 0 && us < id.length - 1) {
    const prefix = id.slice(0, us);
    const token = id.slice(us + 1);
    const tail = token.length >= 4 ? token.slice(-4) : token;
    return `${prefix}_${BULLET}${tail}`;
  }
  if (id.length <= 3) return id;
  return `${id[0]}${BULLET}${id.slice(-2)}`;
}

/**
 * Mask an email for display: keep the first char of the local part and the
 * full domain. `founder@acme.com` → `f•••@acme.com`.
 */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const head = local[0] ?? "";
  return `${head}•••${domain}`;
}

/**
 * Mask every Stripe id and email embedded in a free-form string. Used on
 * detector `explanation` text before it reaches the public results page.
 */
export function maskText(text: string): string {
  return text
    .replace(EMAIL_RE, (m) => maskEmail(m))
    .replace(STRIPE_ID_RE, (m) => maskStripeId(m));
}
