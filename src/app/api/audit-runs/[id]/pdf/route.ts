// src/app/api/audit-runs/[id]/pdf/route.ts — PDF download redirect.
//
// The polling endpoint used to hand the client a pre-minted signed URL, but
// those expire (short TTL) while the completed results page sits open with
// polling stopped — clicking Download then hit Supabase's
// `InvalidJWT: "exp" claim timestamp check failed`. This route mints a FRESH
// signed URL on every click and 302s to it, so the download link never goes
// stale. The TTL only has to outlive the redirect + start of the download.

import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { auditRuns } from "@/lib/db/schema";
import { AuditRunId } from "@/lib/types/brand";
import { getPdfSignedUrl } from "@/lib/storage/pdf";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Just long enough for the browser to follow the redirect and begin the
// download. Re-minted on every click, so it never needs to be long-lived.
const DOWNLOAD_SIGNED_URL_TTL_SECONDS = 2 * 60;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params;

  // Same authorization model as the poll endpoint: UUIDv4 unguessability.
  if (!UUID_RE.test(id)) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  const db = getDb();
  const rows = await db
    .select({ pdfBlobRef: auditRuns.pdfBlobRef })
    .from(auditRuns)
    .where(eq(auditRuns.id, AuditRunId(id)))
    .limit(1);

  const row = rows[0];
  if (!row || row.pdfBlobRef === null) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  let signedUrl: string | null;
  try {
    signedUrl = await getPdfSignedUrl(
      row.pdfBlobRef,
      DOWNLOAD_SIGNED_URL_TTL_SECONDS,
    );
  } catch (err) {
    console.warn(
      "[audit-runs/pdf] getPdfSignedUrl failed",
      loggerSafe({ id, error: describeError(err) }),
    );
    return Response.json(
      { error: { code: "signed_url_failed" } },
      { status: 502 },
    );
  }

  // Local-fallback dev mode (no Supabase configured) returns null.
  if (signedUrl === null) {
    return Response.json(
      { error: { code: "no_signed_url_store" } },
      { status: 501 },
    );
  }

  // 302 + no-store: the URL is single-use-ish and changes every click, so it
  // must never be cached by the browser or an intermediary.
  return new Response(null, {
    status: 302,
    headers: { Location: signedUrl, "Cache-Control": "no-store" },
  });
}
