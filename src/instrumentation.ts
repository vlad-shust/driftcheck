// src/instrumentation.ts
//
// Next 16 server lifecycle hook. Runs once per server start.
// Used to fail-fast on production-required env vars so a deploy with
// missing config aborts at boot rather than at first user request.

export async function register(): Promise<void> {
  if (process.env["NODE_ENV"] !== "production") return;

  // S3: Supabase storage is required in production. The .local-storage/
  // fallback is dev-only and would silently lose CSVs on Vercel's
  // ephemeral disk across cold starts.
  const { requireSupabaseInProd } = await import("@/lib/storage/supabase");
  requireSupabaseInProd();

  // S4: Inngest already throws per-request when signing key is missing
  // (cloud mode default). This assertion converts a 100% delivery
  // failure into a fail-to-boot signal so misconfigured deploys
  // surface immediately.
  if (!process.env["INNGEST_SIGNING_KEY"]) {
    throw new Error("INNGEST_SIGNING_KEY required in production");
  }

  // H1: client-ip rate limiter trusts x-vercel-forwarded-for which Vercel's
  // edge always sets. Off-Vercel deploys fall through to opaqueUnknown(),
  // which gives each request its own bucket — effectively no rate limit.
  // Fail boot if VERCEL is not set so a misconfigured prod deploy surfaces
  // immediately rather than silently losing rate limiting.
  if (process.env["VERCEL"] !== "1") {
    throw new Error(
      "VERCEL=1 required in production — non-Vercel deploys must add a TRUSTED_PROXY_IPS path before production traffic.",
    );
  }

  // S5: the dc_session cookie AND the audit intent token both HMAC over
  // SESSION_COOKIE_SECRET (src/lib/auth/{session,intent-token}.ts read it
  // directly via `process.env[...] ?? ""`). If it is unset/empty/short, the
  // HMAC key is empty bytes and BOTH become forgeable for any user id — a
  // silent auth bypass that fails OPEN. Refuse to boot instead.
  const sessionSecret = process.env["SESSION_COOKIE_SECRET"] ?? "";
  if (Buffer.from(sessionSecret, "base64").length < 32) {
    throw new Error(
      "SESSION_COOKIE_SECRET must be set in production to a base64 string of at least 32 bytes " +
        "(generate with `npm run gen-session-secret`). An empty/short secret makes dc_session " +
        "cookies and audit intent tokens forgeable.",
    );
  }
}
