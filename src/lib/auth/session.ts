// src/lib/auth/session.ts
//
// HMAC-signed cookie session for Phase 1 billing surface. No DB session
// table — pure stateless signed cookie. Compromise: logout = clear cookie
// (no remote revoke), rotation of SESSION_COOKIE_SECRET invalidates every
// active session at once.
//
// Cookie format: `<payloadB64url>.<sigB64url>` where:
//   payload = JSON({ uid: <userId>, exp: <unix-ms> }) base64url-encoded
//   sig     = HMAC-SHA256(payload, SESSION_COOKIE_SECRET) base64url-encoded
//
// Cookie attrs: HttpOnly; Secure (prod only); SameSite=Lax; Path=/; Max-Age=30d.
//
// The HMAC secret is read fresh from process.env on each call so tests can
// `vi.stubEnv("SESSION_COOKIE_SECRET", ...)` without re-importing.

import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { UserId } from "@/lib/types/brand";

const COOKIE_NAME = "dc_session";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;

interface SessionPayload {
  uid: string;
  exp: number;
}

function getSecretKey(): Buffer {
  const raw = process.env["SESSION_COOKIE_SECRET"] ?? "";
  return Buffer.from(raw, "base64");
}

function b64urlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlDecodeToBuffer(s: string): Buffer {
  // `Buffer.from(_, "base64")` is permissive — it never throws on garbage,
  // it just returns best-effort bytes. So no try/catch here; downstream
  // `JSON.parse` is the actual validity gate.
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const normalized = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(normalized, "base64");
}

function hmacOf(payloadB64: string): string {
  return b64urlEncode(
    createHmac("sha256", getSecretKey()).update(payloadB64).digest(),
  );
}

function isSessionPayload(v: unknown): v is SessionPayload {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const uid = o["uid"];
  const exp = o["exp"];
  return (
    typeof uid === "string" &&
    uid.length > 0 &&
    typeof exp === "number" &&
    Number.isFinite(exp)
  );
}

export function signSession(userId: UserId, now: number = Date.now()): string {
  const payload: SessionPayload = { uid: userId, exp: now + TTL_MS };
  const payloadB64 = b64urlEncode(Buffer.from(JSON.stringify(payload), "utf8"));
  const sig = hmacOf(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySession(
  value: string,
  now: number = Date.now(),
): { userId: UserId } | null {
  const dot = value.indexOf(".");
  if (dot <= 0 || dot === value.length - 1) return null;
  const payloadB64 = value.slice(0, dot);
  const sig = value.slice(dot + 1);

  const expectedSig = hmacOf(payloadB64);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  const payloadJson = b64urlDecodeToBuffer(payloadB64);

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson.toString("utf8"));
  } catch {
    return null;
  }
  if (!isSessionPayload(parsed)) return null;
  if (parsed.exp < now) return null;

  return { userId: UserId(parsed.uid) };
}

export interface SessionCookie {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    secure: boolean;
    sameSite: "lax";
    path: "/";
    maxAge: number;
  };
}

/** Build the signed session cookie (name/value/options) without writing it.
 *  Use in Route Handlers that return a NextResponse (`res.cookies.set(...)`);
 *  `setSessionCookie` is the next/headers variant for Server Actions. */
export function buildSessionCookie(userId: UserId): SessionCookie {
  return {
    name: COOKIE_NAME,
    value: signSession(userId),
    options: {
      httpOnly: true,
      secure: process.env["NODE_ENV"] === "production",
      sameSite: "lax",
      path: "/",
      maxAge: COOKIE_MAX_AGE_S,
    },
  };
}

export async function setSessionCookie(userId: UserId): Promise<void> {
  const c = buildSessionCookie(userId);
  const store = await cookies();
  store.set(c.name, c.value, c.options);
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env["NODE_ENV"] === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function readSessionCookie(): Promise<{ userId: UserId } | null> {
  const store = await cookies();
  const raw = store.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  return verifySession(raw);
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;
