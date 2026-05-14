// src/lib/billing/stripe.ts
//
// Driftcheck's own Stripe SDK client — distinct from the customer-side
// `src/lib/recon/stripe-client.ts`, which is a custom paginator that runs
// against the CUSTOMER's Stripe account using their sealed-box-encrypted
// restricted key. This file is the merchant client: it runs against
// DRIFTCHECK's merchant account using our STRIPE_SECRET_KEY and is used
// only for billing (Checkout, Customer Portal, our own webhooks).
//
// Lazy + memoized — matches `src/lib/email/resend-client.ts`. Tests can
// pass `deps.stripe` and skip the factory entirely.

import Stripe from "stripe";
import { env } from "@/lib/env";

let cached: Stripe | null = null;

// Stripe's SDK types `apiVersion` as a narrow union of dated literals
// (`LatestApiVersion`), not re-exported from the package entry. We pin
// the version in env (`STRIPE_API_VERSION=2025-08-27.basil`) and cast
// at the boundary — narrow types are nice in SDK call sites but not
// load-bearing for our config wiring.
type StripeOpts = ConstructorParameters<typeof Stripe>[1];

export function getStripe(): Stripe {
  if (cached !== null) return cached;
  const apiVersion = process.env["STRIPE_API_VERSION"];
  const opts: StripeOpts = { typescript: true };
  if (apiVersion) {
    (opts as unknown as { apiVersion: string }).apiVersion = apiVersion;
  }
  cached = new Stripe(env.STRIPE_SECRET_KEY, opts);
  return cached;
}

export type { Stripe };
