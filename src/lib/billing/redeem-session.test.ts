// src/lib/billing/redeem-session.test.ts

import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { redeemCheckoutSession, type RedeemDeps } from "./redeem-session";
import { UserId } from "@/lib/types/brand";

function makeSession(
  overrides: Partial<Stripe.Checkout.Session> = {},
): Stripe.Checkout.Session {
  return {
    id: "cs_test_abc123",
    mode: "subscription",
    status: "complete",
    payment_status: "no_payment_required",
    customer_details: { email: "Founder@Example.com" },
    customer_email: null,
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

function deps(
  overrides: Partial<RedeemDeps> = {},
): RedeemDeps {
  return {
    retrieveSession: vi.fn(async () => makeSession()),
    resolveUserIdByEmail: vi.fn(async () => UserId("user-1")),
    ...overrides,
  };
}

describe("redeemCheckoutSession", () => {
  it("returns ok with userId for a complete trialing checkout (lowercased email)", async () => {
    const resolveUserIdByEmail = vi.fn(async () => UserId("user-1"));
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({ resolveUserIdByEmail }),
    );
    expect(out).toEqual({
      kind: "ok",
      userId: "user-1",
      email: "founder@example.com",
      monitorTrialRunId: null,
    });
    expect(resolveUserIdByEmail).toHaveBeenCalledWith("founder@example.com");
  });

  it("surfaces monitorTrialRunId for a monitor-trial onboarding session", async () => {
    const arid = "11111111-2222-4333-8444-555555555555";
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({
            metadata: { kind: "monitor_trial", audit_run_id: arid },
            client_reference_id: `audit_run:${arid}`,
          } as Partial<Stripe.Checkout.Session>),
        ),
      }),
    );
    expect(out.kind).toBe("ok");
    if (out.kind === "ok") expect(out.monitorTrialRunId).toBe(arid);
  });

  it("accepts paid sessions too (immediate-charge, no trial)", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({ payment_status: "paid" }),
        ),
      }),
    );
    expect(out.kind).toBe("ok");
  });

  it("rejects a malformed session id without calling Stripe", async () => {
    const retrieveSession = vi.fn();
    const out = await redeemCheckoutSession(
      { sessionId: "not-a-session" },
      deps({ retrieveSession }),
    );
    expect(out).toEqual({ kind: "invalid_session_id" });
    expect(retrieveSession).not.toHaveBeenCalled();
  });

  it("returns wrong_mode for a non-subscription checkout", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({ mode: "payment" }),
        ),
      }),
    );
    expect(out).toEqual({ kind: "wrong_mode" });
  });

  it("returns incomplete for sessions that didn't finish (status=open)", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({ status: "open" }),
        ),
      }),
    );
    expect(out).toEqual({ kind: "incomplete" });
  });

  it("returns incomplete for status=complete + payment_status=unpaid", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({ payment_status: "unpaid" }),
        ),
      }),
    );
    expect(out).toEqual({ kind: "incomplete" });
  });

  it("returns no_email when both customer_details.email and customer_email are null", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({
            customer_details: { email: null } as unknown as Stripe.Checkout.Session["customer_details"],
            customer_email: null,
          }),
        ),
      }),
    );
    expect(out).toEqual({ kind: "no_email" });
  });

  it("falls back to session.customer_email when customer_details.email is null (no-card trial path)", async () => {
    const resolveUserIdByEmail = vi.fn(async () => UserId("user-1"));
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () =>
          makeSession({
            customer_details: { email: null } as unknown as Stripe.Checkout.Session["customer_details"],
            customer_email: "Prefilled@Example.com",
          }),
        ),
        resolveUserIdByEmail,
      }),
    );
    expect(out).toEqual({
      kind: "ok",
      userId: "user-1",
      email: "prefilled@example.com",
      monitorTrialRunId: null,
    });
    expect(resolveUserIdByEmail).toHaveBeenCalledWith("prefilled@example.com");
  });

  it("returns user_not_found when the webhook hasn't created the row yet", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({ resolveUserIdByEmail: vi.fn(async () => null) }),
    );
    expect(out).toEqual({
      kind: "user_not_found",
      email: "founder@example.com",
    });
  });

  it("scrubs and reports Stripe errors", async () => {
    const out = await redeemCheckoutSession(
      { sessionId: "cs_test_abc123" },
      deps({
        retrieveSession: vi.fn(async () => {
          throw new Error("network down: contact ops@example.com");
        }),
      }),
    );
    expect(out.kind).toBe("stripe_error");
    if (out.kind === "stripe_error") {
      // scrubString redacts emails — only assert the redaction happened
      expect(out.message).not.toContain("ops@example.com");
    }
  });
});
