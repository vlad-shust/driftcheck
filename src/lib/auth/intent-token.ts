// HMAC-signed intent token used to bind the two phases of the audit intake
// (presign → encrypted upload → finalize). Format mirrors session.ts:
// `<payloadB64url>.<sigB64url>` with HMAC-SHA256 over SESSION_COOKIE_SECRET.
//
// The token rides in the JSON body — not a cookie — so we don't touch
// next/headers here. Default TTL: 5 minutes — enough for a 10MB encrypt +
// upload + finalize round trip on a slow connection, short enough to shrink
// the bearer-credential capture window.

import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 5 * 60 * 1000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+=*$/;

export interface IntentPayload {
  /** Null only for legacy tokens minted before email became required at
   *  intake; new intakes always carry an email. Kept nullable for back-compat. */
  email: string | null;
  stripeAccountId: string;
  encryptedKey: string;
  auditId: string;
  csvBlobRef: string | null;
  source: string | null;
  /** Stripe key mode (rk_live_ → true, rk_test_ → false). Persisted onto the
   *  audit so the one-free-live-audit gate can tell real runs from sandbox
   *  evaluation. Optional for backward-compat with tokens minted pre-V1.7. */
  livemode?: boolean;
  /** Intake funnel. `"monitor_trial"` is minted only after presign verified a
   *  signed-in session — finalize trusts it to DEFER the first scan behind the
   *  card-required monitor subscription (free) instead of the $20 paid-audit
   *  gate. Absent → the ordinary one-time audit path. */
  flow?: "monitor_trial";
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
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const normalized = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(normalized, "base64");
}

function hmacOf(payloadB64: string): string {
  return b64urlEncode(
    createHmac("sha256", getSecretKey()).update(payloadB64).digest(),
  );
}

function isIntentPayload(v: unknown): v is IntentPayload {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const email = o["email"];
  if (email !== null && (typeof email !== "string" || email.length === 0)) return false;
  if (typeof o["stripeAccountId"] !== "string" || o["stripeAccountId"].length === 0) return false;
  if (typeof o["encryptedKey"] !== "string" || !BASE64_RE.test(o["encryptedKey"])) return false;
  if (typeof o["auditId"] !== "string" || !UUID_RE.test(o["auditId"])) return false;
  const csvBlobRef = o["csvBlobRef"];
  if (csvBlobRef !== null && typeof csvBlobRef !== "string") return false;
  const source = o["source"];
  if (source !== null && typeof source !== "string") return false;
  const livemode = o["livemode"];
  if (livemode !== undefined && typeof livemode !== "boolean") return false;
  const flow = o["flow"];
  if (flow !== undefined && flow !== "monitor_trial") return false;
  if (typeof o["exp"] !== "number" || !Number.isFinite(o["exp"])) return false;
  return true;
}

export function signIntent(
  payload: Omit<IntentPayload, "exp"> & { exp?: number },
  now: number = Date.now(),
): string {
  const full: IntentPayload = {
    email: payload.email,
    stripeAccountId: payload.stripeAccountId,
    encryptedKey: payload.encryptedKey,
    auditId: payload.auditId,
    csvBlobRef: payload.csvBlobRef,
    source: payload.source,
    ...(payload.livemode !== undefined ? { livemode: payload.livemode } : {}),
    ...(payload.flow !== undefined ? { flow: payload.flow } : {}),
    exp: payload.exp ?? now + TTL_MS,
  };
  const payloadB64 = b64urlEncode(Buffer.from(JSON.stringify(full), "utf8"));
  const sig = hmacOf(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifyIntent(
  value: string,
  now: number = Date.now(),
): IntentPayload | null {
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
  if (!isIntentPayload(parsed)) return null;
  if (parsed.exp < now) return null;

  return parsed;
}

export const INTENT_TOKEN_TTL_MS = TTL_MS;
