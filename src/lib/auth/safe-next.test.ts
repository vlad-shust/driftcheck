import { describe, expect, it } from "vitest";
import { sanitizeNext, DEFAULT_NEXT } from "./safe-next";

describe("sanitizeNext", () => {
  it("accepts root-relative paths", () => {
    expect(sanitizeNext("/account")).toBe("/account");
    expect(sanitizeNext("/audits/abc-123")).toBe("/audits/abc-123");
    expect(sanitizeNext("/account?welcome=1")).toBe("/account?welcome=1");
  });

  it("rejects open-redirect vectors → fallback", () => {
    const vectors = [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "javascript:alert(1)",
      "http:/x",
      "/foo\\bar",
      "/a b",
      "/\tx",
      "evil.com",
      "",
      "   ",
    ];
    for (const v of vectors) {
      expect(sanitizeNext(v)).toBe(DEFAULT_NEXT);
    }
    expect(sanitizeNext("/" + "a".repeat(600))).toBe(DEFAULT_NEXT);
  });

  it("rejects /signin (and its subpaths) to avoid a self-bounce → fallback", () => {
    expect(sanitizeNext("/signin")).toBe(DEFAULT_NEXT);
    expect(sanitizeNext("/signin?next=/x")).toBe(DEFAULT_NEXT);
    expect(sanitizeNext("/signin/foo")).toBe(DEFAULT_NEXT);
    // Non-auth root-relative paths are unaffected.
    expect(sanitizeNext("/account")).toBe("/account");
    expect(sanitizeNext("/audits/x")).toBe("/audits/x");
  });

  it("falls back on null/undefined/non-string and honors a custom fallback", () => {
    expect(sanitizeNext(null)).toBe(DEFAULT_NEXT);
    expect(sanitizeNext(undefined)).toBe(DEFAULT_NEXT);
    expect(sanitizeNext("/ok", "/home")).toBe("/ok");
    expect(sanitizeNext("//evil", "/home")).toBe("/home");
  });
});
