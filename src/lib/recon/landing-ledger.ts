// Pure shaping logic for the landing-page "Recent findings" ledger.
//
// The panel shows ONE real audit at a time (rows + a TRUE per-audit total),
// rotating through the few content-distinct real audits. This replaces the old
// flat global feed whose "Total at risk" summed findings across unrelated
// accounts — an incoherent number that read as synthetic. Here every emitted
// audit is internally consistent: the total equals the sum of the rows shown.
//
// Kept framework-free (no DB/Next imports) so the route stays thin and this is
// unit-testable in isolation (colocated `landing-ledger.test.ts`).

import type { DriftCategory } from "@/lib/types/brand";
import { landingLabel } from "@/lib/recon/landing-labels";

/** One finding as it arrives from `drift_findings` (already $-impact > 0 and
 *  with a non-null stripe object id — the route's WHERE guarantees both, and we
 *  defensively re-check). */
export interface RawFinding {
  auditRunId: string;
  workspaceId: string;
  category: DriftCategory;
  stripeObjectId: string;
  dollarImpactCents: number;
  createdAt: Date;
}

export interface LedgerRow {
  amount: string;
  type: string;
  meta: string;
}

export interface LedgerAudit {
  count: number;
  totalAtRisk: string;
  age: string;
  findings: LedgerRow[];
}

export interface BuildOptions {
  /** Max audits in the rotation pool (payload cap). */
  maxAudits?: number;
  /** Rows emitted per audit (the component shows a 6-row window). */
  rowsPerAudit?: number;
  /** Prefer audits with at least this many $-findings so the panel reads full. */
  minFindings?: number;
}

const DAY_MIN = 1440;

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
export function maskStripeId(id: string): string {
  const sep = id.indexOf("_");
  if (sep === -1 || sep >= id.length - 1) {
    return id.length <= 8 ? id : `${id.slice(0, 4)}••••${id.slice(-4)}`;
  }
  const prefix = id.slice(0, sep + 1); // includes the underscore, e.g. "cus_"
  const body = id.slice(sep + 1);
  if (body.length <= 8) return `${prefix}${body}`;
  return `${prefix}${body.slice(0, 4)}••••${body.slice(-4)}`;
}

export function formatAge(createdAt: Date, now: number): string {
  const minutesAgo = Math.floor((now - createdAt.getTime()) / 60_000);
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < DAY_MIN) return `${Math.floor(minutesAgo / 60)}h ago`;
  if (minutesAgo < 2 * DAY_MIN) return "yesterday";
  return `${Math.floor(minutesAgo / DAY_MIN)}d ago`;
}

/**
 * Round-robin the findings by category so the visible window alternates leak
 * types (ghost / past-due / ghost / past-due …) instead of stacking six
 * identical "ghost customer" rows — the single biggest "this looks templated"
 * tell within an audit. Categories are taken in order of their largest finding;
 * within a category, largest dollar first.
 */
