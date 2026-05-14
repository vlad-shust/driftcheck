// Dev-only echo route that mimics a Supabase signed PUT URL. When
// SUPABASE_URL is unset, getCsvSignedUploadUrl returns a "local://"-style URL
// pointing at this handler. The route accepts a POST of raw bytes and writes
// them to .local-storage/csv-uploads/{path}. Returns 404 in production so a
// misconfigured prod deploy can never accept anonymous uploads.

import { NextRequest } from "next/server";
import { writeInboxLocal } from "@/lib/storage/csv-signed-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  // Belt-and-suspenders: NODE_ENV=production blocks the obvious case;
  // VERCEL=1 catches preview/development envs that still run on Vercel
  // infrastructure where this route must never accept anonymous uploads.
  if (process.env["NODE_ENV"] === "production" || process.env["VERCEL"]) {
    return new Response("not found", { status: 404 });
  }
  const path = req.nextUrl.searchParams.get("path") ?? "";
  const match = /^inbox\/([0-9a-f-]{36})\.csv\.enc$/i.exec(path);
  if (!match || !match[1]) {
    return Response.json(
      { error: { code: "bad_request", detail: "invalid path" } },
      { status: 400 },
    );
  }
  const auditId = match[1];
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength === 0) {
    return Response.json(
      { error: { code: "bad_request", detail: "empty body" } },
      { status: 400 },
    );
  }
  await writeInboxLocal(auditId, buf);
  return Response.json({ ok: true, path });
}
