// src/lib/auth/otp.ts
//
// Pure OTP primitives — no DB, no cookies. The 6-digit code is a low-entropy
// secret (~20 bits), but the brute-force surface is the per-row attempt cap +
// short TTL + per-email/IP rate limit + single-use consumption, NOT the hash.
// So sha256 (not scrypt) is deliberate: there is no offline-attack surface
// (rows are short-lived and tiny), and a fast hash keeps verification cheap and
// constant-time-comparable. See otp-service.ts for the enforcement.

import { createHash, randomInt, timingSafeEqual } from "node:crypto";

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

/** Cryptographically-uniform 6-digit code, zero-padded. `randomInt` avoids the
 *  modulo bias of `randomBytes(n) % 10**6`. */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(OTP_LENGTH, "0");
}

export function hashOtpCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

/** Constant-time compare of a candidate code against a stored sha256 hex. */
export function verifyOtpCode(candidate: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtpCode(candidate), "utf8");
  const b = Buffer.from(storedHash, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
