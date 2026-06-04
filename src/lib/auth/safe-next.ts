// src/lib/auth/safe-next.ts
//
// Open-redirect guard for the `?next=` param threaded through sign-in. Only
// same-origin ROOT-RELATIVE paths are allowed back; anything that could send
// the browser off-origin — protocol-relative `//host`, backslash `/\host`, a
// scheme (`https:` / `javascript:`), whitespace, control chars, or absurd
// length — falls back to /account. Pure + unit-tested.

import { CONTROL_CHARS_RE } from "@/lib/validation/patterns";

export const DEFAULT_NEXT = "/account";

export function sanitizeNext(
  raw: string | null | undefined,
  fallback: string = DEFAULT_NEXT,
): string {
  if (typeof raw !== "string") return fallback;
  const v = raw.trim();
  if (v === "" || v.length > 512) return fallback;
  // Exactly one leading slash. Browsers treat `//x` and `/\x` as
  // host-changing (protocol-relative), so reject both.
  if (!v.startsWith("/")) return fallback;
  if (v.startsWith("//") || v.startsWith("/\\")) return fallback;
  if (v.includes("\\")) return fallback; // backslash → some parsers read as `/`
  if (v.includes(":")) return fallback; // no scheme
  if (/\s/.test(v)) return fallback;
  if (CONTROL_CHARS_RE.test(v)) return fallback;
  // Don't let /signin (or auth routes) be a redirect target — it just bounces
  // back through the sign-in surface. Send those to the default instead.
  if (v === "/signin" || v.startsWith("/signin?") || v.startsWith("/signin/")) {
    return fallback;
  }
  return v;
}
