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
  const { requireSupabaseInProd } = await import("@/lib/storage/csv");
  requireSupabaseInProd();

  // S4: Inngest already throws per-request when signing key is missing
  // (cloud mode default). This assertion converts a 100% delivery
  // failure into a fail-to-boot signal so misconfigured deploys
  // surface immediately.
  if (!process.env["INNGEST_SIGNING_KEY"]) {
    throw new Error("INNGEST_SIGNING_KEY required in production");
  }
}
