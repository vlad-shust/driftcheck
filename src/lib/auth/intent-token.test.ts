import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { signIntent, verifyIntent, INTENT_TOKEN_TTL_MS } from "./intent-token";

const TEST_SECRET_B64 = Buffer.alloc(32, 7).toString("base64");
const OTHER_SECRET_B64 = Buffer.alloc(32, 42).toString("base64");

const VALID_PAYLOAD = {
  email: "founder@acme.com",
  stripeAccountId: "acct_1Q9k0a2eZvKYlo2C",
  encryptedKey: Buffer.from("not-a-real-encrypted-key").toString("base64"),
  auditId: "11111111-2222-3333-4444-555555555555",
  csvBlobRef: "csv-uploads/inbox/11111111-2222-3333-4444-555555555555.csv.enc",
  source: "test",
};

describe("intent-token", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_COOKIE_SECRET", TEST_SECRET_B64);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips a full payload", () => {
    const t = signIntent(VALID_PAYLOAD);
    const out = verifyIntent(t);
    expect(out?.email).toBe(VALID_PAYLOAD.email);
    expect(out?.stripeAccountId).toBe(VALID_PAYLOAD.stripeAccountId);
    expect(out?.encryptedKey).toBe(VALID_PAYLOAD.encryptedKey);
    expect(out?.auditId).toBe(VALID_PAYLOAD.auditId);
    expect(out?.csvBlobRef).toBe(VALID_PAYLOAD.csvBlobRef);
    expect(out?.source).toBe(VALID_PAYLOAD.source);
    expect(out?.exp).toBeGreaterThan(Date.now());
  });

  it("round-trips with null csvBlobRef (no-CSV path)", () => {
    const t = signIntent({ ...VALID_PAYLOAD, csvBlobRef: null });
    expect(verifyIntent(t)?.csvBlobRef).toBeNull();
  });

  it("round-trips with null source", () => {
    const t = signIntent({ ...VALID_PAYLOAD, source: null });
    expect(verifyIntent(t)?.source).toBeNull();
  });

  it("round-trips the monitor_trial flow flag", () => {
    const t = signIntent({ ...VALID_PAYLOAD, flow: "monitor_trial" });
    expect(verifyIntent(t)?.flow).toBe("monitor_trial");
  });

  it("omits flow when absent (ordinary audit intake)", () => {
    const t = signIntent(VALID_PAYLOAD);
    expect(verifyIntent(t)?.flow).toBeUndefined();
  });

  it("rejects a token whose flow was tampered to an unknown value", () => {
    // Hand-craft a payload with a bogus flow and a VALID signature for it —
    // isIntentPayload must still reject it (only "monitor_trial" | undefined).
    const bogus = { ...VALID_PAYLOAD, flow: "free_forever", exp: Date.now() + 60_000 };
    const payloadB64 = Buffer.from(JSON.stringify(bogus), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const sig = createHmac("sha256", Buffer.from(TEST_SECRET_B64, "base64"))
      .update(payloadB64)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(verifyIntent(`${payloadB64}.${sig}`)).toBeNull();
  });

  it("returns null on tampered payload", () => {
    const t = signIntent(VALID_PAYLOAD);
    const [payload, sig] = t.split(".");
    expect(verifyIntent(`${payload}A.${sig}`)).toBeNull();
  });

  it("returns null on tampered signature", () => {
    const t = signIntent(VALID_PAYLOAD);
    const [payload, sig] = t.split(".");
    const flipped =
      (sig ?? "").slice(0, -1) + ((sig ?? "").slice(-1) === "A" ? "B" : "A");
    expect(verifyIntent(`${payload}.${flipped}`)).toBeNull();
  });

  it("returns null when SESSION_COOKIE_SECRET rotates between sign and verify", () => {
    const t = signIntent(VALID_PAYLOAD);
    vi.stubEnv("SESSION_COOKIE_SECRET", OTHER_SECRET_B64);
    expect(verifyIntent(t)).toBeNull();
  });

  it("returns null on expired token", () => {
    const past = Date.now() - INTENT_TOKEN_TTL_MS - 1_000;
    const t = signIntent(VALID_PAYLOAD, past);
    expect(verifyIntent(t)).toBeNull();
  });

  it("accepts a token just before expiry", () => {
    const justInTime = Date.now() - INTENT_TOKEN_TTL_MS + 5_000;
    const t = signIntent(VALID_PAYLOAD, justInTime);
    expect(verifyIntent(t)?.auditId).toBe(VALID_PAYLOAD.auditId);
  });

  it("returns null on malformed envelopes", () => {
    expect(verifyIntent("")).toBeNull();
    expect(verifyIntent(".")).toBeNull();
    expect(verifyIntent("nodot")).toBeNull();
    expect(verifyIntent(".sigonly")).toBeNull();
    expect(verifyIntent("payloadonly.")).toBeNull();
  });

  it("returns null when payload is missing a required field", () => {
    const fields: Array<keyof typeof VALID_PAYLOAD> = [
      "email",
      "stripeAccountId",
      "encryptedKey",
      "auditId",
    ];
    for (const f of fields) {
      const broken: Record<string, unknown> = { ...VALID_PAYLOAD };
      delete broken[f];
      // Manually craft a valid HMAC envelope around the broken payload.
      const payloadB64 = Buffer.from(
        JSON.stringify({ ...broken, exp: Date.now() + 60_000 }),
        "utf8",
      )
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      const sig = createHmac("sha256", Buffer.from(TEST_SECRET_B64, "base64"))
        .update(payloadB64)
        .digest()
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      expect(verifyIntent(`${payloadB64}.${sig}`)).toBeNull();
    }
  });

  it("returns null when auditId is not a UUID", () => {
    const t = signIntent({ ...VALID_PAYLOAD, auditId: "not-a-uuid" });
    expect(verifyIntent(t)).toBeNull();
  });
});
