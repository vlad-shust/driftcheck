// src/lib/billing/checkout.test.ts

import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import {
  createCheckoutSession,
  createAuditCheckoutSession,
  createMonitorTrialCheckoutSession,
} from "./checkout";

function stubStripe(
  url: string | null = "https://checkout.stripe.com/c/test_123",
): {
  stripe: Pick<Stripe, "checkout">;
  create: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn(
    async (
      params: Stripe.Checkout.SessionCreateParams,
    ): Promise<Stripe.Checkout.Session> => {
      void params;
      return {
        id: "cs_test_session_abc",
        url,
      } as unknown as Stripe.Checkout.Session;
    },
  );
  const stripe = {
    checkout: { sessions: { create } },
  } as unknown as Pick<Stripe, "checkout">;
  return { stripe, create };
}

const BASE_ARGS = {
  email: "founder@example.com",
  priceId: "price_test_monthly",
  origin: "https://driftcheck.io",
};

describe("createCheckoutSession", () => {
  it("returns the url + session id from Stripe", async () => {
    const { stripe } = stubStripe();
    const out = await createCheckoutSession(BASE_ARGS, { stripe });
    expect(out.url).toBe("https://checkout.stripe.com/c/test_123");
    expect(out.sessionId).toBe("cs_test_session_abc");
  });

  it("builds a subscription session with 14-day trial and no-card collection", async () => {
    const { stripe, create } = stubStripe();
    await createCheckoutSession(BASE_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.mode).toBe("subscription");
    expect(params.payment_method_collection).toBe("if_required");
    expect(params.subscription_data?.trial_period_days).toBe(14);
    expect(params.customer_email).toBe("founder@example.com");
    expect(params.line_items?.[0]?.price).toBe("price_test_monthly");
    expect(params.line_items?.[0]?.quantity).toBe(1);
  });

  it("applies the first-month credit coupon when configured (no promo codes)", async () => {
    const prev = process.env["STRIPE_COUPON_FIRST_MONTH"];
    process.env["STRIPE_COUPON_FIRST_MONTH"] = "coupon_first_month_20";
    try {
      const { stripe, create } = stubStripe();
      await createCheckoutSession(BASE_ARGS, { stripe });
      const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
      expect(params.discounts).toEqual([{ coupon: "coupon_first_month_20" }]);
      expect(params.allow_promotion_codes).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env["STRIPE_COUPON_FIRST_MONTH"];
      else process.env["STRIPE_COUPON_FIRST_MONTH"] = prev;
    }
  });

  it("falls back to promotion codes when no first-month coupon is set", async () => {
    const prev = process.env["STRIPE_COUPON_FIRST_MONTH"];
    delete process.env["STRIPE_COUPON_FIRST_MONTH"];
    try {
      const { stripe, create } = stubStripe();
      await createCheckoutSession(BASE_ARGS, { stripe });
      const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
      expect(params.allow_promotion_codes).toBe(true);
      expect(params.discounts).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env["STRIPE_COUPON_FIRST_MONTH"];
      else process.env["STRIPE_COUPON_FIRST_MONTH"] = prev;
    }
  });

  it("enables automatic tax WITHOUT customer_update (which 400s when no customer is set)", async () => {
    const prev = process.env["STRIPE_AUTOMATIC_TAX"];
    process.env["STRIPE_AUTOMATIC_TAX"] = "true";
    try {
      const { stripe, create } = stubStripe();
      await createCheckoutSession(BASE_ARGS, { stripe });
      const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
      expect(params.automatic_tax).toEqual({ enabled: true });
      expect(params.tax_id_collection).toEqual({ enabled: true });
      // We pass customer_email (Checkout creates the customer), so customer_update
      // is invalid and would 400 the call. It must never be present.
      expect(params.customer_update).toBeUndefined();
      expect(params.customer).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env["STRIPE_AUTOMATIC_TAX"];
      else process.env["STRIPE_AUTOMATIC_TAX"] = prev;
    }
  });

  it("threads audit_run_id into metadata + client_reference_id + cancel_url", async () => {
    const { stripe, create } = stubStripe();
    await createCheckoutSession(
      { ...BASE_ARGS, auditRunId: "11111111-2222-3333-4444-555555555555" },
      { stripe },
    );
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.client_reference_id).toBe(
      "audit_run:11111111-2222-3333-4444-555555555555",
    );
    expect(params.subscription_data?.metadata?.["audit_run_id"]).toBe(
      "11111111-2222-3333-4444-555555555555",
    );
    // cancel_url must carry audit_run so the page-level gate on /upgrade
    // (which requires audit_run) lets the user back in after a cancel.
    expect(params.cancel_url).toBe(
      "https://driftcheck.io/upgrade?audit_run=11111111-2222-3333-4444-555555555555&canceled=1",
    );
  });

  it("omits audit_run binding when not provided", async () => {
    const { stripe, create } = stubStripe();
    await createCheckoutSession(BASE_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.client_reference_id).toBeUndefined();
    expect(params.subscription_data?.metadata).toBeUndefined();
  });

  it("builds success/cancel URLs against the origin", async () => {
    const { stripe, create } = stubStripe();
    await createCheckoutSession(BASE_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.success_url).toBe(
      "https://driftcheck.io/api/billing/redeem-success?welcome=1&session_id={CHECKOUT_SESSION_ID}",
    );
    expect(params.cancel_url).toBe("https://driftcheck.io/upgrade?canceled=1");
  });

  it("throws if Stripe returns no URL", async () => {
    const { stripe } = stubStripe(null);
    await expect(
      createCheckoutSession(BASE_ARGS, { stripe }),
    ).rejects.toThrow(/no URL/i);
  });
});

