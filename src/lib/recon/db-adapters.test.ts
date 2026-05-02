// src/lib/recon/db-adapters.test.ts
import { describe, expect, it, vi, beforeEach } from "vitest";

// We mock @/lib/db/client.getDb so persistFindings runs against an in-memory
// stub that captures the chained Drizzle call shape. We verify the second
// insert (webhook_endpoints_observed) ends with `.onConflictDoNothing(...)`
// targeting the (workspaceId, stripeEndpointId, auditRunId) tuple — the
// unique index that R1 retries collide on.

type CapturedInsert = {
  table: unknown;
  values?: unknown[];
  onConflictDoNothing?: { target: unknown[] };
};

const captured: { inserts: CapturedInsert[] } = { inserts: [] };

function makeInsertChain(table: unknown) {
  const rec: CapturedInsert = { table };
  captured.inserts.push(rec);
  const chain = {
    values(v: unknown[]) {
      rec.values = v;
      return chain;
    },
    onConflictDoNothing(arg: { target: unknown[] }) {
      rec.onConflictDoNothing = arg;
      return Promise.resolve();
    },
    // Allow `await tx.insert(t).values(...)` (no onConflictDoNothing) to resolve.
    then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      return Promise.resolve(undefined).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

type CapturedUpdate = {
  table: unknown;
  set?: Record<string, unknown>;
  whereExpr?: unknown;
  returningSelector?: unknown;
};

const updateState: {
  next: { rows: Array<Record<string, unknown>> };
  calls: CapturedUpdate[];
} = { next: { rows: [] }, calls: [] };

function makeUpdateChain(table: unknown) {
  const rec: CapturedUpdate = { table };
  updateState.calls.push(rec);
  const chain: {
    set(s: Record<string, unknown>): typeof chain;
    where(expr: unknown): typeof chain;
    returning(sel: unknown): Promise<Array<Record<string, unknown>>>;
    then(
      onFulfilled: (v: unknown) => unknown,
      onRejected?: (e: unknown) => unknown,
    ): Promise<unknown>;
  } = {
    set(s: Record<string, unknown>) {
      rec.set = s;
      return chain;
    },
    where(expr: unknown) {
      rec.whereExpr = expr;
      return chain;
    },
    returning(sel: unknown) {
      rec.returningSelector = sel;
      return Promise.resolve(updateState.next.rows);
    },
    then(onFulfilled, onRejected) {
      // `await update().set().where()` (no .returning()) — resolve to undefined.
      return Promise.resolve(undefined).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

vi.mock("@/lib/db/client", () => ({
  getDb: () => ({
    transaction: async (fn: (tx: unknown) => Promise<void>) => {
      const tx = {
        insert(table: unknown) {
          return makeInsertChain(table);
        },
      };
      await fn(tx);
    },
    update(table: unknown) {
      return makeUpdateChain(table);
    },
  }),
}));

import { markEmailSent, markRunning, persistFindings } from "./db-adapters";
import { auditRuns, webhookEndpointsObserved, driftFindings } from "@/lib/db/schema";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { Finding, StripeWebhookEndpoint } from "./types";

const WS = WorkspaceId("ws_test");
const RUN = AuditRunId("run_test");

function endpoint(id: string): StripeWebhookEndpoint {
  return {
    id,
    url: `https://example.com/${id}`,
    enabled_events: ["*"],
    status: "enabled",
    created: 1735689600,
  };
}

function finding(dedupeKey: string): Finding {
  return {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D2",
    severity: "medium",
    stripeObjectType: "webhook_endpoint",
    stripeObjectId: "we_1",
    csvRowExternalId: null,
    stripeValue: { ratio: 0.9 },
    csvValue: null,
    dollarImpactCents: 0,
    explanation: "test",
    dedupeKey,
  };
}

describe("persistFindings", () => {
  beforeEach(() => {
    captured.inserts = [];
  });

  it("appends onConflictDoNothing to webhook_endpoints_observed insert with the unique-index tuple", async () => {
    await persistFindings({
      workspaceId: WS,
      auditRunId: RUN,
      findings: [finding("k1")],
      observedEndpoints: [
        { endpoint: endpoint("we_1"), successRatio30d: 0.9, lastFailureAt: null },
      ],
      totalLeakageCents: 0,
    });

    const observedInsert = captured.inserts.find((i) => i.table === webhookEndpointsObserved);
    expect(observedInsert).toBeDefined();
    expect(observedInsert?.onConflictDoNothing).toBeDefined();
    const target = observedInsert?.onConflictDoNothing?.target ?? [];
    // Tuple must match webhook_endpoints_ws_endpoint_run_idx exactly.
    expect(target).toEqual([
      webhookEndpointsObserved.workspaceId,
      webhookEndpointsObserved.stripeEndpointId,
      webhookEndpointsObserved.auditRunId,
    ]);
  });

  it("keeps drift_findings onConflictDoNothing on (auditRunId, dedupeKey)", async () => {
    await persistFindings({
      workspaceId: WS,
      auditRunId: RUN,
      findings: [finding("k1")],
      observedEndpoints: [],
      totalLeakageCents: 0,
    });
    const findingsInsert = captured.inserts.find((i) => i.table === driftFindings);
    expect(findingsInsert?.onConflictDoNothing?.target).toEqual([
      driftFindings.auditRunId,
      driftFindings.dedupeKey,
    ]);
  });

  it("C10: chunks findings into batches of 1000 rows under one transaction", async () => {
    const findings: Finding[] = Array.from({ length: 2500 }, (_, i) =>
      finding(`k${i}`),
    );
    await persistFindings({
      workspaceId: WS,
      auditRunId: RUN,
      findings,
      observedEndpoints: [],
      totalLeakageCents: 0,
    });
    const driftInserts = captured.inserts.filter((i) => i.table === driftFindings);
    // 2500 rows / 1000 chunk size = 3 batches.
    expect(driftInserts).toHaveLength(3);
    expect(driftInserts[0]?.values).toHaveLength(1000);
    expect(driftInserts[1]?.values).toHaveLength(1000);
    expect(driftInserts[2]?.values).toHaveLength(500);
  });

  it("re-running persistFindings with same endpoint triple doesn't throw (idempotent)", async () => {
    const endpoints = [
      { endpoint: endpoint("we_dup"), successRatio30d: 0.5, lastFailureAt: null },
    ];
    await expect(
      persistFindings({
        workspaceId: WS,
        auditRunId: RUN,
        findings: [],
        observedEndpoints: endpoints,
        totalLeakageCents: 0,
      }),
    ).resolves.toBeUndefined();
    await expect(
      persistFindings({
        workspaceId: WS,
        auditRunId: RUN,
        findings: [],
        observedEndpoints: endpoints,
        totalLeakageCents: 0,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("markRunning (idempotent pending → running)", () => {
  beforeEach(() => {
    updateState.calls = [];
    updateState.next = { rows: [] };
  });

  it("returns true and updates audit_runs when row was pending", async () => {
    updateState.next = { rows: [{ id: RUN }] };
    const ok = await markRunning(RUN);
    expect(ok).toBe(true);
    const call = updateState.calls.find((c) => c.table === auditRuns);
    expect(call).toBeDefined();
    expect(call?.set).toEqual({ status: "running" });
    // Where clause must filter on status='pending' to avoid clobbering
    // already-completed runs on Inngest retry. The exact expression shape
    // depends on drizzle's internal AST, so we just assert it's present.
    expect(call?.whereExpr).toBeDefined();
  });

  it("returns false when row is in a terminal state (returning yields no rows)", async () => {
    updateState.next = { rows: [] };
    const ok = await markRunning(RUN);
    expect(ok).toBe(false);
  });
});

describe("markEmailSent", () => {
  beforeEach(() => {
    updateState.calls = [];
    updateState.next = { rows: [] };
  });

  it("stamps emailed_to_user_at = now() and returns true on update", async () => {
    updateState.next = { rows: [{ id: RUN }] };
    const ok = await markEmailSent(RUN);
    expect(ok).toBe(true);
    const call = updateState.calls.find((c) => c.table === auditRuns);
    expect(call).toBeDefined();
    expect(call?.set?.emailedToUserAt).toBeInstanceOf(Date);
    // Where clause filters on the run id (exact AST shape is drizzle-internal).
    expect(call?.whereExpr).toBeDefined();
  });

  it("returns false when no row matched", async () => {
    updateState.next = { rows: [] };
    const ok = await markEmailSent(RUN);
    expect(ok).toBe(false);
  });
});
