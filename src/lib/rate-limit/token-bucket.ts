// src/lib/rate-limit/token-bucket.ts
//
// In-memory token bucket for D1. Per-process — survives within one Node
// instance only. D5+: replace with Upstash Redis for cross-instance limits.
//
// Per §7.9:
//   - signup: 3 tokens / hour / email
//   - audit submission: 5 tokens / hour / IP
//   - magic-link issuance (D4): 3 tokens / hour / email + 50/hour/IP
//
// Usage:
//   const audit = createBucket({ capacity: 5, refillPerSec: 5 / 3600 });
//   if (!audit.tryConsume(ip)) return Response.json({...}, { status: 429 });

export interface TokenBucketSpec {
  /** Max tokens available at full. */
  capacity: number;
  /** Tokens added per second. */
  refillPerSec: number;
}

export interface TokenBucket {
  tryConsume(key: string, n?: number): boolean;
  /** Test-only: peek current token count for a key (refilled to now). */
  peek(key: string): number;
  /** Test-only: clear all keys. */
  reset(): void;
}

interface BucketState {
  tokens: number;
  updatedAt: number;
}

export function createBucket(
  spec: TokenBucketSpec,
  now: () => number = Date.now,
): TokenBucket {
  const states = new Map<string, BucketState>();

  function refill(state: BucketState, t: number): void {
    const dt = (t - state.updatedAt) / 1000;
    if (dt > 0) {
      state.tokens = Math.min(spec.capacity, state.tokens + dt * spec.refillPerSec);
      state.updatedAt = t;
    }
  }

  function get(key: string, t: number): BucketState {
    const existing = states.get(key);
    if (existing !== undefined) {
      refill(existing, t);
      return existing;
    }
    const fresh: BucketState = { tokens: spec.capacity, updatedAt: t };
    states.set(key, fresh);
    return fresh;
  }

  return {
    tryConsume(key: string, n: number = 1): boolean {
      const t = now();
      const state = get(key, t);
      if (state.tokens >= n) {
        state.tokens -= n;
        return true;
      }
      return false;
    },
    peek(key: string): number {
      const t = now();
      return get(key, t).tokens;
    },
    reset(): void {
      states.clear();
    },
  };
}

// Pre-configured buckets the app can import directly.
// Per §7.9: signup 3/hr/email, audit 5/hr/IP, magic-link 3/hr/email, 50/hr/IP.

export const SIGNUP_BUCKET = createBucket({
  capacity: 3,
  refillPerSec: 3 / 3600,
});

export const AUDIT_BUCKET = createBucket({
  capacity: 5,
  refillPerSec: 5 / 3600,
});

export const MAGIC_LINK_EMAIL_BUCKET = createBucket({
  capacity: 3,
  refillPerSec: 3 / 3600,
});

export const MAGIC_LINK_IP_BUCKET = createBucket({
  capacity: 50,
  refillPerSec: 50 / 3600,
});

// OTP verify path: per-IP DoS guard on the (unauthenticated) verify Server
// Action. Generous (30/hr/IP) so a legit user's retries are never blocked —
// the real brute-force bound is the per-row 5-attempt cap + 3-codes/hr issuance.
export const VERIFY_OTP_IP_BUCKET = createBucket({
  capacity: 30,
  refillPerSec: 30 / 3600,
});

// AI column-mapping suggestion (V1.6): 10 / 5min / IP. Each consumed token is
// one paid AI Gateway call — the exact-match short-circuit never consumes one.
export const SUGGEST_MAPPING_BUCKET = createBucket({
  capacity: 10,
  refillPerSec: 10 / 300,
});
