// src/lib/billing/paid-audit-fulfillment.test.ts
import { describe, it, expect, vi } from "vitest";
import type Stripe from "stripe";
import {
  fulfillPaidAudit,
  paidAuditRunIdFromSession,
  processPaidAuditSuccess,
  type FulfillPaidAuditDeps,
  type PaidAuditSuccessDeps,
} from "./paid-audit-fulfillment";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const RUN_ID = AuditRunId("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
const SESSION = "cs_test_session_1";

function makeDeps(overrides: Partial<FulfillPaidAuditDeps> = {}): {
  deps: FulfillPaidAuditDeps;
  resolveContext: ReturnType<typeof vi.fn>;
  bindOwnerEmailIfMissing: ReturnType<typeof vi.fn>;
  fireAuditRequested: ReturnType<typeof vi.fn>;
} {
  const resolveContext = vi.fn().mockResolvedValue({
    workspaceId: WorkspaceId("ws-1"),
    auditId: AuditId("audit-1"),
  });
  const bindOwnerEmailIfMissing = vi.fn().mockResolvedValue(undefined);
  const fireAuditRequested = vi.fn().mockResolvedValue(undefined);
  const deps: FulfillPaidAuditDeps = {
    resolveContext,
    bindOwnerEmailIfMissing,
    fireAuditRequested,
    ...overrides,
  };
  return { deps, resolveContext, bindOwnerEmailIfMissing, fireAuditRequested };
}

describe("fulfillPaidAudit", () => {
  it("fires the pipeline for the EXISTING run (no row insert)", async () => {
    const { deps, fireAuditRequested } = makeDeps();
    const result = await fulfillPaidAudit(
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

  it("binds the Stripe-collected email onto the owner before firing", async () => {
    const { deps, bindOwnerEmailIfMissing } = makeDeps();
    await fulfillPaidAudit(
      { sessionId: SESSION, auditRunId: RUN_ID, collectedEmail: "buyer@acme.io" },
      deps,
    );
    expect(bindOwnerEmailIfMissing).toHaveBeenCalledWith(
      WorkspaceId("ws-1"),
      "buyer@acme.io",
    );
  });

  it("skips the email bind when Stripe collected none", async () => {
    const { deps, bindOwnerEmailIfMissing } = makeDeps();
    await fulfillPaidAudit({ sessionId: SESSION, auditRunId: RUN_ID }, deps);
    expect(bindOwnerEmailIfMissing).not.toHaveBeenCalled();
  });
});

describe("paidAuditRunIdFromSession", () => {
  const valid = "11111111-2222-4333-8444-555555555555";

  it("reads the id from metadata", () => {
    expect(
      paidAuditRunIdFromSession({
        mode: "payment",
        metadata: { kind: "paid_audit", audit_run_id: valid },
        client_reference_id: null,
      }),
    ).toBe(valid);
  });

  it("falls back to the paid_audit: client_reference_id", () => {
    expect(
      paidAuditRunIdFromSession({
        mode: "payment",
        metadata: { kind: "paid_audit" },
        client_reference_id: `paid_audit:${valid}`,
      }),
    ).toBe(valid);
  });

  it("returns null for subscription-mode sessions", () => {
    expect(
      paidAuditRunIdFromSession({
        mode: "subscription",
        metadata: { kind: "paid_audit", audit_run_id: valid },
        client_reference_id: `paid_audit:${valid}`,
      }),
    ).toBeNull();
  });

  it("returns null for a rerun session (different kind)", () => {
    expect(
      paidAuditRunIdFromSession({
        mode: "payment",
        metadata: { kind: "rerun", audit_run_id: valid },
        client_reference_id: `rerun:${valid}`,
      }),
    ).toBeNull();
  });
});

describe("processPaidAuditSuccess", () => {
  const valid = "11111111-2222-4333-8444-555555555555";

  function paidSession(
    overrides: Partial<Stripe.Checkout.Session> = {},
  ): Stripe.Checkout.Session {
    return {
      id: SESSION,
      mode: "payment",
      status: "complete",
      payment_status: "paid",
      metadata: { kind: "paid_audit", audit_run_id: valid },
      client_reference_id: `paid_audit:${valid}`,
      customer_details: { email: "buyer@acme.io" },
      ...overrides,
    } as unknown as Stripe.Checkout.Session;
  }

  function makeSuccessDeps(
    session: Stripe.Checkout.Session,
    fulfill = vi.fn().mockResolvedValue({ auditRunId: AuditRunId(valid) }),
  ): { deps: PaidAuditSuccessDeps; fulfill: ReturnType<typeof vi.fn> } {
    const deps: PaidAuditSuccessDeps = {
      retrieveSession: vi.fn().mockResolvedValue(session),
      fulfill,
    };
    return { deps, fulfill };
  }

  it("rejects a missing or malformed session id without calling Stripe", async () => {
    const { deps } = makeSuccessDeps(paidSession());
    const out = await processPaidAuditSuccess("nope", deps);
    expect(out.kind).toBe("rejected");
    expect(deps.retrieveSession).not.toHaveBeenCalled();
  });

  it("rejects an unpaid session", async () => {
    const { deps, fulfill } = makeSuccessDeps(
      paidSession({ payment_status: "unpaid" }),
    );
    const out = await processPaidAuditSuccess(SESSION, deps);
    expect(out.kind).toBe("rejected");
    if (out.kind === "rejected") expect(out.reason).toBe("not_paid");
    expect(fulfill).not.toHaveBeenCalled();
  });

  it("fulfills a paid session and returns the run id", async () => {
    const { deps, fulfill } = makeSuccessDeps(paidSession());
    const out = await processPaidAuditSuccess(SESSION, deps);
    expect(out.kind).toBe("fulfilled");
    if (out.kind === "fulfilled") expect(out.auditRunId).toBe(valid);
    expect(fulfill).toHaveBeenCalledWith({
      sessionId: SESSION,
      auditRunId: AuditRunId(valid),
      collectedEmail: "buyer@acme.io",
    });
  });

  it("returns pending (with the run id) when fulfillment throws after payment", async () => {
    const { deps } = makeSuccessDeps(
      paidSession(),
      vi.fn().mockRejectedValue(new Error("inngest down")),
    );
    const out = await processPaidAuditSuccess(SESSION, deps);
    expect(out.kind).toBe("pending");
    if (out.kind === "pending") expect(out.auditRunId).toBe(valid);
  });

  it("rejects a paid session that isn't a paid-audit session", async () => {
    const { deps } = makeSuccessDeps(
      paidSession({
        metadata: { kind: "rerun", audit_run_id: valid },
        client_reference_id: `rerun:${valid}`,
      }),
    );
    const out = await processPaidAuditSuccess(SESSION, deps);
    expect(out.kind).toBe("rejected");
    if (out.kind === "rejected") expect(out.reason).toBe("not_a_paid_audit");
  });
});
