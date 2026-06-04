// src/app/api/auth/google/callback/route.ts
//
// Completes the Google OAuth flow: validate the CSRF `state` against the
// cookie, exchange the code (PKCE), verify the id_token (jose), resolve the
// verified email to a userId, and mint the app session. Every failure path
// redirects to /signin?error=… — never a 500. The oauth cookies are always
// cleared on the way out.

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { getGoogleProvider, verifyGoogleIdToken } from "@/lib/auth/google";
import { resolveUserIdByEmail } from "@/lib/auth/resolve-user";
import { buildSessionCookie } from "@/lib/auth/session";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { loggerSafe } from "@/lib/log/safe";
import { describeError } from "@/lib/errors/describe";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OAUTH_COOKIES = ["dc_oauth_state", "dc_oauth_verifier", "dc_oauth_next"];

function timingEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const store = await cookies();
  const cookieState = store.get("dc_oauth_state")?.value ?? "";
  const verifier = store.get("dc_oauth_verifier")?.value ?? "";
  const next = sanitizeNext(store.get("dc_oauth_next")?.value);

  function clearOauth(res: NextResponse): NextResponse {
    for (const name of OAUTH_COOKIES) {
      res.cookies.set(name, "", { path: "/", maxAge: 0 });
    }
    return res;
  }
  function fail(code: string): NextResponse {
    return clearOauth(
      NextResponse.redirect(new URL(`/signin?error=${code}`, url.origin)),
    );
  }

  if (url.searchParams.get("error")) return fail("oauth_denied");

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !cookieState || !timingEqual(state, cookieState)) {
    return fail("oauth_state");
  }

  try {
    const google = getGoogleProvider(`${url.origin}/api/auth/google/callback`);
    const tokens = await google.validateAuthorizationCode(code, verifier);
    const { email } = await verifyGoogleIdToken(tokens.idToken());
    const userId = await resolveUserIdByEmail(email);

    const res = clearOauth(NextResponse.redirect(new URL(next, url.origin)));
    const session = buildSessionCookie(userId);
    res.cookies.set(session.name, session.value, session.options);
    return res;
  } catch (err) {
    console.warn(
      "[auth] google callback failed",
      loggerSafe({ error: describeError(err) }),
    );
    return fail("oauth_failed");
  }
}
