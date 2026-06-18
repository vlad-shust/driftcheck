// src/lib/billing/webhook.test.ts

import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import {
  handleBillingWebhook,
  type WebhookDeps,
  type UpsertSubscriptionArgs,
  type UpdateSubscriptionByStripeIdArgs,
  type SubscriptionStatus,
} from "./webhook";
import type { BindWorkspaceDeps } from "./workspace-binding";
import {
  AuditRunId,
  StripeSubscriptionId,
  UserId,
  WorkspaceId,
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
    markPastDue: ReturnType<typeof vi.fn>;
    setPlan: ReturnType<typeof vi.fn>;
    sendTrialWelcome: ReturnType<typeof vi.fn>;
    sendSubscriptionActive: ReturnType<typeof vi.fn>;
    fulfillRerun: ReturnType<typeof vi.fn>;
    fulfillPaidAudit: ReturnType<typeof vi.fn>;
    fulfillMonitorTrialFirstScan: ReturnType<typeof vi.fn>;
  };
}

function buildDeps(opts: {
  claim?: boolean;
  /** Pass `null` explicitly to simulate "no row matched" from the UPDATE. */
  updateReturns?: WorkspaceId | null;
  /** Previous status the existing subscription row held. Used to verify the
   *  trialing→active transition email logic. Defaults to `trialing`. */
  previousStatus?: SubscriptionStatus | null;
  /** Owner email returned alongside the update result. Defaults to a
   *  recognizable test value. Pass `null` to simulate a row without an
   *  associated user (shouldn't happen in prod, defensive). */
  ownerEmail?: string | null;
  /** WorkspaceId the markSubscriptionPastDue UPDATE returns. `null` simulates
   *  "no live row matched" (out-of-order / already terminal). Defaults to WS. */
  pastDueReturns?: WorkspaceId | null;
  bindingVia?: "audit_run" | "latest" | "stub";
} = {}): DepsWithSpies {
  const tryClaim = vi.fn(async () => opts.claim ?? true);
  const markProcessed = vi.fn(async () => undefined);
  const upsert = vi.fn(async (_args: UpsertSubscriptionArgs) => undefined);
  const updateWorkspaceId =
    "updateReturns" in opts ? opts.updateReturns ?? null : WS;
  const previousStatus =
    "previousStatus" in opts
      ? opts.previousStatus ?? null
      : ("trialing" as const);
  const ownerEmail =
    "ownerEmail" in opts ? opts.ownerEmail ?? null : "founder@example.com";
  const pastDueWorkspaceId =
    "pastDueReturns" in opts ? opts.pastDueReturns ?? null : WS;
  const markPastDue = vi.fn(async (_id: StripeSubscriptionId) => ({
    workspaceId: pastDueWorkspaceId,
  }));
  const update = vi.fn(
    async (_args: UpdateSubscriptionByStripeIdArgs) => ({
      workspaceId: updateWorkspaceId,
      previousStatus,
      ownerEmail,
    }),
  );
  const setPlan = vi.fn(async () => undefined);
  const sendTrialWelcome = vi.fn(async () => undefined);
  const sendSubscriptionActive = vi.fn(async () => undefined);
  const fulfillRerun = vi.fn(async () => ({ newRunId: AuditRunId("new-run") }));
  const fulfillPaidAudit = vi.fn(async () => ({
    auditRunId: AuditRunId("paid-run"),
  }));
  const fulfillMonitorTrialFirstScan = vi.fn(async () => ({
    auditRunId: AuditRunId("monitor-trial-run"),
  }));
  const deps: WebhookDeps = {
    tryClaimEvent: tryClaim,
    markEventProcessed: markProcessed,
    bindingDeps: makeBindingDeps(opts.bindingVia),
    upsertSubscription: upsert,
    updateSubscriptionByStripeId: update,
    markSubscriptionPastDue: markPastDue,
    setWorkspacePlan: setPlan,
    sendTrialWelcome,
    sendSubscriptionActive,
    fulfillRerun,
    fulfillPaidAudit,
    fulfillMonitorTrialFirstScan,
  };
  return {
    deps,
    spies: {
      tryClaim,
      markProcessed,
      upsert,
      update,
      markPastDue,
      setPlan,
      sendTrialWelcome,
      sendSubscriptionActive,
      fulfillRerun,
      fulfillPaidAudit,
      fulfillMonitorTrialFirstScan,
    },
  };
}

