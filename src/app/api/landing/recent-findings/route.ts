// Public read-only endpoint that backs the landing-page "Recent findings"
// ledger. Reads from the synthetic `marketing_findings` seed table (zero
// customer data). Shape matches the prior hardcoded mock 1:1 so the
// client component is a drop-in fetch.

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { marketingFindings } from "@/lib/db/schema";
import { landingLabel } from "@/lib/recon/landing-labels";

export const runtime = "nodejs";
// We control freshness explicitly via Cache-Control headers; a stale page
// would look "frozen" so we want at least minute-level rotation.
export const dynamic = "force-dynamic";

const SAMPLE_SIZE = 50;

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
 * Hash bytes → uniform float in [0, 1). Stable for a (rowId, minuteBucket) pair.
 */
function hashToUnit(input: string): number {
  // FNV-1a 32-bit — small, deterministic, no crypto dependency.
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Convert to unsigned then to [0, 1).
  return (h >>> 0) / 0x100000000;
}

const DAY_MIN = 1440;

/**
 * "Found N days ago" — spread across the last 7 days so the panel's
 * "last 7 days" claim is honest and reads like a calm new-app cadence
 * (a few hits a day) rather than a flood of activity inside 24h.
 * Mild recency weighting: ~25% today, the rest fanned out day by day.
 */
function discoveryAgeMinutes(rowId: string, minuteBucket: number): number {
  const r = hashToUnit(`${rowId}:${minuteBucket}`);
  // First band lands somewhere in the last 24h; later bands pick a point
  // inside a specific prior day so rows clearly sit on different dates.
  if (r < 0.25) return Math.floor((r / 0.25) * DAY_MIN);
  if (r < 0.45) return DAY_MIN + Math.floor(((r - 0.25) / 0.2) * DAY_MIN);
  if (r < 0.62) return 2 * DAY_MIN + Math.floor(((r - 0.45) / 0.17) * DAY_MIN);
  if (r < 0.76) return 3 * DAY_MIN + Math.floor(((r - 0.62) / 0.14) * DAY_MIN);
  if (r < 0.87) return 4 * DAY_MIN + Math.floor(((r - 0.76) / 0.11) * DAY_MIN);
  if (r < 0.95) return 5 * DAY_MIN + Math.floor(((r - 0.87) / 0.08) * DAY_MIN);
  return 6 * DAY_MIN + Math.floor(((r - 0.95) / 0.05) * DAY_MIN);
}

function formatDiscoveryAge(minutesAgo: number): string {
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < DAY_MIN) return `${Math.floor(minutesAgo / 60)}h ago`;
  if (minutesAgo < 2 * DAY_MIN) return "yesterday";
  return `${Math.floor(minutesAgo / DAY_MIN)}d ago`;
}

export async function GET(): Promise<NextResponse> {
  const db = getDb();
  // Bucket by minute so a given minute serves a consistent sample
  // (cache-friendly) but successive minutes rotate.
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const rows = await db
    .select({
      id: marketingFindings.id,
      amountCents: marketingFindings.amountCents,
      category: marketingFindings.category,
      accountMask: marketingFindings.accountMask,
      objectMask: marketingFindings.objectMask,
    })
    .from(marketingFindings)
    .orderBy(sql`md5(${marketingFindings.id}::text || ${String(minuteBucket)})`)
    .limit(SAMPLE_SIZE);

  // Sort the visible slice by discovery age so the freshest finding sits up
  // top — feels like a real activity feed.
  const decorated = rows
    .map((r) => {
      const ageMin = discoveryAgeMinutes(r.id, minuteBucket);
      return { r, ageMin };
    })
    .sort((a, b) => a.ageMin - b.ageMin);

  const payload: LedgerRow[] = decorated.map(({ r, ageMin }) => ({
    amount: formatAmount(r.amountCents),
    type: landingLabel(r.category),
    age: formatDiscoveryAge(ageMin),
    meta: `${r.accountMask} · ${r.objectMask}`,
  }));

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
