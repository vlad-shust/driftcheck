// src/lib/billing/rerun-id.ts
//
// Deterministically derive the new audit_run UUID for a paid re-run from the
// Stripe Checkout session id. Determinism is the idempotency mechanism: the
// sync success route, the webhook backstop, a browser refresh, and a Stripe
// redelivery all derive the SAME id from the same session, so the
// `INSERT … ON CONFLICT (id) DO NOTHING` in fulfillment collapses to one row.
//
// Output is shaped as a v5-style UUID (name-based, SHA-1) so it satisfies the
// app's UUID_RE and Postgres `uuid` column without minting a real random id.
// We never trust this id to authorize anything — the success route gates on
// Stripe's server-side `payment_status === "paid"` before inserting, so a
// guessed id can't create a run.

import { createHash } from "node:crypto";

// Fixed namespace (a random UUID generated once for this feature). Combined
// with the session id so ids don't collide with any other UUIDv5 use.
const RERUN_NAMESPACE = "3f1d2c4a-8b6e-4d7f-9a02-1e5c6b7d8f90";

/**
 * Map a Stripe Checkout session id to a stable v5-shaped UUID. Same input →
 * same output, always. Different session ids → different ids.
 */
export function deriveRerunAuditRunId(sessionId: string): string {
  // UUIDv5 algorithm: SHA-1 over (namespace bytes ++ name bytes), then set
  // the version (5) and variant (RFC 4122) bits on the first 16 bytes.
  const nsBytes = uuidToBytes(RERUN_NAMESPACE);
  const nameBytes = Buffer.from(sessionId, "utf8");
  const hash = createHash("sha1")
    .update(nsBytes)
    .update(nameBytes)
    .digest();

  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant

  return bytesToUuid(bytes);
}

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ""), "hex");
}

function bytesToUuid(b: Buffer): string {
  const hex = b.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}
