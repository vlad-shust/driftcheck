// Public read-only endpoint that backs the landing-page "Recent findings"
// ledger. Reads REAL findings from `drift_findings` — the direct postgres
// connection bypasses RLS, so this app path is unaffected. Only findings with
// a non-zero dollar impact are surfaced: $0 detections (D1/D2 webhook noise)
// would make a "money at risk" ledger read as broken.
//
// Shape: instead of a flat global feed, findings are grouped into individual
// real audits (see `buildAuditLedger`). The panel rotates through them one at a
// time so each row set + its "at risk" total belong to a SINGLE account and
// cohere — the old cross-audit sum read as synthetic. Stripe object ids are
// masked before they leave the server.

import { NextResponse } from "next/server";
import { and, desc, gt, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { driftFindings } from "@/lib/db/schema";
import { buildAuditLedger, type RawFinding } from "@/lib/recon/landing-ledger";

export const runtime = "nodejs";
// Freshness is controlled via Cache-Control below; a fully static page would
// look frozen, so we want at least minute-level rotation.
export const dynamic = "force-dynamic";

// Scan a generous recent window so several distinct audits are captured before
// grouping/dedupe. Comfortably larger than the handful of audits we surface.
const SCAN_LIMIT = 1500;

export async function GET(): Promise<NextResponse> {
  const db = getDb();
  const rows = await db
    .select({
      auditRunId: driftFindings.auditRunId,
      workspaceId: driftFindings.workspaceId,
      category: driftFindings.category,
      stripeObjectId: driftFindings.stripeObjectId,
      dollarImpactCents: driftFindings.dollarImpactCents,
      createdAt: driftFindings.createdAt,
    })
    .from(driftFindings)
    .where(
      and(
        gt(driftFindings.dollarImpactCents, 0),
        isNotNull(driftFindings.stripeObjectId),
      ),
    )
    .orderBy(desc(driftFindings.createdAt))
    .limit(SCAN_LIMIT);

  const raw: RawFinding[] = rows.flatMap((r) =>
    r.stripeObjectId === null
      ? []
      : [
          {
            auditRunId: r.auditRunId,
            workspaceId: r.workspaceId,
            category: r.category,
            stripeObjectId: r.stripeObjectId,
            dollarImpactCents: r.dollarImpactCents,
            createdAt: r.createdAt,
          },
        ],
  );

  const audits = buildAuditLedger(raw, Date.now());

  return NextResponse.json(audits, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
