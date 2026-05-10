// src/lib/storage/supabase.ts
//
// Edge-safe Supabase client factory. Lives in its own file (no `node:fs` /
// `node:path` imports) so it can be transitively pulled into the Edge runtime
// bundle from `src/instrumentation.ts` without breaking the build.
//
// Both `csv.ts` and `pdf.ts` import `getSupabase` from here so a single client
// is cached per process (instead of one per storage module).

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (cachedClient !== null) return cachedClient;
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) return null;
  cachedClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

/**
 * Throws at startup if NODE_ENV=production and Supabase env vars are
 * missing. Wired into instrumentation.ts so a misconfigured deploy
 * fails to boot rather than silently falling back to ephemeral
 * .local-storage/ on Vercel (where that disk evaporates on cold start).
 */
export function requireSupabaseInProd(): void {
  if (process.env["NODE_ENV"] !== "production") return;
  if (getSupabase() === null) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in production. " +
        "The .local-storage/ fallback is dev-only and would lose encrypted CSVs across cold starts.",
    );
  }
}
