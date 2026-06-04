// src/lib/auth/google.ts
//
// Google OAuth (OIDC) glue. `arctic` handles the OAuth2 + PKCE code exchange;
// `jose` cryptographically verifies the returned id_token against Google's
// JWKS (signature + issuer + audience) and requires a verified email. We mint
// our OWN session from the verified email — Google is identity only, never a
// second session/identity system.

import { Google } from "arctic";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "@/lib/env";

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

// Google tokens use either of these issuer strings.
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export function getGoogleProvider(redirectUri: string): Google {
  return new Google(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    redirectUri,
  );
}

/** Verify a Google id_token and return the verified, lowercased email.
 *  Throws on any failure (bad signature/iss/aud, missing or unverified
 *  email) — the caller maps that to a generic sign-in error. */
export async function verifyGoogleIdToken(
  idToken: string,
): Promise<{ email: string }> {
  const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
    issuer: GOOGLE_ISSUERS,
    audience: env.GOOGLE_CLIENT_ID,
  });
  const email = typeof payload["email"] === "string" ? payload["email"] : null;
  // Google signs this as a real boolean; tolerate the string form defensively
  // (a UserInfo-endpoint footgun). Fail-closed either way.
  const verified =
    payload["email_verified"] === true || payload["email_verified"] === "true";
  if (!email || !verified) {
    throw new Error("google id_token missing a verified email");
  }
  return { email: email.toLowerCase() };
}
