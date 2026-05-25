// src/lib/ai/spend-ceiling.ts
//
// Global daily $ ceiling for AI gateway calls. Layered on top of the per-IP
// token bucket in suggest-mapping.ts — the bucket handles bursts, this
// handles sustained / multi-IP abuse and runaway-cost protection.
//
// Day key is set explicitly from JS (`new Date().toISOString().slice(0,10)`)
// — never depends on Postgres session timezone.
//
// Fail-open: if the counter check throws (DB blip), the call proceeds.
// The ceiling is a cost guard, not a correctness primitive; a downed counter
// should not break user-facing mapping.

import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { aiSpendDaily } from "@/lib/db/schema";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";
import type { Brand } from "@/lib/types/brand";

/**
 * Branded discriminator for the (date, kind) primary key. Brand catches
 * typos at compile time — `addSpendCents(kind, ...)` won't accept a raw
 * string. V1.6 has one kind; V1.7+ will add more, all minted as constants
 * here so the brand stays the only source of valid values.
 */
export type AiSpendKind = Brand<string, "AiSpendKind">;

const AiSpendKindCtor = (s: string): AiSpendKind => s as AiSpendKind;

export const AI_SPEND_KIND_SUGGEST_MAPPING: AiSpendKind =
  AiSpendKindCtor("suggest_mapping");

/**
 * Escape hatch ONLY for integration tests that need a unique kind to
 * avoid colliding with real production buckets. Do not use from app code.
 */
export function __unsafeAiSpendKindForTests(s: string): AiSpendKind {
  return AiSpendKindCtor(s);
}

export type CheckBudgetResult =
  | { kind: "ok"; spentCents: number; ceilingCents: number }
  | { kind: "over_budget"; spentCents: number; ceilingCents: number };

export interface SpendCeilingDeps {
  /**
   * Read today's spend total (UTC) for the given kind. Returns 0 when no
   * row exists yet. Implementations should fail-open by RAISING — the
   * caller's checkBudget wrapper catches and lets the call through.
   */
  readTodaySpendCents: (kind: AiSpendKind) => Promise<number>;

  /**
   * Atomically add `cents` to today's row for the given kind (UTC).
   * INSERT … ON CONFLICT DO UPDATE so the row materializes on first call.
   * Idempotency / parallelism: row-level lock serializes concurrent writes.
   * Implementations may throw; the caller swallows + logs (we've already
   * spent the money, no point failing the user response).
   */
  addSpendCents: (kind: AiSpendKind, cents: number) => Promise<void>;
}

/**
 * UTC date string (YYYY-MM-DD). Exported only for tests; production paths
 * pass it through the default deps.
 */
export function todayUtcDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Resolve the ceiling from env. Read lazily on every call so a deploy-time
 * env change takes effect without restart. Default 500¢ ($5/day).
 */
function readCeilingCents(): number {
  const raw = process.env["AI_SPEND_CEILING_CENTS_DAILY"];
  if (!raw) return 500;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 500;
}

/**
 * Compare today's spend against the ceiling. Fails open (returns `ok`)
 * when the deps throw — see file header.
 */
export async function checkBudget(
  kind: AiSpendKind,
  deps: SpendCeilingDeps,
): Promise<CheckBudgetResult> {
  const ceilingCents = readCeilingCents();
  let spentCents = 0;
  try {
    spentCents = await deps.readTodaySpendCents(kind);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[spend-ceiling] readTodaySpendCents failed; failing open",
      loggerSafe({ kind, error: describeError(err) }),
    );
    return { kind: "ok", spentCents: 0, ceilingCents };
  }
  if (spentCents >= ceilingCents) {
    return { kind: "over_budget", spentCents, ceilingCents };
  }
  return { kind: "ok", spentCents, ceilingCents };
}

/**
 * Charge `cents` to today's (UTC) counter. Swallows errors — by the time
 * we call this, the AI call has already happened and the user response
 * is the thing that matters next.
 */
export async function recordSpend(
  kind: AiSpendKind,
  cents: number,
  deps: SpendCeilingDeps,
): Promise<void> {
  if (cents <= 0) return;
  try {
    await deps.addSpendCents(kind, cents);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[spend-ceiling] addSpendCents failed",
      loggerSafe({ kind, cents, error: describeError(err) }),
    );
  }
}

/**
 * Drizzle-backed default deps. Production wiring; tests pass mocks.
 */
export function defaultSpendCeilingDeps(): SpendCeilingDeps {
  return {
    readTodaySpendCents: async (kind) => {
      const db = getDb();
      const today = todayUtcDate();
      const rows = await db
        .select({ cents: aiSpendDaily.centsSpent })
        .from(aiSpendDaily)
        .where(
          and(eq(aiSpendDaily.spendDate, today), eq(aiSpendDaily.kind, kind)),
        )
        .limit(1);
      return rows[0]?.cents ?? 0;
    },
    addSpendCents: async (kind, cents) => {
      const db = getDb();
      const today = todayUtcDate();
      // ON CONFLICT DO UPDATE serializes on the row's PK lock. Two parallel
      // writers each see their own cents added; no read-modify-write race.
      await db
        .insert(aiSpendDaily)
        .values({ spendDate: today, kind, centsSpent: cents })
        .onConflictDoUpdate({
          target: [aiSpendDaily.spendDate, aiSpendDaily.kind],
          set: {
            centsSpent: sql`${aiSpendDaily.centsSpent} + ${cents}`,
            updatedAt: sql`now()`,
          },
        });
    },
  };
}
