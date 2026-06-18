// src/lib/billing/checkout.ts
//
// Pure helper that builds a Stripe Checkout Session config for the $29/mo
// monitor with a no-card 14-day trial, then creates it via the injected
// Stripe SDK. The route handler / Server Action is thin — all the
// non-obvious Stripe wiring lives here so it's unit-testable without
// hitting the network.
//
// Trial mechanics (per Spec 1 user decision):
//   - `subscription_data.trial_period_days = 14`
//   - `payment_method_collection: 'if_required'` — no card upfront
//   - At trial end, Stripe transitions the subscription to `past_due`
//     (or sends `invoice.payment_failed` if it tries to charge). Spec 3
//     webhook handler reacts; Spec 5 digest prompts the user to add a card
//     via Customer Portal.
//
// Workspace binding is *not* done here. The audit_run UUID is stashed in
// `metadata.audit_run_id` and read back by the Spec 3 webhook handler,
// which is the canonical place to find the right workspace + set the
// session cookie.

import type Stripe from "stripe";
import { getStripe } from "./stripe";
import { MONITOR_TRIAL_DAYS } from "@/lib/brand";

export interface CreateCheckoutArgs {
  /** Customer email — pre-fills the Stripe Checkout form. */
  email: string;
  /** Price ID for the monitor subscription (env.STRIPE_PRICE_ID_MONTHLY). */
  priceId: string;
  /** Origin (`https://driftcheck.io`) used to build success/cancel URLs. */
  origin: string;
  /** Optional — the audit_run UUID that led the user to /upgrade. Used by
   *  the Spec 3 webhook handler to bind the subscription to the right
   *  workspace when one user has multiple workspaces. */
  auditRunId?: string;
}

export interface CreateCheckoutDeps {
  stripe?: Pick<Stripe, "checkout">;
}

export interface CreateCheckoutResult {
  url: string;
  sessionId: string;
}

export async function createCheckoutSession(
  args: CreateCheckoutArgs,
  deps: CreateCheckoutDeps = {},
): Promise<CreateCheckoutResult> {
  const stripe = deps.stripe ?? getStripe();

  // STRIPE_AUTOMATIC_TAX is an env-driven opt-in. Stripe Tax must be
  // configured in the Dashboard (Settings → Tax) before flipping this on,
  // otherwise the Checkout call fails. Defaulting off keeps sandbox and
  // pre-live setups working; live mode flips it on after Tax registration.
  const taxEnabled = process.env["STRIPE_AUTOMATIC_TAX"] === "true";

  // A2 — credit the paid audit toward month 1. When a one-time "$20 off"
  // coupon is configured, apply it to the monitor subscription so the first
  // post-trial invoice is reduced by the audit price (every caller of this
  // helper arrives from a paid /upgrade audit_run). Unset → no credit, and we
  // fall back to letting the user paste a promo code. Stripe Checkout rejects
  // `discounts` and `allow_promotion_codes` together, so it's strictly one.
  const firstMonthCoupon = process.env["STRIPE_COUPON_FIRST_MONTH"];

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "subscription",
    line_items: [{ price: args.priceId, quantity: 1 }],
    customer_email: args.email,
    payment_method_collection: "if_required",
    subscription_data: {
      trial_period_days: MONITOR_TRIAL_DAYS,
      ...(args.auditRunId
        ? { metadata: { audit_run_id: args.auditRunId } }
        : {}),
    },
    // Prefixed so the Stripe dashboard reads `audit_run:<uuid>` instead of
    // a bare UUID — disambiguates from a future user/workspace reference.
    ...(args.auditRunId
      ? { client_reference_id: `audit_run:${args.auditRunId}` }
      : {}),
    ...(firstMonthCoupon
      ? { discounts: [{ coupon: firstMonthCoupon }] }
      : { allow_promotion_codes: true }),
    // EU customers expect VAT computed at checkout + B2B reverse-charge
    // when they supply a VAT ID. Both are env-gated so the flag stays off
    // until Stripe Tax is configured. Do NOT add `customer_update` here:
    // Stripe rejects it unless a `customer` id is passed (we pass
    // `customer_email`, so Checkout creates the customer and saves the
    // collected address automatically) — including it 400s every checkout.
    ...(taxEnabled
      ? {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
        }
      : {}),
    // success_url MUST land on a Route Handler, not the /account page —
    // Next.js 16 forbids `cookies().set()` during Server Component render,
    // and we need to issue the session cookie before /account loads.
    success_url: `${args.origin}/api/billing/redeem-success?welcome=1&session_id={CHECKOUT_SESSION_ID}`,
    // cancel_url preserves the audit_run so the /upgrade page-level gate
    // (which requires audit_run) lets the user back in. Falls back to the
    // bare path when no audit_run was provided.
    cancel_url: args.auditRunId
      ? `${args.origin}/upgrade?audit_run=${args.auditRunId}&canceled=1`
      : `${args.origin}/upgrade?canceled=1`,
  };

  const session = await stripe.checkout.sessions.create(params);
  if (!session.url) {
    throw new Error("Stripe Checkout returned no URL");
  }
  return { url: session.url, sessionId: session.id };
}

