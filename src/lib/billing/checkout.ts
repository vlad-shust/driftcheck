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
    allow_promotion_codes: true,
    // EU customers expect VAT computed at checkout + B2B reverse-charge
    // when they supply a VAT ID. Both are env-gated so the flag stays off
    // until Stripe Tax is configured.
    ...(taxEnabled
      ? {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
          customer_update: { address: "auto", name: "auto" },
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
