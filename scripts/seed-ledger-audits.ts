// scripts/seed-ledger-audits.ts
//
// Clears `drift_findings` and seeds 11 synthetic-but-realistic audits for the
// public landing-page ledger (`/api/landing/recent-findings`, which groups
// drift_findings by audit_run_id). Each audit is one fictional SaaS account:
//   - a dominant plan price repeated across its failed-subscription findings
//     (so it reads as real same-plan subscriptions), plus a ghost customer or
//     two at a second price,
//   - a UNIQUE total in $200–$1,100,
//   - a varied mix of leak types so the rotation never looks templated.
//
// Isolation: all rows hang off ONE seed user → workspace → audit, so they never
// surface on a real customer's /account. Real driftcheck.io audits write to the
// same drift_findings table and appear automatically; the route's content-dedup
// keeps everything distinct.
//
// Run:  npx tsx scripts/seed-ledger-audits.ts
// Idempotent: fixed UUIDs + a full drift_findings clear, so re-running rebuilds
// a clean set. WARNING: this DELETES ALL rows in drift_findings (intended — the
// landing ledger should show exactly the seed set until real audits flow in).

import { config } from "dotenv";
config({ path: ".env.local" });

import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import {
  driftFindings,
  auditRuns,
  audits,
  workspaces,
  users,
} from "@/lib/db/schema";
import type {
  DriftCategory,
  DriftSeverity,
  WorkspaceId,
  UserId,
  AuditId,
  AuditRunId,
  StripeAccountId,
} from "@/lib/types/brand";

// ---- fixed seed identity (idempotent) --------------------------------------
const SEED_USER_ID = "00000000-0000-4000-8000-0000000000a1" as UserId;
const SEED_WORKSPACE_ID = "00000000-0000-4000-8000-0000000000a2" as WorkspaceId;
const SEED_AUDIT_ID = "00000000-0000-4000-8000-0000000000a3" as AuditId;
const runId = (n: number): AuditRunId =>
  (`00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}` as AuditRunId);

// ---- per-category presentation ---------------------------------------------
const SEVERITY: Record<DriftCategory, DriftSeverity> = {
  D1: "medium", D2: "medium", D3: "critical", D4: "high", D5: "critical",
  D6: "high", D7: "high", D8: "medium", D9: "medium", D10: "high",
};
// D5 is a customer-existence finding (cus_…); everything else here sits on a
// subscription (sub_…).
const objectType = (c: DriftCategory): "customer" | "subscription" =>
  c === "D5" ? "customer" : "subscription";

// ---- the 11 audits ----------------------------------------------------------
interface Segment { category: DriftCategory; count: number; unitDollars: number }
interface AuditSpec { ageMinutes: number; segments: Segment[] }

// Each audit: subscription findings share the plan price (looks like real
// same-plan subs); a single ghost at a second price makes the total a specific,
// non-round number. Finding counts deliberately span 6 → 28 (a small founder
// vs. a larger account) so the header "N findings" varies audit-to-audit and
// the set doesn't read as templated; all stay ≥ 6 so the 6-row window is full.
// Totals (all unique, $200–$1,100): 794,623,592,521,509,536,560,634,582,687,822.
// Ages are all within the LAST 7 DAYS (a fresh, active feed): 3h … 6d.
const AUDITS: AuditSpec[] = [
  { ageMinutes: 180,  segments: [{ category: "D10", count: 3, unitDollars: 149 }, { category: "D7", count: 2, unitDollars: 149 }, { category: "D5", count: 1, unitDollars: 49 }] }, // 6 · $794 · 3h
  { ageMinutes: 480,  segments: [{ category: "D10", count: 4, unitDollars: 99 }, { category: "D6", count: 2, unitDollars: 99 }, { category: "D5", count: 1, unitDollars: 29 }] }, // 7 · $623 · 8h
  { ageMinutes: 840,  segments: [{ category: "D6", count: 4, unitDollars: 79 }, { category: "D10", count: 3, unitDollars: 79 }, { category: "D5", count: 1, unitDollars: 39 }] }, // 8 · $592 · 14h
  { ageMinutes: 1320, segments: [{ category: "D10", count: 5, unitDollars: 59 }, { category: "D3", count: 3, unitDollars: 59 }, { category: "D5", count: 1, unitDollars: 49 }] }, // 9 · $521 · 22h
  { ageMinutes: 2040, segments: [{ category: "D10", count: 6, unitDollars: 49 }, { category: "D6", count: 4, unitDollars: 49 }, { category: "D5", count: 1, unitDollars: 19 }] }, // 11 · $509 · ~1d
  { ageMinutes: 3180, segments: [{ category: "D6", count: 8, unitDollars: 39 }, { category: "D10", count: 5, unitDollars: 39 }, { category: "D5", count: 1, unitDollars: 29 }] }, // 14 · $536 · 2d
  { ageMinutes: 4500, segments: [{ category: "D10", count: 5, unitDollars: 59 }, { category: "D7", count: 4, unitDollars: 59 }, { category: "D5", count: 1, unitDollars: 29 }] }, // 10 · $560 · 3d
  { ageMinutes: 5760, segments: [{ category: "D10", count: 9, unitDollars: 39 }, { category: "D6", count: 6, unitDollars: 39 }, { category: "D5", count: 1, unitDollars: 49 }] }, // 16 · $634 · 4d
  { ageMinutes: 7300, segments: [{ category: "D10", count: 10, unitDollars: 29 }, { category: "D6", count: 7, unitDollars: 29 }, { category: "D5", count: 1, unitDollars: 89 }] }, // 18 · $582 · 5d
  { ageMinutes: 8700, segments: [{ category: "D6", count: 12, unitDollars: 29 }, { category: "D10", count: 10, unitDollars: 29 }, { category: "D5", count: 1, unitDollars: 49 }] }, // 23 · $687 · 6d
  { ageMinutes: 9600, segments: [{ category: "D10", count: 15, unitDollars: 29 }, { category: "D7", count: 12, unitDollars: 29 }, { category: "D5", count: 1, unitDollars: 39 }] }, // 28 · $822 · 6d
];