export interface CreateAuditCheckoutArgs {
  /** Customer email — prefills Checkout when known. Null lets Stripe collect one
   *  at payment (bound back to the owner during fulfillment) for an intake that
   *  somehow carried no email. */
  email?: string | null;
  /** One-time price id: $12.99 key-only (env.STRIPE_PRICE_ID_RERUN) or $20
   *  key+CSV (env.STRIPE_PRICE_ID_CSV_AUDIT), chosen by the caller from whether
   *  a CSV was attached. */
  priceId: string;
  /** Origin (`https://driftcheck.io`) used to build success/cancel URLs. */
  origin: string;
  /** The pending audit_run created at intake finalize, whose pipeline fire was
   *  deferred behind this payment. Carried so fulfillment can resolve it. */
  auditRunId: string;
  /** Which tier the user was buying, so a cancel reopens the intake modal on
   *  the same tier (key vs key+CSV). Defaults to "key". */
  tier?: "key" | "data";
}

/**
 * Build a one-time Checkout Session for a PAID ENTRY audit — the first scan of a
 * freshly-submitted audit, gated behind payment instead of running free.
 *
 * Unlike the re-run path this does not re-run a *completed* audit: the
 * audit_run already exists at `status: "pending"` (created during intake
 * finalize) and its recon→pdf→email pipeline was deferred. On success Stripe
 * redirects to `audit-success`, which verifies payment then fires the deferred
 * pipeline. The `paid_audit:` reference + `kind: "paid_audit"` metadata let the
 * webhook backstop and the success route recognize this vs. the subscription
 * checkout and the re-run.
 */
export async function createAuditCheckoutSession(
  args: CreateAuditCheckoutArgs,
  deps: CreateCheckoutDeps = {},
): Promise<CreateCheckoutResult> {
  const stripe = deps.stripe ?? getStripe();

  const taxEnabled = process.env["STRIPE_AUTOMATIC_TAX"] === "true";

  const auditMeta = { kind: "paid_audit", audit_run_id: args.auditRunId };

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: [{ price: args.priceId, quantity: 1 }],
    // Prefill when we have it; omit so Stripe collects one otherwise. Email is
    // required at intake today, so this is virtually always present.
    ...(args.email ? { customer_email: args.email } : {}),
    client_reference_id: `paid_audit:${args.auditRunId}`,
    // Read back by both the success route and the webhook backstop to route this
    // session to paid-audit fulfillment. Mirror onto the PaymentIntent so it's
    // visible on the charge in the dashboard.
    metadata: auditMeta,
    payment_intent_data: { metadata: auditMeta },
    allow_promotion_codes: true,
    ...(taxEnabled
      ? {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
        }
      : {}),
    success_url: `${args.origin}/api/billing/audit-success?session_id={CHECKOUT_SESSION_ID}`,
    // Cancel returns to the landing intake modal (NOT the run's status page,
    // which would show a misleading "scanning" state for a run that never got
    // paid). The modal reopens on the same tier and shows a "payment canceled"
    // notice. The orphan `pending` run is harmless — it never fires without
    // payment.
    cancel_url: `${args.origin}/?audit_canceled=1&tier=${args.tier ?? "key"}`,
  };

  const session = await stripe.checkout.sessions.create(params);
  if (!session.url) {
    throw new Error("Stripe Checkout returned no URL");
  }
  return { url: session.url, sessionId: session.id };
}

export interface CreateMonitorTrialCheckoutArgs {
  /** Customer email — prefills Checkout. Always present: presign forces the
   *  signed-in session email for the monitor-trial flow. */
  email: string;
  /** Monitor subscription price id (env.STRIPE_PRICE_ID_MONTHLY). */
  priceId: string;
  /** Origin (`https://driftcheck.io`) used to build success/cancel URLs. */
  origin: string;
  /** The pending audit_run created at intake finalize, whose first-scan fire was
   *  deferred behind this card-required trial. Carried so the webhook + success
   *  route can fire it free on completion. */
  auditRunId: string;
}

