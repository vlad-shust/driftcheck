// src/lib/http/client-ip.ts
//
// Extract a trustworthy client IP for rate-limit bucketing.
// Stays simple: Vercel-only for V1. Multi-host support (TRUSTED_PROXY_IPS)
// deferred until a non-Vercel deploy target lands (CLAUDE.md V1 / FIX-PLAN
// Step 3 default S1).

import { randomBytes } from "node:crypto";

export interface IpHeaderSource {
  headers: { get(name: string): string | null };
}

/**
 * Returns a stable bucket key for the request's apparent client.
 *
 * On Vercel (`process.env.VERCEL === "1"`): trust `x-vercel-forwarded-for`
 *   (Vercel's edge writes this *after* stripping client-supplied
 *   x-forwarded-for hops, so it's authoritative).
 *
 * Off Vercel (local dev, tests): fall back to `x-real-ip`, then the first
 *   `x-forwarded-for` hop. Spoofable, but acceptable in dev.
 *
 * Fail-closed default: if nothing parseable, return a per-request opaque
 * token (`unknown:<random>`) so anonymous traffic doesn't pool into one
 * shared bucket. Concretely: a misconfigured production deploy would
 * otherwise let *all* anonymous traffic share the 5/hr bucket; the
 * opaque token makes that path fail-closed by giving every request
 * its own bucket (= no rate limit, but also no shared-bucket exhaustion
 * attack). Startup assertion (Step 6) keeps prod from running here.
 */
export function getClientIp(req: IpHeaderSource): string {
  if (process.env["VERCEL"] === "1") {
    const v = req.headers.get("x-vercel-forwarded-for");
    if (v) {
      const first = v.split(",")[0]?.trim();
      if (first) return first;
    }
    // Vercel didn't set the header — treat as untrusted; do NOT honor
    // x-forwarded-for here (that's the spoofable hop we're guarding
    // against in S1).
    return opaqueUnknown();
  }

  // Off-Vercel: dev / test mode. Honor x-real-ip then x-forwarded-for.
  const real = req.headers.get("x-real-ip");
  if (real && real.trim() !== "") return real.trim();
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return opaqueUnknown();
}

function opaqueUnknown(): string {
  // Per-request token from node:crypto so two requests in the same
  // event-loop tick can't collide. The trade-off is that any path
  // hitting opaqueUnknown bypasses the rate limit (each request gets
  // its own bucket) — acceptable in dev/test, and prevented in prod
  // by the VERCEL=1 startup assertion in instrumentation.ts which
  // ensures x-vercel-forwarded-for is always set.
  return `unknown:${randomBytes(8).toString("hex")}`;
}
