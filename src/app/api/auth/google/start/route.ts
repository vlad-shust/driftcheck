// src/app/api/auth/google/start/route.ts
//
// Begins the Google OAuth flow: mint a CSRF `state` + PKCE `codeVerifier`,
// stash both (and the sanitized `next`) in short-lived HttpOnly cookies, and
// 302 to Google. The callback validates state + verifier. Redirect-based flow
// — no CSP change needed.

import { NextResponse } from "next/server";
import { generateState, generateCodeVerifier } from "arctic";
import { getGoogleProvider } from "@/lib/auth/google";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { loggerSafe } from "@/lib/log/safe";
import { describeError } from "@/lib/errors/describe";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OAUTH_COOKIE = {
  httpOnly: true as const,
  secure: process.env["NODE_ENV"] === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 600,
};

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const next = sanitizeNext(url.searchParams.get("next"));

  const state = generateState();
  const codeVerifier = generateCodeVerifier();

  let authUrl: URL;
  try {
    const google = getGoogleProvider(`${url.origin}/api/auth/google/callback`);
    authUrl = google.createAuthorizationURL(state, codeVerifier, [
      "openid",
      "email",
    ]);
  } catch (err) {
    // GOOGLE_CLIENT_ID/SECRET unset or invalid — the env getters throw in prod.
    // Degrade to the code path instead of a 500 (the callback already does the
    // same for its failures).
    console.warn(
      "[auth] google start unavailable",
      loggerSafe({ error: describeError(err) }),
    );
    return NextResponse.redirect(
      new URL("/signin?error=oauth_unavailable", url.origin),
    );
  }

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set("dc_oauth_state", state, OAUTH_COOKIE);
  res.cookies.set("dc_oauth_verifier", codeVerifier, OAUTH_COOKIE);
  res.cookies.set("dc_oauth_next", next, OAUTH_COOKIE);
  return res;
}
