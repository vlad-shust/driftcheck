// Public read-only endpoint that backs the landing-page "Recent findings"
// ledger. Reads REAL findings from `drift_findings` — the direct postgres
// connection bypasses RLS, so this app path is unaffected. Only findings with
// a non-zero dollar impact are surfaced: $0 detections (D1/D2 webhook noise)
// would make a "money at risk" ledger read as broken. Stripe object IDs are
// masked before they leave the server.

import { NextResponse } from "next/server";
import { and, desc, gt, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { driftFindings } from "@/lib/db/schema";
import { landingLabel } from "@/lib/recon/landing-labels";

export const runtime = "nodejs";
// Freshness is controlled via Cache-Control below; a fully static page would
// look frozen, so we want at least minute-level rotation.
export const dynamic = "force-dynamic";

// Upper bound on rows returned. The real pool is currently far smaller; this
// just caps the payload if audit volume grows.
const SAMPLE_SIZE = 50;
// Pull a bounded recent window to dedupe in-process. Comfortably larger than
// SAMPLE_SIZE so dedupe never starves the visible slice.
const SCAN_LIMIT = 500;
const DAY_MIN = 1440;

interface LedgerRow {
  amount: string;
  type: string;
  age: string;
  meta: string;
}

function formatAmount(cents: number): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * "cus_UT2UkGqXMohPV2" → "cus_UT2U••••hPV2". Keeps the type prefix plus enough
 * entropy on each side so a row reads as a genuine Stripe object — and so two
 * customers created in the same batch (shared leading prefix) stay visibly
 * distinct — without exposing a resolvable id on a public endpoint.
 */
function maskStripeId(id: string): string {
  const sep = id.indexOf("_");
  if (sep === -1 || sep >= id.length - 1) {
    // No recognizable `prefix_` shape — mask the middle generically.
    return id.length <= 8 ? id : `${id.slice(0, 4)}••••${id.slice(-4)}`;
  }
  const prefix = id.slice(0, sep + 1); // includes the underscore, e.g. "cus_"
  const body = id.slice(sep + 1);
  if (body.length <= 8) return `${prefix}${body}`;
  return `${prefix}${body.slice(0, 4)}••••${body.slice(-4)}`;
}

function formatAge(createdAt: Date, now: number): string {
  const minutesAgo = Math.floor((now - createdAt.getTime()) / 60_000);
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < DAY_MIN) return `${Math.floor(minutesAgo / 60)}h ago`;
  if (minutesAgo < 2 * DAY_MIN) return "yesterday";
  return `${Math.floor(minutesAgo / DAY_MIN)}d ago`;
}

export async function GET(): Promise<NextResponse> {
  const db = getDb();
  const rows = await db
    .select({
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

  // Dedupe across re-runs of the same audit by (category, stripeObjectId),
  // keeping the newest occurrence — per locked rollup decision #8. Rows arrive
  // newest-first, so the first sighting of each key is the one we keep.
  const now = Date.now();
  const seen = new Set<string>();
  const payload: LedgerRow[] = [];
  for (const r of rows) {
    if (r.stripeObjectId === null) continue;
    const key = `${r.category}:${r.stripeObjectId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    payload.push({
      amount: formatAmount(r.dollarImpactCents),
      type: landingLabel(r.category),
      age: formatAge(r.createdAt, now),
      meta: maskStripeId(r.stripeObjectId),
    });
    if (payload.length >= SAMPLE_SIZE) break;
  }

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
