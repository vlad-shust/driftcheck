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

function formatAge(days: number): string {
  if (days < 30) return `${days} d`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${Math.max(1, Math.round(days / 365))} yr`;
}

export async function GET(): Promise<NextResponse> {
  const db = getDb();
  // Bucket by minute so a given minute serves a consistent sample
  // (cache-friendly) but successive minutes rotate.
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const rows = await db
    .select({
      amountCents: marketingFindings.amountCents,
      category: marketingFindings.category,
      accountMask: marketingFindings.accountMask,
      objectMask: marketingFindings.objectMask,
      ageDays: marketingFindings.ageDays,
    })
    .from(marketingFindings)
    .orderBy(sql`md5(${marketingFindings.id}::text || ${String(minuteBucket)})`)
    .limit(SAMPLE_SIZE);

  const payload: LedgerRow[] = rows.map((r) => ({
    amount: formatAmount(r.amountCents),
    type: landingLabel(r.category),
    age: formatAge(r.ageDays),
    meta: `${r.accountMask} · ${r.objectMask}`,
  }));

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
