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
}
