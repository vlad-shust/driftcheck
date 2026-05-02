// src/lib/storage/pdf.ts — PDF storage adapter.
//
// PDFs are the deliverable, not customer data → no encryption. Path is
// `pdfs/{workspaceId}/{auditRunId}.pdf` per §7.2. Production: Supabase
// Storage with signed URLs (90d TTL per §7.7). Local-dev fallback writes
// to `.local-storage/` so the runtime path is exercised end-to-end.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const PDF_BUCKET = "pdfs" as const;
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

export interface PdfUploadResult {
  /** Full storage path: `pdfs/{ws}/{run}.pdf`. */
  path: string;
  local: boolean;
}

export async function uploadPdf(
  workspaceId: string,
  auditRunId: string,
  buffer: Uint8Array,
): Promise<PdfUploadResult> {
  const relPath = `${workspaceId}/${auditRunId}.pdf`;
  const fullPath = `${PDF_BUCKET}/${relPath}`;
  const supabase = getSupabase();
  if (supabase === null) {
    const localPath = join(LOCAL_STORAGE_ROOT, fullPath);
    await mkdir(dirname(localPath), { recursive: true });
    await writeFile(localPath, buffer);
    // eslint-disable-next-line no-console
    console.warn(
      `[storage] SUPABASE_URL not set — wrote PDF to local fallback: ${localPath}`,
    );
    return { path: fullPath, local: true };
  }
  const { error } = await supabase.storage
    .from(PDF_BUCKET)
    .upload(relPath, buffer, {
      contentType: "application/pdf",
      upsert: true,
    });
  if (error) {
    throw new Error(`supabase pdf upload failed: ${error.message}`);
  }
  return { path: fullPath, local: false };
}

/**
 * Mint a fresh signed URL for the stored PDF. Called per-request from
 * the polling endpoint — Supabase signed URLs are signed locally (no
 * round-trip), so per-request mint is cheap and avoids persisting
 * URLs that would expire.
 *
 * Local-fallback mode returns null; the polling endpoint surfaces
 * "PDF generated, but no signed-URL store configured" in dev. In a
 * future iteration we can serve local files via an /api/pdf route.
 */
export async function getPdfSignedUrl(
  blobRef: string,
  ttlSeconds: number,
): Promise<string | null> {
  const relPath = blobRef.startsWith(`${PDF_BUCKET}/`)
    ? blobRef.slice(PDF_BUCKET.length + 1)
    : blobRef;
  const supabase = getSupabase();
  if (supabase === null) return null;
  const { data, error } = await supabase.storage
    .from(PDF_BUCKET)
    .createSignedUrl(relPath, ttlSeconds);
  if (error || !data) {
    throw new Error(
      `supabase pdf signed-url failed: ${error?.message ?? "no data"}`,
    );
  }
  return data.signedUrl;
}
