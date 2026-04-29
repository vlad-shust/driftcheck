// src/lib/log/safe.ts
//
// Redact sensitive fields/values before logging. Spec: §7.9.

const SENSITIVE_FIELD_RE = /key|token|secret|email|password/i;
const STRIPE_KEY_VALUE_RE = /^(sk|rk|pk)_(live|test)_/;

export const REDACTED_FIELD = "[REDACTED:FIELD]" as const;
export const REDACTED_STRIPE_KEY = "[REDACTED:STRIPE_KEY]" as const;
export const CIRCULAR_PLACEHOLDER = "[CIRCULAR]" as const;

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
