// src/app/api/audit-runs/[id]/route.ts — polling endpoint for the
// post-submit audit-status page. Returns counts + status only; no PII.

import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { auditRuns } from "@/lib/db/schema";
import { AuditRunId } from "@/lib/types/brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params;

  // Reject anything that isn't a UUID before hitting the DB. Authorization
  // here rests on UUIDv4 unguessability — no other workspace can land on a
  // run id they don't own. Magic-link auth (V1.5) tightens this further.
  if (!UUID_RE.test(id)) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  const db = getDb();
  const rows = await db
    .select({
      status: auditRuns.status,
      findingsCount: auditRuns.findingsCount,
      totalLeakageCents: auditRuns.totalLeakageCents,
      pdfBlobRef: auditRuns.pdfBlobRef,
      partialErrors: auditRuns.partialErrors,
      errorMessage: auditRuns.errorMessage,
      createdAt: auditRuns.createdAt,
    })
    .from(auditRuns)
    .where(eq(auditRuns.id, AuditRunId(id)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  }

  // Cache-Control: never cache. The polling client expects a fresh read each
  // tick; an intermediate cache would freeze the status at "running".
  return Response.json(
    {
      status: row.status,
      findingsCount: row.findingsCount,
      totalLeakageCents: row.totalLeakageCents,
      hasPdf: row.pdfBlobRef !== null,
      partialErrors: row.partialErrors,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