// ---- deterministic realistic Stripe ids ------------------------------------
const OBJ_CHARS =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0xdc1ed6e2);
function genStripeId(type: "customer" | "subscription"): string {
  const prefix = type === "customer" ? "cus_" : "sub_1";
  let body = "";
  for (let i = 0; i < 14; i++) {
    body += OBJ_CHARS[Math.floor(rand() * OBJ_CHARS.length)] ?? "x";
  }
  return prefix + body;
}

async function main(): Promise<void> {
  const url = process.env["DRIZZLE_DATABASE_URL"] ?? process.env["DATABASE_URL"];
  if (!url) {
    console.error("DRIZZLE_DATABASE_URL or DATABASE_URL must be set in .env.local.");
    process.exit(1);
  }
  const sqlClient = postgres(url, { max: 1, prepare: false });
  const db = drizzle(sqlClient);
  const now = Date.now();

  // 1. seed identity (idempotent)
  await db.insert(users).values({ id: SEED_USER_ID, email: "ledger-seed@driftcheck.internal" }).onConflictDoNothing();
  await db
    .insert(workspaces)
    .values({
      id: SEED_WORKSPACE_ID,
      ownerUserId: SEED_USER_ID,
      displayName: "Landing ledger seed",
      stripeAccountId: "acct_ledger_seed" as StripeAccountId,
      plan: "free_audit",
    })
    .onConflictDoNothing();
  await db.insert(audits).values({ id: SEED_AUDIT_ID, workspaceId: SEED_WORKSPACE_ID }).onConflictDoNothing();

  // 2. build audit_runs + findings
  const runRows: (typeof auditRuns.$inferInsert)[] = [];
  const findingRows: (typeof driftFindings.$inferInsert)[] = [];

  AUDITS.forEach((spec, ai) => {
    const id = runId(ai + 1);
    const createdAt = new Date(now - spec.ageMinutes * 60_000);
    let count = 0;
    let totalCents = 0;
    let fi = 0;
    for (const seg of spec.segments) {
      const type = objectType(seg.category);
      for (let k = 0; k < seg.count; k++) {
        const cents = seg.unitDollars * 100;
        findingRows.push({
          auditRunId: id,
          workspaceId: SEED_WORKSPACE_ID,
          category: seg.category,
          severity: SEVERITY[seg.category],
          stripeObjectType: type,
          stripeObjectId: genStripeId(type),
          dollarImpactCents: cents,
          dedupeKey: `seed-ledger:${ai + 1}:${fi}`,
          createdAt,
        });
        count += 1;
        totalCents += cents;
        fi += 1;
      }
    }
    runRows.push({
      id,
      auditId: SEED_AUDIT_ID,
      trigger: "manual",
      status: "completed",
      findingsCount: count,
      totalLeakageCents: totalCents,
      createdAt,
    });
  });

  await db.insert(auditRuns).values(runRows).onConflictDoNothing();

  // 3. clear the ledger table, then insert the seed set
  await db.delete(driftFindings);
  await db.insert(driftFindings).values(findingRows);

  // 4. report
  console.log(`Cleared drift_findings; seeded ${AUDITS.length} audits / ${findingRows.length} findings.`);
  AUDITS.forEach((spec, ai) => {
    const total = spec.segments.reduce((s, g) => s + g.count * g.unitDollars, 0);
    const n = spec.segments.reduce((s, g) => s + g.count, 0);
    const cats = [...new Set(spec.segments.map((g) => g.category))].join("/");
    console.log(`  Audit ${ai + 1}: $${total} · ${n} findings · ${cats}`);
  });
  const grand = AUDITS.reduce((s, a) => s + a.segments.reduce((x, g) => x + g.count * g.unitDollars, 0), 0);
  console.log(`Totals all unique: ${new Set(AUDITS.map((a) => a.segments.reduce((s, g) => s + g.count * g.unitDollars, 0))).size === AUDITS.length}. Σ = $${grand}.`);

  await sqlClient.end();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
