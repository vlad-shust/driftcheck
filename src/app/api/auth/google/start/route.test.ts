// src/app/api/auth/google/start/route.test.ts
//
// Pins the Google OAuth start route: valid config → 302 to Google with the
// state/verifier/next cookies set; unconfigured env → 302 to oauth_unavailable
// (NOT a 500); next is threaded through sanitizeNext.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { getProviderMock } = vi.hoisted(() => ({ getProviderMock: vi.fn() }));

vi.mock("arctic", () => ({
  generateState: () => "STATE123",
  generateCodeVerifier: () => "VERIFIER123",
}));
vi.mock("@/lib/auth/google", () => ({ getGoogleProvider: getProviderMock }));

import { GET } from "./route";

function call(next?: string): Promise<Response> {
  const u = new URL("http://localhost:3000/api/auth/google/start");
  if (next !== undefined) u.searchParams.set("next", next);
  return GET(new Request(u.toString()));
}
const setCookies = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? []).join("; ");

beforeEach(() => {
  getProviderMock.mockReset();
});

describe("google start route", () => {
  it("302s to Google and sets state/verifier/next cookies on valid config", async () => {
    getProviderMock.mockReturnValue({
      createAuthorizationURL: () =>
        new URL("https://accounts.google.com/o/oauth2/v2/auth?client_id=x"),
    });
    const res = await call("/account");
    expect(res.headers.get("location")).toContain("accounts.google.com");
    const c = setCookies(res);
    expect(c).toContain("dc_oauth_state=STATE123");
    expect(c).toContain("dc_oauth_verifier=VERIFIER123");
    expect(c).toContain("dc_oauth_next=%2Faccount");
  });

  it("degrades to /signin?error=oauth_unavailable (NOT 500) when env is unconfigured", async () => {
    getProviderMock.mockImplementation(() => {
      throw new Error("[env] GOOGLE_CLIENT_ID missing or invalid");
    });
    const res = await call("/account");
    expect(res.headers.get("location")).toContain("/signin?error=oauth_unavailable");
  });

  it("sanitizes an off-origin next into the cookie (→ /account)", async () => {
    getProviderMock.mockReturnValue({
      createAuthorizationURL: () =>
        new URL("https://accounts.google.com/o/oauth2/v2/auth"),
    });
    const res = await call("//evil.com");
    expect(setCookies(res)).toContain("dc_oauth_next=%2Faccount");
  });
});