function rerunCheckoutEvent(overrides: {
  id?: string;
  auditRunId?: string;
  type?: string;
  paymentStatus?: string;
} = {}): Stripe.Event {
  const arid = overrides.auditRunId ?? "55555555-1234-4234-8234-555555555555";
  return {
    id: overrides.id ?? "evt_test_rerun_1",
    type: overrides.type ?? "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_rerun",
        mode: "payment",
        status: "complete",
        payment_status: overrides.paymentStatus ?? "paid",
        metadata: { kind: "rerun", audit_run_id: arid },
        client_reference_id: `rerun:${arid}`,
        // Deliberately NO `subscription` — the old path would 500 here.
      },
    },
  } as unknown as Stripe.Event;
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
    // Lifecycle email — fires once at trial start.
    expect(spies.sendTrialWelcome).toHaveBeenCalledTimes(1);
    const trialArg = spies.sendTrialWelcome.mock.calls[0]?.[0] as {
      to: string;
      trialEndsAt: Date;
    };
    expect(trialArg.to).toBe("founder@example.com");
    expect(trialArg.trialEndsAt).toBeInstanceOf(Date);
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

function paidAuditCheckoutEvent(overrides: {
  id?: string;
  auditRunId?: string;
  email?: string | null;
  type?: string;
  paymentStatus?: string;
} = {}): Stripe.Event {
  const arid = overrides.auditRunId ?? "66666666-1234-4234-8234-666666666666";
  return {
    id: overrides.id ?? "evt_test_paid_audit_1",
    type: overrides.type ?? "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_paid_audit",
        mode: "payment",
        status: "complete",
        payment_status: overrides.paymentStatus ?? "paid",
        metadata: { kind: "paid_audit", audit_run_id: arid },
        client_reference_id: `paid_audit:${arid}`,
        customer_details: { email: overrides.email ?? "buyer@example.com" },
        // Deliberately NO `subscription` — the subscription path would 500.
      },
    },
  } as unknown as Stripe.Event;
}

describe("handleBillingWebhook — paid entry audit", () => {
  it("routes a paid_audit session to fulfillPaidAudit, not the subscription path", async () => {
    const { deps, spies } = buildDeps();
    const arid = "66666666-1234-4234-8234-666666666666";
    const out = await handleBillingWebhook(
      paidAuditCheckoutEvent({ auditRunId: arid }),
      deps,
    );
    expect(out.kind).toBe("processed");
    if (out.kind === "processed") {
      expect(out.details["kind"]).toBe("paid_audit");
    }
    expect(spies.fulfillPaidAudit).toHaveBeenCalledTimes(1);
    const arg = spies.fulfillPaidAudit.mock.calls[0]?.[0] as {
      sessionId: string;
      auditRunId: string;
      collectedEmail: string | null;
    };
    expect(arg.auditRunId).toBe(arid);
    expect(arg.collectedEmail).toBe("buyer@example.com");
    // Must NOT go through the subscription checkout handler.
    expect(spies.upsert).not.toHaveBeenCalled();
    expect(spies.setPlan).not.toHaveBeenCalled();
  });

  it("marks the event processed after fulfilling", async () => {
    const { deps, spies } = buildDeps();
    await handleBillingWebhook(paidAuditCheckoutEvent(), deps);
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
  });
});

describe("handleBillingWebhook — payment_status gate (delayed payments)", () => {
  it("does NOT fulfill a paid_audit session whose payment_status is unpaid", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      paidAuditCheckoutEvent({ paymentStatus: "unpaid" }),
      deps,
    );
    // Ignored (not fulfilled) — a delayed method can still fail; we wait for
    // checkout.session.async_payment_succeeded.
    expect(out.kind).toBe("ignored");
    expect(spies.fulfillPaidAudit).not.toHaveBeenCalled();
  });

  it("does NOT fulfill a rerun session whose payment_status is unpaid", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      rerunCheckoutEvent({ paymentStatus: "unpaid" }),
      deps,
    );
    expect(out.kind).toBe("ignored");
    expect(spies.fulfillRerun).not.toHaveBeenCalled();
  });

  it("fulfills a paid_audit on checkout.session.async_payment_succeeded once paid", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      paidAuditCheckoutEvent({
        id: "evt_async_paid_audit_1",
        type: "checkout.session.async_payment_succeeded",
        paymentStatus: "paid",
      }),
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.fulfillPaidAudit).toHaveBeenCalledTimes(1);
  });

  it("fulfills a rerun on checkout.session.async_payment_succeeded once paid", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      rerunCheckoutEvent({
        id: "evt_async_rerun_1",
        type: "checkout.session.async_payment_succeeded",
        paymentStatus: "paid",
      }),
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.fulfillRerun).toHaveBeenCalledTimes(1);
  });
});

