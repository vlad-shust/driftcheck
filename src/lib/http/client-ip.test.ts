// src/lib/http/client-ip.test.ts
import { afterEach, describe, expect, it } from "vitest";
import { getClientIp } from "./client-ip";

function reqWith(headers: Record<string, string>) {
  return {
    headers: {
      get(name: string): string | null {
        return headers[name.toLowerCase()] ?? null;
      },
    },
  };
}

const ORIGINAL_VERCEL = process.env["VERCEL"];

afterEach(() => {
  if (ORIGINAL_VERCEL === undefined) {
    delete process.env["VERCEL"];
  } else {
    process.env["VERCEL"] = ORIGINAL_VERCEL;
  }
});

describe("getClientIp", () => {
  it("on Vercel, trusts x-vercel-forwarded-for first hop", () => {
    process.env["VERCEL"] = "1";
    const ip = getClientIp(
      reqWith({
        "x-vercel-forwarded-for": "1.2.3.4, 5.6.7.8",
        "x-forwarded-for": "9.9.9.9",
      }),
    );
    expect(ip).toBe("1.2.3.4");
  });

  it("on Vercel, ignores spoofed x-forwarded-for when vercel header missing", () => {
    process.env["VERCEL"] = "1";
    const ip = getClientIp(
      reqWith({
        "x-forwarded-for": "9.9.9.9",
      }),
    );
    expect(ip).not.toBe("9.9.9.9");
    expect(ip).toMatch(/^unknown:/);
  });

  it("off-Vercel, falls through to x-real-ip then x-forwarded-for", () => {
    delete process.env["VERCEL"];
    expect(getClientIp(reqWith({ "x-real-ip": "10.0.0.1" }))).toBe("10.0.0.1");
    expect(getClientIp(reqWith({ "x-forwarded-for": "10.0.0.2, 1.1.1.1" }))).toBe(
      "10.0.0.2",
    );
  });

  it("returns a unique opaque unknown token when no header parseable", () => {
    delete process.env["VERCEL"];
    const a = getClientIp(reqWith({}));
    const b = getClientIp(reqWith({}));
    // H1: 16 hex chars = 8 random bytes from node:crypto.
    expect(a).toMatch(/^unknown:[0-9a-f]{16}$/);
    expect(b).toMatch(/^unknown:[0-9a-f]{16}$/);
    // Each request gets its own token so anonymous traffic doesn't pool.
    expect(a).not.toBe(b);
  });
});
