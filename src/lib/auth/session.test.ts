// src/lib/auth/session.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signSession, verifySession } from "./session";
import { UserId } from "@/lib/types/brand";

const TEST_SECRET_B64 = Buffer.alloc(32, 7).toString("base64");
const OTHER_SECRET_B64 = Buffer.alloc(32, 42).toString("base64");

const UID = UserId("00000000-0000-0000-0000-000000000001");

describe("session.signSession / verifySession", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_COOKIE_SECRET", TEST_SECRET_B64);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips a uid", () => {
    const token = signSession(UID);
    const out = verifySession(token);
    expect(out?.userId).toBe(UID);
  });

  it("returns null on tampered payload", () => {
    const token = signSession(UID);
    const [payload, sig] = token.split(".");
    const tampered = `${payload}A.${sig}`;
    expect(verifySession(tampered)).toBeNull();
  });

  it("returns null on tampered signature", () => {
    const token = signSession(UID);
    const [payload, sig] = token.split(".");
    const flipped =
      (sig ?? "").slice(0, -1) + ((sig ?? "").slice(-1) === "A" ? "B" : "A");
    expect(verifySession(`${payload}.${flipped}`)).toBeNull();
  });

  it("returns null when secret changes (different deployments cannot share sessions)", () => {
    const token = signSession(UID);
    vi.stubEnv("SESSION_COOKIE_SECRET", OTHER_SECRET_B64);
    expect(verifySession(token)).toBeNull();
  });

  it("returns null on expired token", () => {
    const past = Date.now() - 365 * 24 * 60 * 60 * 1000;
    const token = signSession(UID, past);
    expect(verifySession(token)).toBeNull();
  });

  it("accepts a token just before expiry", () => {
    const almostExpired = Date.now() - 30 * 24 * 60 * 60 * 1000 + 5_000;
    const token = signSession(UID, almostExpired);
    expect(verifySession(token)?.userId).toBe(UID);
  });

  it("returns null on empty / malformed cookies", () => {
    expect(verifySession("")).toBeNull();
    expect(verifySession(".")).toBeNull();
    expect(verifySession("nodot")).toBeNull();
    expect(verifySession(".sigonly")).toBeNull();
    expect(verifySession("payloadonly.")).toBeNull();
  });
});
