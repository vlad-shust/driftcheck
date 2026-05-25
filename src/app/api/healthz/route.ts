// src/app/api/healthz/route.ts
//
// Real liveness + readiness check. Pings the DB so uptime monitors
// (Vercel, UptimeRobot, Pingdom) can distinguish between "the app is up"
// and "the app is up but the DB is unreachable" — the second is just as
// broken from a customer's perspective.
//
// Strict semantics: 503 on DB failure (industry-standard for k8s
// liveness probes; uptime monitors page on it). Cache-Control: no-store
// because cached "healthy" while down is the failure mode this endpoint
// exists to prevent.

import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";
import {
  AI_SPEND_KIND_SUGGEST_MAPPING,
  defaultSpendCeilingDeps,
} from "@/lib/ai/spend-ceiling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Best-effort read of today's AI spend total for operator visibility. A
 * failure here must NOT fail the healthz response — that would page on a
 * cost-counter blip, which has nothing to do with app liveness. Returns
 * null on any error.
 */
async function readTodayAiSpend(): Promise<number | null> {
  try {
    const deps = defaultSpendCeilingDeps();
    return await deps.readTodaySpendCents(AI_SPEND_KIND_SUGGEST_MAPPING);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[healthz] ai spend lookup failed",
      loggerSafe({ error: describeError(err) }),
    );
    return null;
  }
}

export async function GET(): Promise<Response> {
  const ts = new Date().toISOString();
  const start = performance.now();

  try {
    // SELECT 1 round-trip. ~5ms when healthy on the txn pooler.
    await getDb().execute(sql`select 1`);
    const dbLatencyMs = Math.round(performance.now() - start);
    const aiSpendTodayCents = await readTodayAiSpend();
    return Response.json(
      {
        ok: true,
        db: "ok",
        db_latency_ms: dbLatencyMs,
        ai_spend_today_cents: aiSpendTodayCents,
        ts,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    // Log structured (no PII anywhere in this path); body returns the
    // describe-d error so a human checking via curl gets context.
    // eslint-disable-next-line no-console
    console.error(
      "[healthz] DB ping failed",
      loggerSafe({ error: describeError(err) }),
    );
    return Response.json(
      { ok: false, db: "down", error: describeError(err), ts },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
