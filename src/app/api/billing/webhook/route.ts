// src/app/api/billing/webhook/route.ts
//
// Driftcheck billing webhook endpoint. Stripe POSTs events here for our
// merchant account; signature is verified against STRIPE_WEBHOOK_SECRET
// using the raw request body. Successful handler runs return 200;
// signature failures return 400 (Stripe stops retrying); handler errors
// return 500 (Stripe retries with exponential backoff up to 3 days).
//
// Set the endpoint in the Stripe Dashboard → Developers → Webhooks to
// `https://www.driftcheck.io/api/billing/webhook` and subscribe to (use the
// `www.` canonical host — the apex `driftcheck.io` 307-redirects to `www`
// and Stripe does not follow redirects, so an apex endpoint fails delivery):
//   - checkout.session.completed
//   - customer.subscription.created
//   - customer.subscription.updated
//   - customer.subscription.deleted
//   - invoice.payment_failed

import { NextRequest } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import { env } from "@/lib/env";
import {
  defaultWebhookDeps,
  handleBillingWebhook,
} from "@/lib/billing/webhook";
import { loggerSafe, scrubString } from "@/lib/log/safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return new Response("missing stripe-signature header", { status: 400 });
  }

  // Stripe's signature is computed over the raw request bytes — DO NOT
  // re-serialize via req.json(). `req.text()` returns the original body.
  const raw = await req.text();

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      raw,
      sig,
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[billing-webhook] signature verification failed",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return new Response("invalid signature", { status: 400 });
  }

  const result = await handleBillingWebhook(event, defaultWebhookDeps());

  switch (result.kind) {
    case "processed":
      // eslint-disable-next-line no-console
      console.info(
        "[billing-webhook] processed",
        loggerSafe({ eventId: event.id, ...result }),
      );
      return new Response("ok", { status: 200 });
    case "duplicate":
      // eslint-disable-next-line no-console
      console.info(
        "[billing-webhook] duplicate (already processed)",
        loggerSafe({ eventId: event.id, eventType: event.type }),
      );
      return new Response("ok", { status: 200 });
    case "ignored":
      return new Response("ok", { status: 200 });
    case "error":
      // eslint-disable-next-line no-console
      console.error(
        "[billing-webhook] handler error — Stripe will retry",
        loggerSafe({ eventId: event.id, ...result }),
      );
      return new Response("handler failed", { status: 500 });
  }
}