function diversityOrder(items: ReadonlyArray<RawFinding>): RawFinding[] {
  const byCat = new Map<DriftCategory, RawFinding[]>();
  for (const f of items) {
    const arr = byCat.get(f.category);
    if (arr) arr.push(f);
    else byCat.set(f.category, [f]);
  }
  for (const arr of byCat.values()) {
    arr.sort((a, b) => b.dollarImpactCents - a.dollarImpactCents);
  }
  const maxOf = (c: DriftCategory): number => {
    const arr = byCat.get(c);
    return arr && arr.length > 0 ? arr[0]!.dollarImpactCents : 0;
  };
  const cats = [...byCat.keys()].sort((a, b) => maxOf(b) - maxOf(a));
  const out: RawFinding[] = [];
  for (let round = 0; ; round++) {
    let added = false;
    for (const c of cats) {
      const item = byCat.get(c)?.[round];
      if (item) {
        out.push(item);
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

interface AuditAgg {
  auditRunId: string;
  workspaceId: string;
  createdAt: Date;
  findings: RawFinding[];
  totalCents: number;
  categories: Set<DriftCategory>;
}

/**
 * Group raw findings into rotation-ready audits.
 *
 * 1. Group by `auditRunId`; dedupe findings within an audit by
 *    `(category, stripeObjectId)` (locked rollup rule #8) — newest kept, since
 *    rows are expected newest-first.
 * 2. Collapse re-runs: identical content from one workspace
 *    (`workspaceId | total | count | categories`) maps to a single audit, newest
 *    kept — otherwise re-running the same demo CSV would fill the rotation with
 *    duplicates.
 * 3. Rank by category-variety (more leak types → less repetitive), then size,
 *    then recency; prefer audits with ≥ `minFindings` rows, falling back so the
 *    panel never goes empty on thin data.
 */
export function buildAuditLedger(
  rows: ReadonlyArray<RawFinding>,
  now: number,
  opts: BuildOptions = {},
): LedgerAudit[] {
  // Default to surfacing ALL distinct real audits (re-runs already collapsed
  // below) — the panel's credibility is "look how many real audits we've run,"
  // so we don't gate them behind a finding-count threshold. maxAudits is just a
  // payload cap well above today's volume.
  const maxAudits = opts.maxAudits ?? 24;
  // Emit the whole audit (capped) so the panel can scroll through every finding,
  // not just a top-N window. 50 covers any realistic audit while bounding the
  // payload; the header still reports the true (uncapped) count.
  const rowsPerAudit = opts.rowsPerAudit ?? 50;
  const minFindings = opts.minFindings ?? 1;

  // 1. group + within-audit dedupe
  const groups = new Map<string, { workspaceId: string; createdAt: Date; byKey: Map<string, RawFinding> }>();
  for (const r of rows) {
    if (!r.stripeObjectId || r.dollarImpactCents <= 0) continue;
    let g = groups.get(r.auditRunId);
    if (!g) {
      g = { workspaceId: r.workspaceId, createdAt: r.createdAt, byKey: new Map() };
      groups.set(r.auditRunId, g);
    }
    if (r.createdAt.getTime() > g.createdAt.getTime()) g.createdAt = r.createdAt;
    const key = `${r.category}:${r.stripeObjectId}`;
    if (!g.byKey.has(key)) g.byKey.set(key, r);
  }

  const aggs: AuditAgg[] = [];
  for (const [auditRunId, g] of groups) {
    const findings = [...g.byKey.values()];
    aggs.push({
      auditRunId,
      workspaceId: g.workspaceId,
      createdAt: g.createdAt,
      findings,
      totalCents: findings.reduce((acc, f) => acc + f.dollarImpactCents, 0),
      categories: new Set(findings.map((f) => f.category)),
    });
  }

  // 2. collapse re-runs by CONTENT, newest kept. The signature is the finding
  //    fingerprint (sorted category:cents), NOT workspace-scoped — the same demo
  //    CSV re-run under many different test keys produces content-identical
  //    audits in different workspaces, and showing all of them would fill the
  //    rotation with visually identical panels (the exact "looks mocked" problem
  //    this feature exists to fix). Two genuinely different customers sharing an
  //    identical finding fingerprint is vanishingly unlikely.
  aggs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const seen = new Set<string>();
  const distinct: AuditAgg[] = [];
  for (const a of aggs) {
    const fingerprint = a.findings
      .map((f) => `${f.category}:${f.dollarImpactCents}`)
      .sort()
      .join(",");
    const sig = `${a.totalCents}|${a.findings.length}|${fingerprint}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    distinct.push(a);
  }

  // 3. filter + rank
  let pool = distinct.filter((a) => a.findings.length >= minFindings);
  if (pool.length === 0) pool = distinct.filter((a) => a.findings.length >= 1);
  pool.sort(
    (a, b) =>
      b.categories.size - a.categories.size ||
      b.findings.length - a.findings.length ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  pool = pool.slice(0, maxAudits);

  return pool.map((a) => ({
    count: a.findings.length,
    totalAtRisk: formatAmount(a.totalCents),
    age: formatAge(a.createdAt, now),
    findings: diversityOrder(a.findings)
      .slice(0, rowsPerAudit)
      .map((f) => ({
        amount: formatAmount(f.dollarImpactCents),
        type: landingLabel(f.category),
        meta: maskStripeId(f.stripeObjectId),
      })),
  }));
}
