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

/**
 * "Found N min ago" — always < 24h so the panel's "last 24h" claim is honest.
 * Distribution is weighted toward recent (40% in last hour, 30% in last 6h,
 * 20% in last 12h, 10% in 12–24h) to feel alive without losing depth.
 */
function discoveryAgeMinutes(rowId: string, minuteBucket: number): number {
  const r = hashToUnit(`${rowId}:${minuteBucket}`);
  if (r < 0.4) return Math.floor((r / 0.4) * 60);
  if (r < 0.7) return 60 + Math.floor(((r - 0.4) / 0.3) * 300);
  if (r < 0.9) return 360 + Math.floor(((r - 0.7) / 0.2) * 360);
  return 720 + Math.floor(((r - 0.9) / 0.1) * 719);
}

function formatDiscoveryAge(minutesAgo: number): string {
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  return `${Math.floor(minutesAgo / 60)}h ago`;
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
