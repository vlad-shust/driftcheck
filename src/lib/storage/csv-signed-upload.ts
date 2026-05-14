// Signed-URL upload helpers for the encrypted CSV bucket. Used by the
// browser-direct upload flow that bypasses Vercel's request body limit.
//
// Path scheme (matches §7.6): the browser uploads to `inbox/{auditId}.csv.enc`,
// then finalize moves the blob to `{workspaceId}/{auditId}.csv.enc` once the
// workspace row is known. The inbox prefix gives finalize a stable address
// to read from before workspace upsert, and prevents leaking workspaceIds
// to the browser.

import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CSV_BUCKET, LOCAL_STORAGE_ROOT } from "./csv";
import { getSupabase } from "./supabase";

export const CSV_INBOX_PREFIX = "inbox" as const;

export function inboxPathFor(auditId: string): string {
  return `${CSV_INBOX_PREFIX}/${auditId}.csv.enc`;
}

export function finalPathFor(workspaceId: string, auditId: string): string {
  return `${workspaceId}/${auditId}.csv.enc`;
}

export interface SignedUploadResult {
  /** URL the browser PUTs the encrypted bytes to. */
  url: string;
  /** Storage-relative path the URL is bound to (`inbox/{auditId}.csv.enc`). */
  path: string;
  /** Supabase upload token. Some clients require it as an `Authorization` header on PUT. */
  token: string | null;
  /** True when no Supabase env is configured — caller routes to the dev-only local upload helper. */
  local: boolean;
}

export async function getCsvSignedUploadUrl(
  auditId: string,
): Promise<SignedUploadResult> {
  const path = inboxPathFor(auditId);
  const supabase = getSupabase();
  if (supabase === null) {
    // Dev fallback: the form will POST to a co-located /api/_local-upload
    // route which writes to the same .local-storage tree. Never live in prod.
    return {
      url: `/api/_local-upload?path=${encodeURIComponent(path)}`,
      path,
      token: null,
      local: true,
    };
  }
  const { data, error } = await supabase.storage
    .from(CSV_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    throw new Error(
      `supabase signed upload url failed: ${error?.message ?? "no data"}`,
    );
  }
  return {
    url: data.signedUrl,
    path,
    token: data.token ?? null,
    local: false,
  };
}

export async function downloadInboxCsv(auditId: string): Promise<Uint8Array> {
  const path = inboxPathFor(auditId);
  const supabase = getSupabase();
  if (supabase === null) {
    const localPath = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, path);
    const buf = await readFile(localPath);
    return new Uint8Array(buf);
  }
  const { data, error } = await supabase.storage
    .from(CSV_BUCKET)
    .download(path);
  if (error || !data) {
    throw new Error(
      `supabase inbox download failed: ${error?.message ?? "no data"}`,
    );
  }
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Move the encrypted blob from inbox/ to its workspace-scoped final path.
 * Returns the full blobRef (`csv-uploads/{ws}/{auditId}.csv.enc`).
 */
export async function moveInboxToWorkspace(
  auditId: string,
  workspaceId: string,
): Promise<string> {
  const from = inboxPathFor(auditId);
  const to = finalPathFor(workspaceId, auditId);
  const fullRef = `${CSV_BUCKET}/${to}`;
  const supabase = getSupabase();
  if (supabase === null) {
    const fromLocal = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, from);
    const toLocal = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, to);
    await mkdir(dirname(toLocal), { recursive: true });
    await rename(fromLocal, toLocal);
    return fullRef;
  }
  const { error: copyErr } = await supabase.storage
    .from(CSV_BUCKET)
    .copy(from, to);
  if (copyErr) {
    throw new Error(`supabase storage copy failed: ${copyErr.message}`);
  }
  const { error: rmErr } = await supabase.storage
    .from(CSV_BUCKET)
    .remove([from]);
  if (rmErr) {
    // Copy succeeded; leftover inbox blob will be cleaned by the 30d TTL.
    // eslint-disable-next-line no-console
    console.warn(
      `[storage] inbox remove failed (will TTL-expire): ${rmErr.message}`,
    );
  }
  return fullRef;
}

/**
 * Dev-only: writes raw bytes to the inbox local path. Used by the
 * /api/_local-upload route handler to mimic a Supabase signed PUT.
 */
export async function writeInboxLocal(
  auditId: string,
  bytes: Uint8Array,
): Promise<void> {
  const path = inboxPathFor(auditId);
  const localPath = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, path);
  await mkdir(dirname(localPath), { recursive: true });
  await writeFile(localPath, bytes);
}

/**
 * Dev-only cleanup hook in case a test wants to ensure no leftover inbox.
 */
export async function removeInboxLocal(auditId: string): Promise<void> {
  const localPath = join(LOCAL_STORAGE_ROOT, CSV_BUCKET, inboxPathFor(auditId));
  await unlink(localPath).catch(() => undefined);
}
