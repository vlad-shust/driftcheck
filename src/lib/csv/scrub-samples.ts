// src/lib/csv/scrub-samples.ts
//
// PII minimisation for the AI column-mapping probe. Sample cell values leave
// the browser to reach the AI Gateway; the model only needs each column's
// *shape* to guess a mapping, never the real data. So before any sample is
// sent we mask emails, Stripe object ids, and — defensively — anything
// secret-key-shaped, then hard-cap free-text length.

/** sk_live_ / sk_test_ / rk_live_ / rk_test_ / whsec_ — credentials. Never
 *  expected in a customers/subscriptions export, but masked aggressively if
 *  they ever appear: the whole cell collapses to a marker. */
const SECRET_RE =
  /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{4,}|whsec_[A-Za-z0-9]{4,}/i;

/** Email matched ANYWHERE in the cell (not whole-cell) so PII embedded in
 *  free text — "contact: jane@acme.io (primary)" — is masked too. The TLD is
 *  kept per match as a weak type hint. */
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[A-Za-z]{2,24}/g;

/** Whole-cell Stripe object id. The prefix is the signal the model wants
 *  (`cus_` ⇒ likely external_customer_id); the body carries no value. */
const STRIPE_OBJECT_RE =
  /^(cus|sub|in|inv|pi|price|prod|ch|re|cs|si|seti|txn|po|il|ii|evt|card|ba|src)_[A-Za-z0-9]+$/;

const MAX_CELL_LEN = 40;

export function scrubCell(raw: string): string {
  let value = raw.trim();
  if (value === "") return "";

  if (SECRET_RE.test(value)) return "[redacted]";

  value = value.replace(EMAIL_RE, (match) => {
    const dot = match.lastIndexOf(".");
    return `***@***${dot >= 0 ? match.slice(dot).toLowerCase() : ""}`;
  });

  const stripeObject = STRIPE_OBJECT_RE.exec(value);
  if (stripeObject) return `${stripeObject[1] ?? ""}_***`;

  if (value.length > MAX_CELL_LEN) return `${value.slice(0, MAX_CELL_LEN)}…`;

  return value;
}

/** Scrub every cell of a sample grid. Shape is preserved. */
export function scrubSamples(samples: readonly string[][]): string[][] {
  return samples.map((row) => row.map(scrubCell));
}
