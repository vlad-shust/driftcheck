// src/lib/storage/csv.ts
//
// Encrypted-CSV storage adapter. Two modes:
//   - Production: Supabase Storage bucket `csv-uploads`, signed URLs as needed.
//   - Local fallback: when SUPABASE_URL / SERVICE_ROLE_KEY are absent, write
//     to ./.local-storage/{path} so D1 end-to-end works without his keys.
//
// Path convention per §7.6: `csv-uploads/{workspaceId}/{auditId}.csv.enc`,
// 30-day TTL. We store the *encrypted* blob (sealed_box); the parser receives
// the *plaintext* before encryption upstream.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const CSV_BUCKET = "csv-uploads" as const;
export const LOCAL_STORAGE_ROOT = ".local-storage" as const;

let cachedClient: SupabaseClient | null = null;

function getSupabase(): SupabaseClient | null {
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

export interface UploadResult {
  /** Full storage path written: `csv-uploads/{ws}/{auditId}.csv.enc` */
  path: string;
  /** Whether we used the local-fs fallback (Supabase env missing). */
  local: boolean;
}

export async function uploadEncryptedCsv(
  workspaceId: string,
  auditId: string,
  ciphertext: Uint8Array,
): Promise<UploadResult> {
  const path = `${workspaceId}/${auditId}.csv.enc`;
  const fullPath = `${CSV_BUCKET}/${path}`;
  const supabase = getSupabase();
  if (supabase === null) {
    const localPath = join(LOCAL_STORAGE_ROOT, fullPath);
    await mkdir(dirname(localPath), { recursive: true });
    await writeFile(localPath, ciphertext);
    // eslint-disable-next-line no-console
    console.warn(
      `[storage] SUPABASE_URL not set — wrote encrypted CSV to local fallback: ${localPath}`,
    );
    return { path: fullPath, local: true };
  }
  const { error } = await supabase.storage
    .from(CSV_BUCKET)
    .upload(path, ciphertext, {
      contentType: "application/octet-stream",
      upsert: false,
    });
  if (error) {
    throw new Error(`supabase storage upload failed: ${error.message}`);
  }
  return { path: fullPath, local: false };
}

/**
 * Counterpart to `uploadEncryptedCsv`. Accepts either a full path
 * (`csv-uploads/{ws}/{auditId}.csv.enc`) or just the relative path
 * (`{ws}/{auditId}.csv.enc`) and resolves both consistently.
 */
export async function downloadEncryptedCsv(
  blobRef: string,
): Promise<Uint8Array> {
  const relPath = blobRef.startsWith(`${CSV_BUCKET}/`)
    ? blobRef.slice(CSV_BUCKET.length + 1)
    : blobRef;
  const supabase = getSupabase();
  if (supabase === null) {
    const localPath = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, relPath);
    const buf = await readFile(localPath);
    return new Uint8Array(buf);
  }
  const { data, error } = await supabase.storage
    .from(CSV_BUCKET)
    .download(relPath);
  if (error || !data) {
    throw new Error(
      `supabase storage download failed: ${error?.message ?? "no data"}`,
    );
  }
  return new Uint8Array(await data.arrayBuffer());
}
