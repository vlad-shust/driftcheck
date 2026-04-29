// scripts/gen-fixture-csv.ts
//
// Deterministic generator for tests/fixtures/sample-app-db.csv — 200 rows
// of generic valid data. No drift seeding (drift fixtures are D2 work).
//
// Run: `npx tsx scripts/gen-fixture-csv.ts > tests/fixtures/sample-app-db.csv`

const PLANS = ["starter", "pro", "scale", "enterprise"] as const;
const STATUSES = ["active", "trialing", "past_due", "canceled", "paused"] as const;

function pad(n: number, w: number): string {
  return n.toString().padStart(w, "0");
}

function pickByIndex<T>(items: readonly T[], i: number): T {
  // items is non-empty; i % length is in range; assert with `as` after bounds.
  const v = items[i % items.length];
  if (v === undefined) throw new Error("unreachable: empty item array");
  return v;
}

function gen(): string {
  const lines: string[] = [
    "external_customer_id,email,plan_code,status,current_period_end,created_at,is_trial,mrr_cents",
  ];
  // Stable date base so the file is deterministic across runs.
  const baseCreated = Date.parse("2025-01-01T00:00:00Z");
  const basePeriodEnd = Date.parse("2026-05-15T00:00:00Z");
  for (let i = 1; i <= 200; i++) {
    const id = `cust_internal_${pad(i, 4)}`;
    const email = `user${pad(i, 4)}@example-${pad(i % 25, 2)}.com`;
    const plan = pickByIndex(PLANS, i);
    const status = pickByIndex(STATUSES, i + 2);
    const periodEnd = new Date(basePeriodEnd + i * 24 * 60 * 60 * 1000)
      .toISOString();
    const createdAt = new Date(baseCreated + i * 6 * 60 * 60 * 1000)
      .toISOString();
    const isTrial = status === "trialing" ? "true" : "false";
    const mrr = (1900 + (i % 4) * 1000).toString(); // 1900..4900 cents
    lines.push(
      [id, email, plan, status, periodEnd, createdAt, isTrial, mrr].join(","),
    );
  }
  return lines.join("\n") + "\n";
}

process.stdout.write(gen());
