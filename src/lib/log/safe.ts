// src/lib/log/safe.ts
//
// Redact sensitive fields/values before logging. Spec: §7.9.

const SENSITIVE_FIELD_RE = /key|token|secret|email|password/i;
const STRIPE_KEY_VALUE_RE = /^(sk|rk|pk)_(live|test)_/;
// Inline scrubbers — applied to free-form strings (e.g. error messages
// that may have customer IDs or emails embedded). loggerSafe by itself
// only redacts known field NAMES; scrubString catches values inside
// arbitrary text.
const STRIPE_ID_INLINE_RE = /\b(cus|sub|in|evt|si|price|prod|pi|ch|re|acct|we)_[A-Za-z0-9]+/g;
const STRIPE_KEY_INLINE_RE = /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g;
const EMAIL_INLINE_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export const REDACTED_FIELD = "[REDACTED:FIELD]" as const;
export const REDACTED_STRIPE_KEY = "[REDACTED:STRIPE_KEY]" as const;
export const REDACTED_STRIPE_ID = "[REDACTED:STRIPE_ID]" as const;
export const REDACTED_EMAIL = "[REDACTED:EMAIL]" as const;
export const CIRCULAR_PLACEHOLDER = "[CIRCULAR]" as const;

/**
 * Scrub PII from a free-form string. Catches Stripe IDs, restricted/secret
 * keys, and email addresses. Used on error-message strings that flow into
 * persistence (audit_runs.partial_errors) and structured logging where
 * loggerSafe's field-name redaction isn't enough.
 */
export function scrubString(s: string): string {
  return s
    .replace(STRIPE_KEY_INLINE_RE, REDACTED_STRIPE_KEY)
    .replace(STRIPE_ID_INLINE_RE, REDACTED_STRIPE_ID)
    .replace(EMAIL_INLINE_RE, REDACTED_EMAIL);
}

type Redacted = string;

export function loggerSafe(value: unknown): unknown {
  return redact(value, new WeakSet());
}

function redact(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return STRIPE_KEY_VALUE_RE.test(value) ? REDACTED_STRIPE_KEY : value;
  }

  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint" ||
    typeof value === "symbol" ||
    typeof value === "function"
  ) {
    return value;
  }

  if (typeof value !== "object") return value;

  if (seen.has(value)) return CIRCULAR_PLACEHOLDER;
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen));
  }

  // Plain objects + class instances. We don't preserve prototypes — the
  // output is a logging projection, not a clone for re-use.
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE_FIELD_RE.test(key)) {
      out[key] = redactSensitiveField(child);
      continue;
    }
    out[key] = redact(child, seen);
  }
  return out;
}

// When a key is sensitive, we redact the value but preserve a hint about
// shape (e.g. arrays of secrets stay as arrays of redaction placeholders)
// so log readers can tell "missing" from "had-but-redacted".
function redactSensitiveField(child: unknown): Redacted | Redacted[] {
  if (Array.isArray(child)) return child.map(() => REDACTED_FIELD);
  return REDACTED_FIELD;
}