function monitorTrialCheckoutEvent(overrides: {
  id?: string;
  auditRunId?: string;
  email?: string | null;
} = {}): Stripe.Event {
  const arid = overrides.auditRunId ?? "77777777-1234-4234-8234-777777777777";
  return {
    id: overrides.id ?? "evt_test_monitor_trial_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_monitor_trial",
        mode: "subscription",
        metadata: { kind: "monitor_trial", audit_run_id: arid },
        client_reference_id: `audit_run:${arid}`,
        customer_details: { email: overrides.email ?? "founder@example.com" },
        customer: "cus_test_123",
        subscription: "sub_test_456",
      },
    },
  } as unknown as Stripe.Event;
}

// A post-paid-audit /upgrade subscribe: subscription mode, but its metadata
// rides on `subscription_data` only — the top-level `session.metadata` is empty.
// It must bind like any subscribe yet NEVER re-fire its already-completed audit.
function upgradeSubscribeEvent(): Stripe.Event {
  const arid = "88888888-1234-4234-8234-888888888888";
  return {
    id: "evt_test_upgrade_sub_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_upgrade_sub",
        mode: "subscription",
        metadata: null,
        client_reference_id: `audit_run:${arid}`,
        customer_details: { email: "founder@example.com" },
        customer: "cus_test_123",
        subscription: "sub_test_456",
      },
    },
  } as unknown as Stripe.Event;
}

