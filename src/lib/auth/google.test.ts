import { describe, expect, it, beforeEach, vi } from "vitest";

// Mock jose so we exercise our app-level checks (verified-email gating +
// normalization), not jose's cryptography (which we trust to validate the
// signature / issuer / audience).
const { jwtVerifyMock } = vi.hoisted(() => ({ jwtVerifyMock: vi.fn() }));
vi.mock("jose", () => ({
  createRemoteJWKSet: () => ({}),
  jwtVerify: jwtVerifyMock,
}));

import { verifyGoogleIdToken } from "./google";

describe("verifyGoogleIdToken", () => {
  beforeEach(() => jwtVerifyMock.mockReset());

  it("returns the lowercased email when email_verified is true", async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: { email: "Founder@Example.com", email_verified: true },
    });
    expect(await verifyGoogleIdToken("tok")).toEqual({ email: "founder@example.com" });
  });

  it("rejects when email_verified is not true", async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: { email: "a@b.com", email_verified: false },
    });
    await expect(verifyGoogleIdToken("tok")).rejects.toThrow();
  });

  it("rejects when the email is missing", async () => {
    jwtVerifyMock.mockResolvedValue({ payload: { email_verified: true } });
    await expect(verifyGoogleIdToken("tok")).rejects.toThrow();
  });

  it("tolerates the string form email_verified: 'true' (fail-closed defensive)", async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: { email: "A@B.com", email_verified: "true" },
    });
    expect(await verifyGoogleIdToken("tok")).toEqual({ email: "a@b.com" });
  });
});
