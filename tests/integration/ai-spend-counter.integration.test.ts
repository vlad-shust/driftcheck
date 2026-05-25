// tests/integration/ai-spend-counter.integration.test.ts
//
// Real-DB integration test for the ai_spend_daily counter. Validates the
// `INSERT … ON CONFLICT (spend_date, kind) DO UPDATE` path that unit tests
// can only mock — catches SQL-shape bugs, column-name typos, and the
// row-level lock that backs the parallel-write atomicity guarantee.
//
// Gating: requires DATABASE_URL set. CI without DB access (or local dev
// without .env.local) skips cleanly via `describe.skipIf`.
//
// Safety: every test uses a unique `test_<uuid>` kind so it cannot
// collide with production buckets (kind = "suggest_mapping"). All test
// rows are deleted in afterAll, plus in finally blocks per-test so a
// failing assertion still cleans up.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db/client";
import { aiSpendDaily } from "@/lib/db/schema";
import {
  __unsafeAiSpendKindForTests,
  defaultSpendCeilingDeps,
  todayUtcDate,
} from "@/lib/ai/spend-ceiling";

const HAS_DB = !!process.env["DATABASE_URL"];

// Track every kind we touch so afterAll can sweep them, even if a test
// throws before its own finally runs.
const touchedKinds: string[] = [];

function makeTestKind(label: string): {
  raw: string;
  branded: ReturnType<typeof __unsafeAiSpendKindForTests>;
} {
  const raw = `test_${label}_${randomUUID()}`;
  touchedKinds.push(raw);
  return { raw, branded: __unsafeAiSpendKindForTests(raw) };
}

async function cleanupKind(raw: string): Promise<void> {
  await getDb().delete(aiSpendDaily).where(eq(aiSpendDaily.kind, raw));
}

describe.skipIf(!HAS_DB)("ai_spend_daily counter — real Postgres", () => {
  const deps = defaultSpendCeilingDeps();

  beforeAll(() => {
    // Sanity log so a developer running this knows it's hitting real DB.
    // eslint-disable-next-line no-console
    console.log(
      `[ai-spend-counter.integration] hitting real DB at ${(
        process.env["DATABASE_URL"] ?? ""
      ).replace(/:[^@/]*@/, ":***@")}`,
    );
  });

  afterAll(async () => {
    // Belt-and-suspenders: sweep anything left behind by failed tests.
    for (const k of touchedKinds) {
      try {
        await cleanupKind(k);
      } catch {
        // ignore — DB may already be down at this point
      }
    }
  });

  it("readTodaySpendCents returns 0 for a brand-new kind (no row exists)", async () => {
    const { raw, branded } = makeTestKind("read-empty");
    try {
      const cents = await deps.readTodaySpendCents(branded);
      expect(cents).toBe(0);
    } finally {
      await cleanupKind(raw);
    }
  });

  it("addSpendCents creates the row on first call (INSERT branch)", async () => {
    const { raw, branded } = makeTestKind("first-insert");
    try {
      await deps.addSpendCents(branded, 42);
      const cents = await deps.readTodaySpendCents(branded);
      expect(cents).toBe(42);

      // Verify the row exists with today's UTC date — guards against the
      // session-tz pitfall the JS-side date key is designed to avoid.
      const rows = await getDb()
        .select({
          spendDate: aiSpendDaily.spendDate,
          centsSpent: aiSpendDaily.centsSpent,
        })
        .from(aiSpendDaily)
        .where(eq(aiSpendDaily.kind, raw))
        .limit(2);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.spendDate).toBe(todayUtcDate());
      expect(rows[0]?.centsSpent).toBe(42);
    } finally {
      await cleanupKind(raw);
    }
  });

  it("addSpendCents increments an existing row (ON CONFLICT DO UPDATE branch)", async () => {
    const { raw, branded } = makeTestKind("on-conflict-update");
    try {
      await deps.addSpendCents(branded, 30);
      await deps.addSpendCents(branded, 12);
      await deps.addSpendCents(branded, 7);
      const total = await deps.readTodaySpendCents(branded);
      expect(total).toBe(49);

      // Critically: there should still be ONE row, not three.
      const rows = await getDb()
        .select({ centsSpent: aiSpendDaily.centsSpent })
        .from(aiSpendDaily)
        .where(eq(aiSpendDaily.kind, raw));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.centsSpent).toBe(49);
    } finally {
      await cleanupKind(raw);
    }
  });

  it("parallel writers accumulate atomically (no lost updates)", async () => {
    // The whole point of ON CONFLICT DO UPDATE with the in-SQL `+ EXCLUDED`
    // expression: row-level lock serializes writers, the addition happens
    // inside each locked transaction, and no read-modify-write race can
    // lose an increment. 50 parallel writers × 5¢ = 250¢ exactly.
    const { raw, branded } = makeTestKind("parallel-writers");
    const N = 50;
    const PER_CENTS = 5;
    try {
      const writes = Array.from({ length: N }, () =>
        deps.addSpendCents(branded, PER_CENTS),
      );
      await Promise.all(writes);
      const total = await deps.readTodaySpendCents(branded);
      expect(total).toBe(N * PER_CENTS);
    } finally {
      await cleanupKind(raw);
    }
  });

  it("two distinct kinds maintain independent buckets", async () => {
    // The PK is (spend_date, kind) so two kinds on the same day live in
    // separate rows. Regression guard against accidentally using only the
    // date as a key.
    const a = makeTestKind("isolation-a");
    const b = makeTestKind("isolation-b");
    try {
      await deps.addSpendCents(a.branded, 11);
      await deps.addSpendCents(b.branded, 22);
      await deps.addSpendCents(a.branded, 100);
      expect(await deps.readTodaySpendCents(a.branded)).toBe(111);
      expect(await deps.readTodaySpendCents(b.branded)).toBe(22);
    } finally {
      await cleanupKind(a.raw);
      await cleanupKind(b.raw);
    }
  });
});
