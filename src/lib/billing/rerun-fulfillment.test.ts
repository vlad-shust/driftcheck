// src/lib/billing/rerun-fulfillment.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  fulfillRerun,
  rerunAuditRunIdFromSession,
  type FulfillRerunDeps,
} from "./rerun-fulfillment";
import { deriveRerunAuditRunId } from "./rerun-id";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const ORIGINATING = AuditRunId("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
const SESSION = "cs_test_session_1";

function makeDeps(overrides: Partial<FulfillRerunDeps> = {}): {
  deps: FulfillRerunDeps;
  resolveContext: ReturnType<typeof vi.fn>;
  insertRerunRun: ReturnType<typeof vi.fn>;
  fireAuditRequested: ReturnType<typeof vi.fn>;
} {
  const resolveContext = vi.fn().mockResolvedValue({
    workspaceId: WorkspaceId("ws-1"),
    auditId: AuditId("audit-1"),
  });
  const insertRerunRun = vi.fn().mockResolvedValue(true);
  const fireAuditRequested = vi.fn().mockResolvedValue(undefined);
  const deps: FulfillRerunDeps = {
    resolveContext,
    insertRerunRun,
    fireAuditRequested,
    ...overrides,
  };
  return { deps, resolveContext, insertRerunRun, fireAuditRequested };
}

describe("fulfillRerun", () => {
  it("inserts a deterministic rerun run and fires the pipeline", async () => {
    const { deps, insertRerunRun, fireAuditRequested } = makeDeps();
    const expectedId = deriveRerunAuditRunId(SESSION);

    const result = await fulfillRerun(
      { sessionId: SESSION, originatingAuditRunId: ORIGINATING },
      deps,
    );

    expect(result.newRunId).toBe(expectedId);
    expect(result.created).toBe(true);
    expect(insertRerunRun).toHaveBeenCalledWith(expectedId, AuditId("audit-1"));
    expect(fireAuditRequested).toHaveBeenCalledWith({
      workspaceId: WorkspaceId("ws-1"),
      auditId: AuditId("audit-1"),
      auditRunId: expectedId,
      sessionId: SESSION,
    });
  });

  it("reports created=false when the row already exists but still fires", async () => {
    const { deps, fireAuditRequested } = makeDeps({
      insertRerunRun: vi.fn().mockResolvedValue(false),
    });
    const result = await fulfillRerun(
      { sessionId: SESSION, originatingAuditRunId: ORIGINATING },
      deps,
    );
    expect(result.created).toBe(false);
    // Fire even on conflict — closes the insert-then-crash gap; the Inngest
    // event id makes the duplicate send a no-op.
    expect(fireAuditRequested).toHaveBeenCalledOnce();
  });

  it("derives the same run id across two calls (idempotent)", async () => {
    const { deps } = makeDeps();
    const a = await fulfillRerun(
      { sessionId: SESSION, originatingAuditRunId: ORIGINATING },
      deps,
    );
    const b = await fulfillRerun(
      { sessionId: SESSION, originatingAuditRunId: ORIGINATING },
      deps,
    );
    expect(a.newRunId).toBe(b.newRunId);
  });
});

describe("rerunAuditRunIdFromSession", () => {
  const valid = "11111111-2222-4333-8444-555555555555";

  it("reads the id from metadata", () => {
    expect(
      rerunAuditRunIdFromSession({
        mode: "payment",
        metadata: { kind: "rerun", audit_run_id: valid },
        client_reference_id: null,
      }),
    ).toBe(valid);
  });

  it("falls back to the rerun: client_reference_id", () => {
    expect(
      rerunAuditRunIdFromSession({
        mode: "payment",
        metadata: { kind: "rerun" },
        client_reference_id: `rerun:${valid}`,
      }),
    ).toBe(valid);
  });

  it("returns null for subscription-mode sessions", () => {
    expect(
      rerunAuditRunIdFromSession({
        mode: "subscription",
        metadata: { kind: "rerun", audit_run_id: valid },
        client_reference_id: `rerun:${valid}`,
      }),
    ).toBeNull();
  });

  it("returns null when kind is not rerun", () => {
    expect(
      rerunAuditRunIdFromSession({
        mode: "payment",
        metadata: {},
        client_reference_id: `audit_run:${valid}`,
      }),
    ).toBeNull();
  });
});