describe("handleBillingWebhook — monitor trial first scan", () => {
  it("binds the subscription AND fires the deferred free first scan", async () => {
    const { deps, spies } = buildDeps({ bindingVia: "audit_run" });
    const arid = "77777777-1234-4234-8234-777777777777";
    const out = await handleBillingWebhook(
      monitorTrialCheckoutEvent({ auditRunId: arid }),
      deps,
    );
    expect(out.kind).toBe("processed");
    if (out.kind === "processed") {
      expect(out.details["monitorTrialFirstScan"]).toBe(true);
    }
    // Normal subscription binding still happens.
    expect(spies.upsert).toHaveBeenCalledTimes(1);
    expect(spies.setPlan).toHaveBeenCalledWith(WS, "monitor");
    // AND the deferred free scan fires with the pending run id.
    expect(spies.fulfillMonitorTrialFirstScan).toHaveBeenCalledTimes(1);
    const arg = spies.fulfillMonitorTrialFirstScan.mock.calls[0]?.[0] as {
      sessionId: string;
      auditRunId: string;
    };
    expect(arg.auditRunId).toBe(arid);
  });

  it("does NOT fire the scan for a plain /upgrade subscribe", async () => {
    const { deps, spies } = buildDeps({ bindingVia: "audit_run" });
    const out = await handleBillingWebhook(upgradeSubscribeEvent(), deps);
    expect(out.kind).toBe("processed");
    // Still a normal subscribe (binds workspace, sets plan)...
    expect(spies.upsert).toHaveBeenCalledTimes(1);
    expect(spies.setPlan).toHaveBeenCalledWith(WS, "monitor");
    // ...but the already-completed audit is never re-fired.
    expect(spies.fulfillMonitorTrialFirstScan).not.toHaveBeenCalled();
  });

  it("stays 'processed' when the scan fire throws (fail-open — no 500/retry/re-mail)", async () => {
    const { deps, spies } = buildDeps({ bindingVia: "audit_run" });
    spies.fulfillMonitorTrialFirstScan.mockRejectedValueOnce(
      new Error("inngest down"),
    );
    const out = await handleBillingWebhook(monitorTrialCheckoutEvent(), deps);
    // A throw must NOT 500 the webhook (which would make Stripe retry and the
    // non-idempotent trial-welcome email re-send). Swallowed → processed.
    expect(out.kind).toBe("processed");
    expect(spies.sendTrialWelcome).toHaveBeenCalledTimes(1);
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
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

  it("errors (→ Stripe retry) on subscription updates that arrive before checkout", async () => {
    const { deps, spies } = buildDeps({ updateReturns: null });
    const out = await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated"),
      deps,
    );
    // Out-of-order delivery: no row yet. Must NOT 200 — that would tell
    // Stripe to stop and the event's status/price_id would be lost. Return
    // error so Stripe retries; processed_at stays NULL for a clean re-claim.
    expect(out.kind).toBe("error");
    expect(spies.markProcessed).not.toHaveBeenCalled();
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

  it("fires subscription-active email on trialing → active transition", async () => {
    const { deps, spies } = buildDeps({
      previousStatus: "trialing",
      ownerEmail: "founder@example.com",
    });
    await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "active",
      }),
      deps,
    );
    expect(spies.sendSubscriptionActive).toHaveBeenCalledTimes(1);
    const arg = spies.sendSubscriptionActive.mock.calls[0]?.[0] as {
      to: string;
      nextBillAt: Date | null;
    };
    expect(arg.to).toBe("founder@example.com");
    expect(arg.nextBillAt).toBeInstanceOf(Date);
  });

  it("does NOT fire subscription-active when status was already active", async () => {
    const { deps, spies } = buildDeps({
      previousStatus: "active",
      ownerEmail: "founder@example.com",
    });
    await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "active",
      }),
      deps,
    );
    expect(spies.sendSubscriptionActive).not.toHaveBeenCalled();
  });

  it("does NOT fire subscription-active when new status is not active", async () => {
    const { deps, spies } = buildDeps({
      previousStatus: "active",
      ownerEmail: "founder@example.com",
    });
    await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "past_due",
      }),
      deps,
    );
    expect(spies.sendSubscriptionActive).not.toHaveBeenCalled();
  });

  it("fires subscription-active on past_due → active recovery", async () => {
    const { deps, spies } = buildDeps({
      previousStatus: "past_due",
      ownerEmail: "founder@example.com",
    });
    await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "active",
      }),
      deps,
    );
    expect(spies.sendSubscriptionActive).toHaveBeenCalledTimes(1);
  });

  it("skips subscription-active when ownerEmail is missing", async () => {
    const { deps, spies } = buildDeps({
      previousStatus: "trialing",
      ownerEmail: null,
    });
    await handleBillingWebhook(
      subscriptionEvent("customer.subscription.updated", {
        status: "active",
      }),
      deps,
    );
    expect(spies.sendSubscriptionActive).not.toHaveBeenCalled();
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

  it("ignores invoice.payment_failed with no subscription (one-off invoice)", async () => {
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
    expect(spies.markPastDue).not.toHaveBeenCalled();
  });

  it("invoice.payment_failed marks the subscription past_due", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      {
        id: "evt_test_invoice_failed",
        type: "invoice.payment_failed",
        data: { object: { subscription: "sub_test_1" } },
      } as unknown as Stripe.Event,
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.markPastDue).toHaveBeenCalledTimes(1);
    expect(spies.markPastDue).toHaveBeenCalledWith("sub_test_1");
    // Does NOT clobber period/price via the full update path.
    expect(spies.update).not.toHaveBeenCalled();
    expect(spies.markProcessed).toHaveBeenCalledTimes(1);
  });

  it("invoice.payment_failed resolves the subscription from parent.subscription_details", async () => {
    const { deps, spies } = buildDeps();
    const out = await handleBillingWebhook(
      {
        id: "evt_test_invoice_basil",
        type: "invoice.payment_failed",
        data: {
          object: {
            parent: { subscription_details: { subscription: "sub_basil_9" } },
          },
        },
      } as unknown as Stripe.Event,
      deps,
    );
    expect(out.kind).toBe("processed");
    expect(spies.markPastDue).toHaveBeenCalledWith("sub_basil_9");
  });

  it("invoice.payment_failed is a no-op when no live row matches (out-of-order)", async () => {
    const { deps, spies } = buildDeps({ pastDueReturns: null });
    const out = await handleBillingWebhook(
      {
        id: "evt_test_invoice_race",
        type: "invoice.payment_failed",
        data: { object: { subscription: "sub_missing" } },
      } as unknown as Stripe.Event,
      deps,
    );
    expect(out.kind).toBe("ignored");
    expect(spies.markPastDue).toHaveBeenCalledWith("sub_missing");
  });
});
