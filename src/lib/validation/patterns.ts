// src/lib/validation/patterns.ts
//
// Shared input-validation primitives. Regexes are intentionally minimal
// (RFC-compliant email/UUID matchers are footguns); paired with explicit
// length caps + control-char rejection to defend against DOS-via-input
// and header injection regardless of where the data lands downstream.

import { z } from "zod";

export const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const RESTRICTED_KEY_RE = /^rk_(live|test)_/;

/** RFC 5321 caps email at 254 octets. Anything longer is malformed AND a
 *  catastrophic-backtracking risk in naive regexes. */
export const EMAIL_MAX_LEN = 254;

/** Stripe restricted keys are ~107 chars in practice but allow some slack
 *  for future-format growth. */
export const STRIPE_KEY_MAX_LEN = 256;

/** "How did you find us?" / source attribution. Free text but capped so
 *  nobody crashes our request body. */
export const SOURCE_MAX_LEN = 200;

/** Control chars (incl. CR/LF) — reject everywhere to keep downstream
 *  consumers (logs, email headers, csv writers) safe by default. */
export const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

/** Zod schema for any user-supplied email field. Trims + lowercases +
 *  enforces length + shape + control-char rejection in one place. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LEN, "email too long")
  .refine((v) => !CONTROL_CHARS_RE.test(v), "invalid email")
  .refine((v) => SIMPLE_EMAIL_RE.test(v), "invalid email");

/** Stripe restricted key — narrow regex + length cap. Live mode (rk_live_)
 *  is rejected upstream of this; this just bounds the shape. */
export const restrictedKeySchema = z
  .string()
  .trim()
  .max(STRIPE_KEY_MAX_LEN, "key too long")
  .refine((v) => !CONTROL_CHARS_RE.test(v), "invalid key")
  .refine((v) => RESTRICTED_KEY_RE.test(v), "key must start with rk_test_ or rk_live_");

/** Free-text source attribution. Trim + length cap + strip control chars
 *  (we keep the value as-is otherwise so analytics gets the raw answer). */
export const sourceSchema = z
  .string()
  .trim()
  .max(SOURCE_MAX_LEN, "source too long")
  .refine((v) => !CONTROL_CHARS_RE.test(v), "invalid source")
  .optional();
