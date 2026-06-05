// src/lib/billing/monitor-trial-fulfillment.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  fulfillMonitorTrialFirstScan,
  monitorTrialRunIdFromSession,
  type FulfillMonitorTrialDeps,
} from "./monitor-trial-fulfillment";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const RUN_ID = AuditRunId("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
const SESSION = "cs_test_session_1";

function makeDeps(overrides: Partial<FulfillMonitorTrialDeps> = {}): {
  deps: FulfillMonitorTrialDeps;
  resolveContext: ReturnType<typeof vi.fn>;
  fireAuditRequested: ReturnType<typeof vi.fn>;
} {
  const resolveContext = vi.fn().mockResolvedValue({
    workspaceId: WorkspaceId("ws-1"),
    auditId: AuditId("audit-1"),
  });
  const fireAuditRequested = vi.fn().mockResolvedValue(undefined);
  const deps: FulfillMonitorTrialDeps = {
    resolveContext,
    fireAuditRequested,
    ...overrides,
  };
  return { deps, resolveContext, fireAuditRequested };
}

describe("fulfillMonitorTrialFirstScan", () => {
  it("fires the pipeline for the EXISTING pending run (no row insert)", async () => {
    const { deps, fireAuditRequested } = makeDeps();
    const result = await fulfillMonitorTrialFirstScan(
      { sessionId: SESSION, auditRunId: RUN_ID },
      deps,
    );
    expect(result.auditRunId).toBe(RUN_ID);
    expect(fireAuditRequested).toHaveBeenCalledWith({
      workspaceId: WorkspaceId("ws-1"),
      auditId: AuditId("audit-1"),
      auditRunId: RUN_ID,
    });
  });

  it("propagates a resolveContext failure (no stored key) instead of firing", async () => {
    const { deps, fireAuditRequested } = makeDeps({
      resolveContext: vi.fn().mockRejectedValue(new Error("no stripe key")),
    });
    await expect(
      fulfillMonitorTrialFirstScan({ sessionId: SESSION, auditRunId: RUN_ID }, deps),
    ).rejects.toThrow(/no stripe key/);
    expect(fireAuditRequested).not.toHaveBeenCalled();
  });
});

describe("monitorTrialRunIdFromSession", () => {
  const valid = "11111111-2222-4333-8444-555555555555";

  it("reads the id from the SESSION top-level metadata", () => {
    expect(
      monitorTrialRunIdFromSession({
        mode: "subscription",
        metadata: { kind: "monitor_trial", audit_run_id: valid },
        client_reference_id: `audit_run:${valid}`,
      }),
    ).toBe(valid);
  });

  it("falls back to the audit_run: client_reference_id", () => {
    expect(
      monitorTrialRunIdFromSession({
        mode: "subscription",
        metadata: { kind: "monitor_trial" },
        client_reference_id: `audit_run:${valid}`,
      }),
    ).toBe(valid);
  });

  // REGRESSION GUARD: the post-paid-audit /upgrade subscribe is also a
  // subscription, but `createCheckoutSession` puts metadata only on
  // `subscription_data` — never the top-level `session.metadata` read here — so
  // it must NOT match, or its already-completed audit would be re-fired.
  it("returns null for a /upgrade subscribe (no top-level kind metadata)", () => {
    expect(
      monitorTrialRunIdFromSession({
        mode: "subscription",
        metadata: null,
        client_reference_id: `audit_run:${valid}`,
      }),
    ).toBeNull();
  });

  it("returns null for a payment-mode session (paid audit / rerun)", () => {
    expect(
      monitorTrialRunIdFromSession({
        mode: "payment",
        metadata: { kind: "monitor_trial", audit_run_id: valid },
        client_reference_id: `audit_run:${valid}`,
      }),
    ).toBeNull();
  });

  it("returns null for a non-UUID reference", () => {
    expect(
      monitorTrialRunIdFromSession({
        mode: "subscription",
        metadata: { kind: "monitor_trial" },
        client_reference_id: "audit_run:not-a-uuid",
      }),
    ).toBeNull();
  });
});