/**
 * Build the Checkout Session for the MONITOR-TRIAL onboarding: a signed-in user
 * who ran the new "Run your first scan" funnel. Unlike `createCheckoutSession`
 * (the post-paid-audit `/upgrade` subscribe), this one:
 *   - REQUIRES a card up front (`payment_method_collection: "always"`) — the
 *     trial only starts once a payment method is on file, so a `complete`
 *     session is proof a card was attached. Nothing is charged until trial end.
 *   - tags the SESSION (top-level `metadata.kind = "monitor_trial"`) so the
 *     webhook / success route fire the deferred free first scan. `/upgrade`
 *     puts metadata only on `subscription_data`, so it never matches and its
 *     already-completed audit is never re-fired.
 *   - applies NO coupon (there is no paid audit to credit; the scan is free).
 *
 * Workspace binding is done webhook-side via `client_reference_id`, same as the
 * other subscription path.
 */
export async function createMonitorTrialCheckoutSession(
  args: CreateMonitorTrialCheckoutArgs,
  deps: CreateCheckoutDeps = {},
): Promise<CreateCheckoutResult> {
  const stripe = deps.stripe ?? getStripe();

  const taxEnabled = process.env["STRIPE_AUTOMATIC_TAX"] === "true";

  const trialMeta = { kind: "monitor_trial", audit_run_id: args.auditRunId };

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "subscription",
    line_items: [{ price: args.priceId, quantity: 1 }],
    customer_email: args.email,
    payment_method_collection: "always",
    subscription_data: {
      trial_period_days: MONITOR_TRIAL_DAYS,
      metadata: trialMeta,
    },
    metadata: trialMeta,
    client_reference_id: `audit_run:${args.auditRunId}`,
    ...(taxEnabled
      ? {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
        }
      : {}),
    // Reuses the subscription success route (sets the session cookie + lands on
    // /account?welcome=1). The user is already signed in here, so the cookie
    // re-set is a harmless no-op; the route also fires the first scan fast-path.
    success_url: `${args.origin}/api/billing/redeem-success?welcome=1&session_id={CHECKOUT_SESSION_ID}`,
    // Cancel returns to the landing trial modal (NOT /upgrade). The orphan
    // pending run never fires without a completed subscription — harmless.
    cancel_url: `${args.origin}/?monitor_trial_canceled=1`,
  };

  const session = await stripe.checkout.sessions.create(params);
  if (!session.url) {
    throw new Error("Stripe Checkout returned no URL");
  }
  return { url: session.url, sessionId: session.id };
}

export interface CreateRerunCheckoutArgs {
  /** Customer email — pre-fills the Stripe Checkout form when known. Re-fetched
   *  from the originating audit_run owner server-side; never trusted from the
   *  client. Optional: audits run without an email have none on file, so we let
   *  Stripe collect one at payment (bound back to the owner during fulfillment). */
  email?: string | null;
  /** One-time price ID for a $12.99 audit re-run (env.STRIPE_PRICE_ID_RERUN). */
  priceId: string;
  /** Origin (`https://driftcheck.io`) used to build success/cancel URLs. */
  origin: string;
  /** The completed audit_run UUID the user is re-running. Carried through so
   *  fulfillment can resolve workspace + audit and the cancel URL can return
   *  the user to their results page. */
  auditRunId: string;
}

/**
 * Build a one-time ($12.99) Checkout Session for re-running a completed audit.
 *
 * Unlike the subscription path, this is `mode: "payment"` — Stripe collects a
 * card and charges once. On success Stripe redirects to `rerun-success`, which
 * verifies payment then spins a fresh audit_run. The `rerun:` reference +
 * `kind: "rerun"` metadata let the webhook backstop and the success route both
 * recognize this as a re-run (vs. the subscription checkout).
 */
export async function createRerunCheckoutSession(
  args: CreateRerunCheckoutArgs,
  deps: CreateCheckoutDeps = {},
): Promise<CreateCheckoutResult> {
  const stripe = deps.stripe ?? getStripe();

  const taxEnabled = process.env["STRIPE_AUTOMATIC_TAX"] === "true";

  const rerunMeta = { kind: "rerun", audit_run_id: args.auditRunId };

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: [{ price: args.priceId, quantity: 1 }],
    // Prefill when we have it; omit so Stripe shows + collects an email field
    // for audits that ran anonymously. Stripe always captures one at payment.
    ...(args.email ? { customer_email: args.email } : {}),
    client_reference_id: `rerun:${args.auditRunId}`,
    // Metadata is read back by both the success route and the webhook
    // backstop to route this session to rerun fulfillment. Mirror it onto the
    // PaymentIntent so it's also visible on the charge in the dashboard.
    metadata: rerunMeta,
    payment_intent_data: { metadata: rerunMeta },
    allow_promotion_codes: true,
    ...(taxEnabled
      ? {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
        }
      : {}),
    success_url: `${args.origin}/api/billing/rerun-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${args.origin}/audits/${args.auditRunId}?rerun_canceled=1`,
  };

  const session = await stripe.checkout.sessions.create(params);
  if (!session.url) {
    throw new Error("Stripe Checkout returned no URL");
  }
  return { url: session.url, sessionId: session.id };
}
