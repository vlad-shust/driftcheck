// src/app/api/auth/google/callback/route.test.ts
//
// Pins the Google OAuth callback: CSRF state validation (mismatch/missing →
// no token exchange), the happy path (verified email → session minted + 302 to
// next), and that every failure degrades to /signin?error=… (never a 500),
// always clearing the oauth cookies.

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  cookieStore,
  getProviderMock,
  verifyIdTokenMock,
  resolveMock,
  buildCookieMock,
} = vi.hoisted(() => ({
  cookieStore: new Map<string, string>(),
  getProviderMock: vi.fn(),
  verifyIdTokenMock: vi.fn(),
  resolveMock: vi.fn(),
  buildCookieMock: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) =>
      cookieStore.has(n) ? { value: cookieStore.get(n) } : undefined,
  }),
}));
vi.mock("@/lib/auth/google", () => ({
  getGoogleProvider: getProviderMock,
  verifyGoogleIdToken: verifyIdTokenMock,
}));
vi.mock("@/lib/auth/resolve-user", () => ({ resolveUserIdByEmail: resolveMock }));
vi.mock("@/lib/auth/session", () => ({ buildSessionCookie: buildCookieMock }));

import { GET } from "./route";

function call(params: Record<string, string>): Promise<Response> {
  const u = new URL("http://localhost:3000/api/auth/google/callback");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return GET(new Request(u.toString()));
}
const setCookies = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? []).join("; ");

beforeEach(() => {
  cookieStore.clear();
  getProviderMock.mockReset();
  verifyIdTokenMock.mockReset();
  resolveMock.mockReset();
  buildCookieMock.mockReset().mockReturnValue({
    name: "dc_session",
    value: "signed-session",
    options: { httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 100 },
  });
});

describe("google callback route", () => {
  it("oauth_denied + clears cookies when Google returns ?error, no token exchange", async () => {
    const res = await call({ error: "access_denied" });
    expect(res.headers.get("location")).toContain("/signin?error=oauth_denied");
    expect(setCookies(res)).toContain("dc_oauth_state=");
    expect(getProviderMock).not.toHaveBeenCalled();
  });

  it("oauth_state when state mismatches the cookie — never calls Google", async () => {
    cookieStore.set("dc_oauth_state", "expected-state");
    const res = await call({ code: "abc", state: "WRONG" });
    expect(res.headers.get("location")).toContain("error=oauth_state");
    expect(getProviderMock).not.toHaveBeenCalled();
  });

  it("oauth_state when there is no state cookie at all", async () => {
    const res = await call({ code: "abc", state: "abc" });
    expect(res.headers.get("location")).toContain("error=oauth_state");
    expect(getProviderMock).not.toHaveBeenCalled();
  });

  it("happy path: verified email → session minted + 302 to sanitized next", async () => {
    cookieStore.set("dc_oauth_state", "s1");
    cookieStore.set("dc_oauth_verifier", "v1");
    cookieStore.set("dc_oauth_next", "/account");
    getProviderMock.mockReturnValue({
      validateAuthorizationCode: async () => ({ idToken: () => "idtok" }),
    });
    verifyIdTokenMock.mockResolvedValue({ email: "a@b.com" });
    resolveMock.mockResolvedValue("user-1");

    const res = await call({ code: "abc", state: "s1" });
    expect(res.headers.get("location")).toContain("/account");
    expect(resolveMock).toHaveBeenCalledWith("a@b.com");
    expect(setCookies(res)).toContain("dc_session=signed-session");
  });

  it("a crafted next=/signin cookie is sanitized to /account", async () => {
    cookieStore.set("dc_oauth_state", "s1");
    cookieStore.set("dc_oauth_verifier", "v1");
    cookieStore.set("dc_oauth_next", "/signin");
    getProviderMock.mockReturnValue({
      validateAuthorizationCode: async () => ({ idToken: () => "idtok" }),
    });
    verifyIdTokenMock.mockResolvedValue({ email: "a@b.com" });
    resolveMock.mockResolvedValue("user-1");

    const res = await call({ code: "abc", state: "s1" });
    expect(res.headers.get("location")).toContain("/account");
    expect(res.headers.get("location")).not.toContain("/signin");
  });

  it("oauth_failed (never 500) when the token exchange/verify throws", async () => {
    cookieStore.set("dc_oauth_state", "s1");
    cookieStore.set("dc_oauth_verifier", "v1");
    getProviderMock.mockReturnValue({
      validateAuthorizationCode: async () => {
        throw new Error("bad code");
      },
    });
    const res = await call({ code: "abc", state: "s1" });
    expect(res.headers.get("location")).toContain("error=oauth_failed");
    expect(setCookies(res)).toContain("dc_oauth_state=");
  });
});
