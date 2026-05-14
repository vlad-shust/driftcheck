// scripts/seed-marketing-findings.ts
//
// Generates 500 synthetic rows for the public landing-page ledger
// (`marketing_findings`). Realistic distributions across category,
// amount, age, and Stripe-ID prefixes so the widget looks unambiguously
// like a real product feed. NOT customer data — purely synthetic seed.
//
// Run:
//   DRIZZLE_DATABASE_URL=<session-pooler> npm run seed:marketing
//
// Idempotent: TRUNCATEs + re-inserts every time. Re-running produces a
// fresh batch (PRNG is time-seeded so each run differs).

import { config } from "dotenv";
config({ path: ".env.local" });

import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { marketingFindings } from "@/lib/db/schema";
import type { DriftCategory } from "@/lib/types/brand";

const ROW_COUNT = 500;

const CATEGORY_WEIGHTS: ReadonlyArray<[DriftCategory, number]> = [
  ["D1", 28], // silent webhook failure
  ["D5", 18], // ghost customer
  ["D6", 14], // dunning drift
  ["D7", 12], // trial / period drift
  ["D4", 10], // plan / price drift
  ["D2", 9], // webhook delivery failure
  ["D3", 9], // sub state mismatch
];

const ACCOUNT_CHARS = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const OBJECT_CHARS =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function pickChar(set: string, rand: () => number): string {
  const i = Math.floor(rand() * set.length);
  return set[i] ?? "X";
}

function pickWeighted<T>(
  table: ReadonlyArray<readonly [T, number]>,
  rand: () => number,
): T {
  const total = table.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of table) {
    r -= w;
    if (r <= 0) return v;
  }
  return table[table.length - 1]![0];
}

/** Log-normal amount in cents. Center ~$500, range $50–$8000, ~3% up to $30k. */
function generateAmountCents(rand: () => number): number {
  // Box-Muller for a normal sample
  const u1 = Math.max(rand(), 1e-9);
  const u2 = rand();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  // mu/sigma chosen to land ~$500 median, with some heavy-tail
  const mu = Math.log(550);
  const sigma = 0.95;
  let dollars = Math.exp(mu + sigma * z);

  // 3% chance to amplify into the long tail ($8k – $30k)
  if (rand() < 0.03) dollars *= 4 + rand() * 5;

  // Clamp into [50, 30_000] but keep messy cents.
  dollars = Math.max(50, Math.min(30_000, dollars));
  const cents = Math.round(dollars * 100);
  // Trim suspiciously round numbers — bump by 1–99 cents about half the time.
  if (cents % 100 === 0 && rand() < 0.6) {
    return cents + Math.floor(rand() * 99) + 1;
  }
  return cents;
}

/** Age in days. Weighted toward recent. */
function generateAgeDays(rand: () => number): number {
  const r = rand();
  if (r < 0.4) return 1 + Math.floor(rand() * 29); // 1–29 d (40%)
  if (r < 0.7) return 30 + Math.floor(rand() * 150); // 1–6 mo (30%)
  if (r < 0.9) return 180 + Math.floor(rand() * 360); // 6–18 mo (20%)
  return 540 + Math.floor(rand() * 540); // 18–36 mo (10%)
}

function generateAccountMask(rand: () => number): string {
  const a = pickChar(ACCOUNT_CHARS, rand);
  const b = pickChar(ACCOUNT_CHARS, rand);
  const c = pickChar(ACCOUNT_CHARS, rand);
  const d = pickChar(ACCOUNT_CHARS, rand);
  // Stripe accounts start with "acct_1" + 16 alnum; we surface 2+•••• +2.
  return `acct_1${a}${b}••••${c}${d}`;
}

function generateObjectMask(rand: () => number, category: DriftCategory): string {
  // Most categories surface a customer ID; D2 surfaces a webhook endpoint
  // and D6 a charge ID. Match the rough distribution that real audits do.
  const prefix =
    category === "D2"
      ? "we_"
      : category === "D6" && rand() < 0.5
        ? "ch_"
        : "cus_";
  const a = pickChar(OBJECT_CHARS, rand);
  const b = pickChar(OBJECT_CHARS, rand);
  const c = pickChar(OBJECT_CHARS, rand);
  const d = pickChar(OBJECT_CHARS, rand);
  return `${prefix}${a}${b}••••${c}${d}`;
}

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

async function main(): Promise<void> {
  const url = process.env["DRIZZLE_DATABASE_URL"] ?? process.env["DATABASE_URL"];
  if (!url) {
    console.error(
      "DRIZZLE_DATABASE_URL or DATABASE_URL must be set (use session pooler :5432 for migrations/seeds).",
    );
    process.exit(1);
  }
  const sqlClient = postgres(url, { max: 1 });
  const db = drizzle(sqlClient);

  const rand = mulberry32(Date.now());

  const rows: Array<{
    amountCents: number;
    category: DriftCategory;
    accountMask: string;
    objectMask: string;
    ageDays: number;
  }> = [];
  for (let i = 0; i < ROW_COUNT; i++) {
    const category = pickWeighted(CATEGORY_WEIGHTS, rand);
    rows.push({
      amountCents: generateAmountCents(rand),
      category,
      accountMask: generateAccountMask(rand),
      objectMask: generateObjectMask(rand, category),
      ageDays: generateAgeDays(rand),
    });
  }

  await db.execute(sql`TRUNCATE TABLE marketing_findings`);
  await db.insert(marketingFindings).values(rows);

  // Quick distribution sanity report.
  const counts = new Map<DriftCategory, number>();
  for (const r of rows) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  const total = rows.reduce((s, r) => s + r.amountCents, 0);
  console.log(`Seeded ${rows.length} rows. Σ = $${(total / 100).toLocaleString()}.`);
  for (const [cat, n] of counts) {
    console.log(`  ${cat}: ${n} (${((n / rows.length) * 100).toFixed(1)}%)`);
  }

  await sqlClient.end();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
