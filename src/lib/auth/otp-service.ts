// src/lib/auth/otp-service.ts
//
// Request + verify orchestration for passwordless email OTP. Dependency-
// injected (db / buckets / sender / clock) so the security behavior is unit-
// testable without a real DB or email. The HTTP/action layer wraps these and
// owns the cookie + redirect; this module never touches cookies.
//
// Defenses (see otp.ts for why sha256 is sufficient):
//   - per-email + per-IP rate limit on REQUEST (reuses the magic-link buckets)
//   - per-IP rate limit on VERIFY (DoS guard; the per-row attempt cap is the
//     real brute-force bound)
//   - requesting a new code INVALIDATES prior live codes (only the newest is
//     ever valid — standard resend behavior, keeps "latest row" verify correct)
//   - short TTL + single-use consume (guarded by `consumed_at IS NULL`); the
//     user is resolved BEFORE the consume so a resolve failure can't burn a
//     valid code
//   - per-row attempt cap on VERIFY
//   - enumeration-safe: request always returns generic ok; verify never says
//     "no such user".

import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { getDb, type Db } from "@/lib/db/client";
import { authOtp } from "@/lib/db/schema";
import { emailSchema } from "@/lib/validation/patterns";
import {
  MAGIC_LINK_EMAIL_BUCKET,
  MAGIC_LINK_IP_BUCKET,
  VERIFY_OTP_IP_BUCKET,
} from "@/lib/rate-limit/token-bucket";
import { loggerSafe } from "@/lib/log/safe";
import { describeError } from "@/lib/errors/describe";
import type { UserId } from "@/lib/types/brand";
import {
  generateOtpCode,
  hashOtpCode,
  verifyOtpCode,
  OTP_TTL_MS,
  OTP_MAX_ATTEMPTS,
} from "./otp";
import { resolveUserIdByEmail } from "./resolve-user";
import { sendOtpEmail } from "@/lib/email/send-otp";

interface RateLimiter {
  tryConsume(key: string, n?: number): boolean;
}

export interface RequestOtpDeps {
  db?: Db;
  emailBucket?: RateLimiter;
  ipBucket?: RateLimiter;
  send?: (args: { to: string; code: string }) => Promise<unknown>;
  generateCode?: () => string;
  now?: () => number;
}

export type RequestOtpResult = { kind: "ok" } | { kind: "rate_limited" };

export async function requestOtp(
  args: { email: string; ip: string },
  deps: RequestOtpDeps = {},
): Promise<RequestOtpResult> {
  // Generic success even on malformed input — never reveal validity.
  const parsed = emailSchema.safeParse(args.email);
  if (!parsed.success) return { kind: "ok" };
  const email = parsed.data;

  const ipBucket = deps.ipBucket ?? MAGIC_LINK_IP_BUCKET;
  const emailBucket = deps.emailBucket ?? MAGIC_LINK_EMAIL_BUCKET;
  // IP first (broad cap), then per-email (the cooldown — 3/hr).
  if (!ipBucket.tryConsume(args.ip) || !emailBucket.tryConsume(email)) {
    return { kind: "rate_limited" };
  }

  const code = (deps.generateCode ?? generateOtpCode)();
  const now = (deps.now ?? Date.now)();
  const db = deps.db ?? getDb();

  // Swallow DB/send failures into the generic ok — never leak infra state, and
  // keep the "always returns ok" contract so the UI degrades to the code step.
  try {
    // Invalidate any prior live code for this email so only the newest is
    // valid (standard OTP resend behavior; keeps verify's latest-row read
    // correct and stops an old code from lingering).
    await db
      .update(authOtp)
      .set({ consumedAt: new Date(now) })
      .where(and(eq(authOtp.email, email), isNull(authOtp.consumedAt)));
    await db.insert(authOtp).values({
      email,
      codeHash: hashOtpCode(code),
      expiresAt: new Date(now + OTP_TTL_MS),
    });
    await (deps.send ?? sendOtpEmail)({ to: email, code });
  } catch (err) {
    console.warn("[otp] request failed", loggerSafe({ error: describeError(err) }));
  }
  return { kind: "ok" };
}

export interface VerifyOtpDeps {
  db?: Db;
  ipBucket?: RateLimiter;
  now?: () => number;
}

export type VerifyOtpResult =
  | { kind: "ok"; userId: UserId }
  | { kind: "invalid" }
  | { kind: "expired" }
  | { kind: "locked" }
  | { kind: "rate_limited" };

export async function verifyOtp(
  args: { email: string; code: string; ip?: string },
  deps: VerifyOtpDeps = {},
): Promise<VerifyOtpResult> {
  const parsed = emailSchema.safeParse(args.email);
  if (!parsed.success) return { kind: "invalid" };
  const email = parsed.data;
  const code = args.code.trim();
  if (!/^\d{6}$/.test(code)) return { kind: "invalid" };

  // Per-IP DoS guard before any DB work (only when an IP is supplied).
  const ipBucket = deps.ipBucket ?? VERIFY_OTP_IP_BUCKET;
  if (args.ip && !ipBucket.tryConsume(args.ip)) return { kind: "rate_limited" };

  const db = deps.db ?? getDb();
  const now = (deps.now ?? Date.now)();

  const rows = await db
    .select()
    .from(authOtp)
    .where(and(eq(authOtp.email, email), isNull(authOtp.consumedAt)))
    .orderBy(desc(authOtp.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) return { kind: "invalid" };
  if (row.expiresAt.getTime() < now) return { kind: "expired" };
  if (row.attempts >= OTP_MAX_ATTEMPTS) return { kind: "locked" };

  // The increment IS the cap gate, applied atomically: only bump while the row
  // is still under the cap and unconsumed. Postgres serializes concurrent
  // verifies on the row, so at most OTP_MAX_ATTEMPTS guesses are ever evaluated
  // per code — the snapshot read above is only a fast path; this conditional
  // update is the real bound and closes the read-then-gate TOCTOU (N parallel
  // verifies could otherwise all pass a stale `attempts=0` gate). 0 rows back =
  // we lost the cap race (or the row was just consumed) → treat as locked, and
  // never evaluate the guess.
  const bumped = await db
    .update(authOtp)
    .set({ attempts: sql`${authOtp.attempts} + 1` })
    .where(
      and(
        eq(authOtp.id, row.id),
        isNull(authOtp.consumedAt),
        lt(authOtp.attempts, OTP_MAX_ATTEMPTS),
      ),
    )
    .returning({ id: authOtp.id });
  if (bumped.length === 0) return { kind: "locked" };

  if (!verifyOtpCode(code, row.codeHash)) {
    // The Nth wrong guess reports locked rather than a bare "invalid".
    return row.attempts + 1 >= OTP_MAX_ATTEMPTS
      ? { kind: "locked" }
      : { kind: "invalid" };
  }

  // Resolve the user BEFORE consuming, so a resolve failure (DB/pool) can't
  // permanently burn an otherwise-valid code. resolveUserIdByEmail is an
  // idempotent upsert, so resolving before the single-use gate is safe.
  const userId = await resolveUserIdByEmail(email, { db });

  // Single-use: only the first verify to flip consumed_at wins.
  const consumed = await db
    .update(authOtp)
    .set({ consumedAt: new Date(now) })
    .where(and(eq(authOtp.id, row.id), isNull(authOtp.consumedAt)))
    .returning({ id: authOtp.id });
  if (consumed.length === 0) return { kind: "invalid" };

  return { kind: "ok", userId };
}