describe("createAuditCheckoutSession", () => {
  const AUDIT_ARGS = {
    email: "founder@example.com",
    priceId: "price_audit_2000",
    origin: "https://driftcheck.io",
    auditRunId: "11111111-2222-3333-4444-555555555555",
  };

  it("is a one-time payment session tagged as a paid audit", async () => {
    const { stripe, create } = stubStripe();
    await createAuditCheckoutSession(AUDIT_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.mode).toBe("payment");
    expect(params.metadata?.["kind"]).toBe("paid_audit");
    expect(params.metadata?.["audit_run_id"]).toBe(AUDIT_ARGS.auditRunId);
    expect(params.client_reference_id).toBe(
      `paid_audit:${AUDIT_ARGS.auditRunId}`,
    );
    expect(params.success_url).toBe(
      "https://driftcheck.io/api/billing/audit-success?session_id={CHECKOUT_SESSION_ID}",
    );
  });

  it("cancel returns to the landing intake modal on the KEY tier by default", async () => {
    const { stripe, create } = stubStripe();
    await createAuditCheckoutSession(AUDIT_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    // NOT /audits/{id} — that page shows a misleading "scanning" state for a run
    // that was never paid. Cancel reopens the modal with a canceled notice.
    expect(params.cancel_url).toBe(
      "https://driftcheck.io/?audit_canceled=1&tier=key",
    );
  });

  it("cancel preserves the data (key+CSV) tier", async () => {
    const { stripe, create } = stubStripe();
    await createAuditCheckoutSession(
      { ...AUDIT_ARGS, tier: "data" },
      { stripe },
    );
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.cancel_url).toBe(
      "https://driftcheck.io/?audit_canceled=1&tier=data",
    );
  });
});

describe("createMonitorTrialCheckoutSession", () => {
  const TRIAL_ARGS = {
    email: "founder@example.com",
    priceId: "price_test_monthly",
    origin: "https://driftcheck.io",
    auditRunId: "11111111-2222-3333-4444-555555555555",
  };

  it("is a card-REQUIRED subscription with a 14-day trial", async () => {
    const { stripe, create } = stubStripe();
    await createMonitorTrialCheckoutSession(TRIAL_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.mode).toBe("subscription");
    // The whole point: a card must be on file before the trial starts (unlike
    // /upgrade's `if_required`), so a completed session proves a card attached.
    expect(params.payment_method_collection).toBe("always");
    expect(params.subscription_data?.trial_period_days).toBe(14);
    expect(params.customer_email).toBe("founder@example.com");
    expect(params.line_items?.[0]?.price).toBe("price_test_monthly");
  });

  it("tags the SESSION top-level metadata so the webhook fires the free scan", async () => {
    const { stripe, create } = stubStripe();
    await createMonitorTrialCheckoutSession(TRIAL_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.metadata?.["kind"]).toBe("monitor_trial");
    expect(params.metadata?.["audit_run_id"]).toBe(TRIAL_ARGS.auditRunId);
    expect(params.subscription_data?.metadata?.["kind"]).toBe("monitor_trial");
    expect(params.client_reference_id).toBe(
      `audit_run:${TRIAL_ARGS.auditRunId}`,
    );
  });

  it("applies NO coupon and NO promo codes (the first scan is already free)", async () => {
    const prev = process.env["STRIPE_COUPON_FIRST_MONTH"];
    process.env["STRIPE_COUPON_FIRST_MONTH"] = "coupon_first_month_20";
    try {
      const { stripe, create } = stubStripe();
      await createMonitorTrialCheckoutSession(TRIAL_ARGS, { stripe });
      const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
      expect(params.discounts).toBeUndefined();
      expect(params.allow_promotion_codes).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env["STRIPE_COUPON_FIRST_MONTH"];
      else process.env["STRIPE_COUPON_FIRST_MONTH"] = prev;
    }
  });

  it("success lands on redeem-success; cancel reopens the landing trial modal", async () => {
    const { stripe, create } = stubStripe();
    await createMonitorTrialCheckoutSession(TRIAL_ARGS, { stripe });
    const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
    expect(params.success_url).toBe(
      "https://driftcheck.io/api/billing/redeem-success?welcome=1&session_id={CHECKOUT_SESSION_ID}",
    );
    expect(params.cancel_url).toBe(
      "https://driftcheck.io/?monitor_trial_canceled=1",
    );
  });
});
