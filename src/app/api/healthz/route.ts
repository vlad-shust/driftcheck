// src/app/api/healthz/route.ts

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ ok: true, ts: new Date().toISOString() });
}
