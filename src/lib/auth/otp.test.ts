import { describe, expect, it } from "vitest";
import {
  generateOtpCode,
  hashOtpCode,
  verifyOtpCode,
  OTP_LENGTH,
} from "./otp";

describe("otp primitives", () => {
  it("generateOtpCode is always a zero-padded 6-digit string", () => {
    for (let i = 0; i < 1000; i++) {
      const c = generateOtpCode();
      expect(c).toMatch(/^\d{6}$/);
      expect(c.length).toBe(OTP_LENGTH);
    }
  });

  it("produces low values with leading zeros (no truncation)", () => {
    const firstChars = new Set<string>();
    for (let i = 0; i < 3000; i++) firstChars.add(generateOtpCode()[0] ?? "");
    expect(firstChars.has("0")).toBe(true);
  });

  it("hashOtpCode is deterministic sha256 hex and differs per code", () => {
    expect(hashOtpCode("123456")).toBe(hashOtpCode("123456"));
    expect(hashOtpCode("123456")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOtpCode("123456")).not.toBe(hashOtpCode("123457"));
  });

  it("verifyOtpCode accepts only the exact code", () => {
    const h = hashOtpCode("424242");
    expect(verifyOtpCode("424242", h)).toBe(true);
    expect(verifyOtpCode("000000", h)).toBe(false);
    // Non-sha256-length stored hash → length mismatch, false (no throw).
    expect(verifyOtpCode("424242", "deadbeef")).toBe(false);
  });
});
