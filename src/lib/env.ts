// src/lib/env.ts
//
// Centralized typed env access for Phase 1 billing surface. Existing readers
// (DB client, sealed-box, Inngest) keep using `process.env["KEY"]` directly
// — Spec 1 deliberately does NOT refactor those.
//
// Each key is a lazy getter that reads `process.env` *on access*. This way:
//   - importing this module has no side effects (Next.js build is safe)
//   - tests can `vi.stubEnv("KEY", ...)` between calls and see fresh values
//   - production access throws on missing/invalid; dev/test warns then returns ""
//
// Validation runs on every read but the work is tiny (regex test); never
// hot-path enough to matter.

const PROD = (): boolean => process.env["NODE_ENV"] === "production";

// Track which keys we've already warned about in non-prod so a hot path
// (e.g., every /upgrade hit reading STRIPE_PRICE_ID_MONTHLY) doesn't spam
// the console. Reset only when the underlying value transitions back to
// valid — a developer fixing a `.env.local` typo should see no further
// warnings after the next access.
const warned = new Set<string>();

function readKey(
  key: string,
  validate: (v: string) => boolean,
  hint: string,
): string {
  const raw = process.env[key];
  if (!raw || !validate(raw)) {
    const msg = `[env] ${key} missing or invalid (${hint})`;
    if (PROD()) throw new Error(msg);
    if (!warned.has(key)) {
      warned.add(key);
      // eslint-disable-next-line no-console
      console.warn(`${msg} — using empty string in non-prod`);
    }
    return "";
  }
  warned.delete(key);
  return raw;
}

const STRIPE_SK_RE = /^sk_(test|live)_/;
const STRIPE_WH_RE = /^whsec_/;
const STRIPE_PRICE_RE = /^price_/;

function isValidBase64Secret(s: string, minBytes: number): boolean {
  try {
    return Buffer.from(s, "base64").length >= minBytes;
  } catch {
    return false;
  }
}

export const env = {
  get STRIPE_SECRET_KEY(): string {
    return readKey(
      "STRIPE_SECRET_KEY",
      (v) => STRIPE_SK_RE.test(v),
      "must start with sk_test_ or sk_live_",
    );
  },
  get STRIPE_WEBHOOK_SECRET(): string {
    return readKey(
      "STRIPE_WEBHOOK_SECRET",
      (v) => STRIPE_WH_RE.test(v),
      "must start with whsec_",
    );
  },
  get STRIPE_PRICE_ID_MONTHLY(): string {
    return readKey(
      "STRIPE_PRICE_ID_MONTHLY",
      (v) => STRIPE_PRICE_RE.test(v),
      "must start with price_",
    );
  },
  get STRIPE_PRICE_ID_RERUN(): string {
    return readKey(
      "STRIPE_PRICE_ID_RERUN",
      (v) => STRIPE_PRICE_RE.test(v),
      "must start with price_ (one-time $12.99 audit price — key-only entry + re-run)",
    );
  },
  get STRIPE_PRICE_ID_CSV_AUDIT(): string {
    return readKey(
      "STRIPE_PRICE_ID_CSV_AUDIT",
      (v) => STRIPE_PRICE_RE.test(v),
      "must start with price_ (one-time $20 audit price — Stripe key + CSV)",
    );
  },
  get SESSION_COOKIE_SECRET(): string {
    return readKey(
      "SESSION_COOKIE_SECRET",
      (v) => isValidBase64Secret(v, 32),
      "must be base64 of >= 32 random bytes (run: npm run gen-session-secret)",
    );
  },
  get GOOGLE_CLIENT_ID(): string {
    return readKey(
      "GOOGLE_CLIENT_ID",
      (v) => v.endsWith(".apps.googleusercontent.com"),
      "Google OAuth client id (ends with .apps.googleusercontent.com)",
    );
  },
  get GOOGLE_CLIENT_SECRET(): string {
    return readKey(
      "GOOGLE_CLIENT_SECRET",
      (v) => v.length >= 10,
      "Google OAuth client secret",
    );
  },
};

export type Env = typeof env;
