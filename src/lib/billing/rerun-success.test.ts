// src/lib/billing/rerun-success.test.ts
import { describe, it, expect, vi } from "vitest";
import {
  processRerunSuccess,
  type RerunSuccessDeps,
} from "./rerun-fulfillment";
import { AuditRunId } from "@/lib/types/brand";
import type Stripe from "stripe";

const VALID = "11111111-2222-4333-8444-555555555555";

function paidRerunSession(): Stripe.Checkout.Session {
  return {
    status: "complete",
    payment_status: "paid",
    mode: "payment",
    metadata: { kind: "rerun", audit_run_id: VALID },
    client_reference_id: `rerun:${VALID}`,
  } as unknown as Stripe.Checkout.Session;
}

function makeDeps(
  session: Stripe.Checkout.Session,
  fulfillImpl = vi.fn().mockResolvedValue({ newRunId: AuditRunId("new-run") }),
): { deps: RerunSuccessDeps; fulfill: ReturnType<typeof vi.fn> } {
  const deps: RerunSuccessDeps = {
    retrieveSession: vi.fn().mockResolvedValue(session),
    fulfill: fulfillImpl,
  };
  return { deps, fulfill: fulfillImpl };
}

describe("processRerunSuccess", () => {
  it("rejects a missing/garbage session id without retrieving", async () => {
    const { deps } = makeDeps(paidRerunSession());
    expect(await processRerunSuccess(null, deps)).toEqual({
      kind: "rejected",
      reason: "missing_session",
    });
    expect(deps.retrieveSession).not.toHaveBeenCalled();
  });

  it("fulfills when the session is paid + complete + rerun", async () => {
    const { deps, fulfill } = makeDeps(paidRerunSession());
    const out = await processRerunSuccess("cs_test_1", deps);
    expect(out).toEqual({ kind: "fulfilled", newRunId: "new-run" });
    expect(fulfill).toHaveBeenCalledWith({
      sessionId: "cs_test_1",
      originatingAuditRunId: VALID,
      collectedEmail: null,
    });
  });

  it("rejects (no fulfillment) when payment_status is not paid", async () => {
    const unpaid = {
      ...paidRerunSession(),
      payment_status: "unpaid",
    } as Stripe.Checkout.Session;
    const { deps, fulfill } = makeDeps(unpaid);
    expect(await processRerunSuccess("cs_test_1", deps)).toEqual({
      kind: "rejected",
      reason: "not_paid",
    });
    expect(fulfill).not.toHaveBeenCalled();
  });

  it("rejects when the session isn't a rerun", async () => {
    const sub = {
      ...paidRerunSession(),
      mode: "subscription",
    } as Stripe.Checkout.Session;
    const { deps } = makeDeps(sub);
    expect(await processRerunSuccess("cs_test_1", deps)).toEqual({
      kind: "rejected",
      reason: "not_a_rerun",
    });
  });

  it("returns pending (not error) when fulfillment throws after payment", async () => {
    const { deps } = makeDeps(
      paidRerunSession(),
      vi.fn().mockRejectedValue(new Error("db down")),
    );
    expect(await processRerunSuccess("cs_test_1", deps)).toEqual({
      kind: "pending",
    });
  });
});
