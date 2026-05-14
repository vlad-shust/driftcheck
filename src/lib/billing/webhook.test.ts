// src/lib/billing/webhook.test.ts

import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import {
  handleBillingWebhook,
  type WebhookDeps,
  type UpsertSubscriptionArgs,
  type UpdateSubscriptionByStripeIdArgs,
} from "./webhook";
import type { BindWorkspaceDeps } from "./workspace-binding";
import {
  UserId,
  WorkspaceId,
  type AuditRunId,
} from "@/lib/types/brand";

const UID = UserId("aaaaaaaa-0000-0000-0000-000000000001");
const WS = WorkspaceId("11111111-0000-0000-0000-000000000001");

function makeBindingDeps(
  via: "audit_run" | "latest" | "stub" = "latest",
): BindWorkspaceDeps {
  return {
    upsertUser: vi.fn(async (_email: string) => UID),
    findAuditRunOwnership: vi.fn(async (_arid: AuditRunId) =>
      via === "audit_run"
        ? { workspaceId: WS, ownerUserId: UID }
        : null,
    ),
    getLatestWorkspaceForUser: vi.fn(async (_uid: UserId) =>
      via === "latest" ? WS : null,
    ),
    createStubWorkspace: vi.fn(async (_uid: UserId) => WS),
  };
}

interface DepsWithSpies {
  deps: WebhookDeps;
  spies: {
    tryClaim: ReturnType<typeof vi.fn>;
    markProcessed: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    setPlan: ReturnType<typeof vi.fn>;
  };
}

function buildDeps(opts: {
  claim?: boolean;
  /** Pass `null` explicitly to simulate "no row matched" from the UPDATE. */
  updateReturns?: WorkspaceId | null;
  bindingVia?: "audit_run" | "latest" | "stub";
} = {}): DepsWithSpies {
  const tryClaim = vi.fn(async () => opts.claim ?? true);
  const markProcessed = vi.fn(async () => undefined);
  const upsert = vi.fn(async (_args: UpsertSubscriptionArgs) => undefined);
  const updateWorkspaceId =
    "updateReturns" in opts ? opts.updateReturns ?? null : WS;
  const update = vi.fn(
    async (_args: UpdateSubscriptionByStripeIdArgs) => ({
      workspaceId: updateWorkspaceId,
    }),
  );
  const setPlan = vi.fn(async () => undefined);
  const deps: WebhookDeps = {
    tryClaimEvent: tryClaim,
    markEventProcessed: markProcessed,
    bindingDeps: makeBindingDeps(opts.bindingVia),
    upsertSubscription: upsert,
    updateSubscriptionByStripeId: update,
    setWorkspacePlan: setPlan,
  };
  return {
    deps,
    spies: { tryClaim, markProcessed, upsert, update, setPlan },
  };
}

function checkoutCompletedEvent(overrides: {
  email?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
  clientReferenceId?: string | null;
  id?: string;
} = {}): Stripe.Event {
  // Treat explicit `null` as "drop this field" — `?? default` only falls
  // through on `undefined`, so null-overrides need a dedicated branch.
  const email =
    "email" in overrides ? overrides.email : "founder@example.com";
  const customer =
    "customerId" in overrides ? overrides.customerId : "cus_test_123";
  const subscription =
    "subscriptionId" in overrides
      ? overrides.subscriptionId
      : "sub_test_456";
  return {
    id: overrides.id ?? "evt_test_checkout_1",
    type: "checkout.session.completed",
    data: {
      object: {
        customer_details: { email },
        customer,
        subscription,
        client_reference_id: overrides.clientReferenceId ?? null,
      },
    },
  } as unknown as Stripe.Event;
}

function subscriptionEvent(
  type:
    | "customer.subscription.created"
    | "customer.subscription.updated"
    | "customer.subscription.deleted",
  overrides: {
    id?: string;
    subscriptionId?: string;
    status?: Stripe.Subscription.Status;
    currentPeriodEnd?: number;
    trialEnd?: number | null;
    priceId?: string;
    cancelAtPeriodEnd?: boolean;
  } = {},
): Stripe.Event {
  return {
    id: overrides.id ?? "evt_test_sub_1",
    type,
    data: {
      object: {
        id: overrides.subscriptionId ?? "sub_test_456",
        status: overrides.status ?? "trialing",
        trial_end: overrides.trialEnd ?? null,
        cancel_at_period_end: overrides.cancelAtPeriodEnd ?? false,
        items: {
          data: [
            {
              price: { id: overrides.priceId ?? "price_test_monthly" },
              current_period_end: overrides.currentPeriodEnd ?? 1_800_000_000,
            },
          ],
        },
      },
    },
  } as unknown as Stripe.Event;
}

