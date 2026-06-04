// src/app/signin/actions.test.ts
//
// Pins the /signin Server Actions: generic-degradation contract (always lands
// on the code step), session minting on a verified code, error mapping per
// VerifyOtp kind, email normalization in the reflected querystring, and the
// open-redirect guard (next=/signin → /account).

import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectError extends Error {
  constructor(public readonly path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}

const { setSessionCookieMock, requestOtpMock, verifyOtpMock } = vi.hoisted(() => ({
  setSessionCookieMock: vi.fn(),
  requestOtpMock: vi.fn(),
  verifyOtpMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new RedirectError(path);
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Map([["x-real-ip", "1.2.3.4"]]) as unknown as Headers,
}));
vi.mock("@/lib/auth/session", () => ({ setSessionCookie: setSessionCookieMock }));
vi.mock("@/lib/auth/otp-service", () => ({
  requestOtp: requestOtpMock,
  verifyOtp: verifyOtpMock,
}));

import { requestOtpAction, verifyOtpAction } from "./actions";

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

// Run an action and return the path it redirected to (actions always end in
// redirect(), which our mock turns into a throw).
async function pathOf(run: Promise<void>): Promise<string> {
  try {
    await run;
  } catch (e) {
    if (e instanceof RedirectError) return e.path;
    throw e;
  }
  throw new Error("expected a redirect");
}

function q(path: string): URLSearchParams {
  return new URL(path, "http://x").searchParams;
}

beforeEach(() => {
  setSessionCookieMock.mockReset();
  requestOtpMock.mockReset().mockResolvedValue({ kind: "ok" });
  verifyOtpMock.mockReset();
});

describe("requestOtpAction", () => {
  it("always advances to the code step, normalizing the email", async () => {
    const path = await pathOf(
      requestOtpAction(fd({ email: "  Founder@Example.COM ", next: "/account" })),
    );
    const p = q(path);
    expect(path.startsWith("/signin?")).toBe(true);
    expect(p.get("step")).toBe("code");
    expect(p.get("email")).toBe("founder@example.com");
    expect(p.get("next")).toBe("/account");
  });

  it("reflects an empty email (not raw garbage) for a malformed address", async () => {
    const path = await pathOf(requestOtpAction(fd({ email: "not-an-email" })));
    expect(q(path).get("email")).toBe("");
  });

  it("still lands on the code step if requestOtp throws (generic degradation)", async () => {
    requestOtpMock.mockRejectedValueOnce(new Error("db down"));
    const path = await pathOf(requestOtpAction(fd({ email: "a@b.com" })));
    expect(q(path).get("step")).toBe("code");
  });
});

describe("verifyOtpAction", () => {
  it("mints the session and redirects to next on a verified code", async () => {
    verifyOtpMock.mockResolvedValueOnce({ kind: "ok", userId: "user-1" });
    const path = await pathOf(
      verifyOtpAction(fd({ email: "a@b.com", code: "123456", next: "/account" })),
    );
    expect(path).toBe("/account");
    expect(setSessionCookieMock).toHaveBeenCalledWith("user-1");
  });

  it("routes a crafted next=/signin to /account (open-redirect / self-bounce guard)", async () => {
    verifyOtpMock.mockResolvedValueOnce({ kind: "ok", userId: "user-1" });
    const path = await pathOf(
      verifyOtpAction(fd({ email: "a@b.com", code: "123456", next: "/signin" })),
    );
    expect(path).toBe("/account");
  });

  it.each([
    ["invalid", "otp_invalid"],
    ["expired", "otp_expired"],
    ["locked", "otp_locked"],
    ["rate_limited", "otp_locked"],
  ])("maps verify kind %s → error=%s without a session", async (kind, errorCode) => {
    verifyOtpMock.mockResolvedValueOnce({ kind });
    const path = await pathOf(
      verifyOtpAction(fd({ email: "a@b.com", code: "000000", next: "/account" })),
    );
    const p = q(path);
    expect(p.get("step")).toBe("code");
    expect(p.get("error")).toBe(errorCode);
    expect(p.get("next")).toBe("/account");
    expect(setSessionCookieMock).not.toHaveBeenCalled();
  });

  it("degrades to a generic error (no session) when verifyOtp throws", async () => {
    verifyOtpMock.mockRejectedValueOnce(new Error("db down"));
    const path = await pathOf(
      verifyOtpAction(fd({ email: "a@b.com", code: "123456" })),
    );
    expect(q(path).get("error")).toBe("otp_invalid");
    expect(setSessionCookieMock).not.toHaveBeenCalled();
  });
});
