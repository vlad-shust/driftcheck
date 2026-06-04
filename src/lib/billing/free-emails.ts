// Internal "always free" allowlist. Owner emails listed here skip the
// one-free-live-audit gate (presign) and the $12.99 re-run charge — the audit
// runs free and the PDF is mailed to that address.
//
// SECURITY
//  - Server-only: read exclusively from server code (the presign route + the
//    re-run server action). The list comes from a NON-public env var
//    (FREE_AUDIT_EMAILS — no NEXT_PUBLIC_ prefix), so it never reaches the
//    browser bundle and can't be scraped. Keep the real addresses out of git
//    by setting it in .env.local / Vercel env, not in source.
//  - The check runs against a TRUSTED email — the DB owner email or the
//    server-validated intake email — never a client-asserted identity.
//  - Safe even if an address is spoofed at intake: every audit / re-run PDF is
//    delivered to that owner email, so a spoofer only ever mails output to the
//    real inbox and gains nothing. Rate limits are NOT bypassed.

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

const ALWAYS_FREE: ReadonlySet<string> = new Set(
  (process.env["FREE_AUDIT_EMAILS"] ?? "")
    .split(",")
    .map(normalize)
    .filter((e) => e.length > 0),
);

/**
 * True when `email` is on the internal always-free allowlist. Pass only a
 * trusted, server-side email (the DB owner / server-validated intake address) —
 * never a value the client can freely assert.
 */
export function isAlwaysFreeEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return ALWAYS_FREE.has(normalize(email));
}