describe("handleBillingWebhook — idempotency", () => {
  it("returns 'duplicate' when tryClaimEvent reports already-seen", async () => {
    const { deps, spies } = buildDeps({ claim: false });
    const out = await handleBillingWebhook(checkoutCompletedEvent(), deps);
    expect(out.kind).toBe("duplicate");
    expect(spies.upsert).not.toHaveBeenCalled();
    expect(spies.markProcessed).not.toHaveBeenCalled();
  });

  it("marks event processed after a successful handler", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(checkoutCompletedEvent(), deps);
    expect(out.kind).toBe("processed");
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
  });
});

describe("handleBillingWebhook — checkout.session.completed", () => {
  it("binds workspace, upserts subscription, marks plan=monitor", async () => {
    const { deps, spies } = buildDeps({ bindingVia: "latest" });
    const out = await handleBillingWebhook(checkoutCompletedEvent(), deps);
    expect(out.kind).toBe("processed");
    if (out.kind === "processed") {
      expect(out.details["via"]).toBe("latest");
      expect(out.details["workspaceId"]).toBe(WS);
    }
    expect(spies.upsert).toHaveBeenCalledTimes(1);
    const upsertArg = spies.upsert.mock.calls[0]?.[0] as UpsertSubscriptionArgs;
    expect(upsertArg.workspaceId).toBe(WS);
    expect(upsertArg.stripeCustomerId).toBe("cus_test_123");
    expect(upsertArg.stripeSubscriptionId).toBe("sub_test_456");
    expect(upsertArg.status).toBe("trialing");
    expect(upsertArg.cancelAtPeriodEnd).toBe(false);
    expect(upsertArg.trialEnd).toBeInstanceOf(Date);
    expect(spies.setPlan).toHaveBeenCalledWith(WS, "monitor");
  });

  it("routes the audit_run-prefixed reference through workspace-binding", async () => {
    const { deps } = buildDeps({ bindingVia: "audit_run" });
    const out = await handleBillingWebhook(
      checkoutCompletedEvent({
        clientReferenceId:
          "audit_run:55555555-1234-1234-1234-555555555555",
      }),
      deps,
    );
    expect(out.kind).toBe("processed");
    if (out.kind === "processed") expect(out.details["via"]).toBe("audit_run");
  });

  it("returns 'error' when required fields are missing", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      checkoutCompletedEvent({ subscriptionId: null }),
      deps,
    );
    expect(out.kind).toBe("error");
    expect(spies.upsert).not.toHaveBeenCalled();
    // markProcessed should NOT run on error — leaves processed_at NULL so
    // Stripe's retry (or the V1.5 sweep) can pick it up.
    expect(spies.markProcessed).not.toHaveBeenCalled();
  });
});

describe("handleBillingWebhook — subscription lifecycle", () => {
  it("updates subscription on `customer.subscription.updated`", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "active",
        priceId: "price_test_monthly",
        cancelAtPeriodEnd: false,
      }),
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.update).toHaveBeenCalledTimes(1);
    const updateArg = spies.update.mock.calls[0]?.[0] as UpdateSubscriptionByStripeIdArgs;
    expect(updateArg.status).toBe("active");
    expect(updateArg.priceId).toBe("price_test_monthly");
    expect(updateArg.currentPeriodEnd).toBeInstanceOf(Date);
  });

  it("handles `customer.subscription.created` the same way", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      subscriptionEvent("customer.subscription.created"),
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.update).toHaveBeenCalledTimes(1);
  });

  it("ignores subscription updates that arrive before checkout (no row to update)", async () => {
    const { deps, spies } = buildDeps({ updateReturns: null });
    const out = await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated"),
      deps,
    );
    expect(out.kind).toBe("ignored");
    // Still marks processed — re-delivery will re-fire and find the row.
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
  });

  it("on subscription.deleted, sets canceled + downgrades workspace plan", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      subscriptionEvent("customer.subscription.deleted", {
        status: "canceled",
      }),
      deps,
    );
    expect(out.kind).toBe("processed");
    const updateArg = spies.update.mock.calls[0]?.[0] as UpdateSubscriptionByStripeIdArgs;
    expect(updateArg.status).toBe("canceled");
    expect(updateArg.cancelAtPeriodEnd).toBe(true);
    expect(spies.setPlan).toHaveBeenCalledWith(WS, "free_audit");
  });
});

describe("handleBillingWebhook — other event types", () => {
  it("ignores unhandled event types but still marks processed", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      {
        id: "evt_test_other",
        type: "customer.created",
        data: { object: {} },
      } as unknown as Stripe.Event,
      deps,
    );
    expect(out.kind).toBe("ignored");
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
  });

  it("logs and ignores invoice.payment_failed (V1 no-op)", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      {
        id: "evt_test_invoice",
        type: "invoice.payment_failed",
        data: { object: {} },
      } as unknown as Stripe.Event,
      deps,
    );
    expect(out.kind).toBe("ignored");
    expect(spies.upsert).not.toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
  });
});
