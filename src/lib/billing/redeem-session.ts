// src/lib/billing/redeem-session.ts
//
// Pure helper that redeems a Stripe Checkout `session_id` returned to the
// success URL into a Driftcheck `userId`. Called from /account when the
// query param is present — issues the session cookie via a single
// authenticated bounce, then strips the param from the URL.
//
// Why bother (vs. just trusting the cookie set by the webhook)? The
// Spec 3 webhook handler does NOT set a cookie — it can't, it runs in a
// server-to-server context with no browser. The post-checkout redirect
// lands in the user's browser, but with no auth state. The session_id is
// the only thing tying the redirect to the just-completed checkout, so we
// re-fetch the session from Stripe (authoritative), look up the user by
// the captured email, and grant the cookie there.
//
// Replay safety: session_id is a one-way bearer for ~24h after checkout.
// Anyone who intercepts the URL can claim the cookie until then. Tradeoff
// accepted for V1 — magic-link verification on workspace mutation is the
// V1.5 hardening (CLAUDE.md H3). Within that window the attacker also
// needs the exact email to match a user; the cookie they receive is
// scoped to that user.
//
// Webhook race: Stripe redirects to success_url ~instantly, but the
// `checkout.session.completed` webhook can lag 1–3s. To avoid the race
// where the user lands on /account before the webhook has upserted their
// user row, the redemption helper itself UPSERTs by email
// (`onConflictDoUpdate` on the `users.email` unique constraint). The
// webhook later upserts the same row idempotently (lastLoginAt bump). No
// double-row risk — the unique constraint serializes both writers.

import type Stripe from "stripe";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { UserId } from "@/lib/types/brand";
import { getStripe } from "./stripe";
import { scrubString } from "@/lib/log/safe";

export interface RedeemArgs {
  /** Raw `?session_id=` value off the /account URL. */
  sessionId: string;
}

export interface RedeemDeps {
  retrieveSession?: (
    sessionId: string,
  ) => Promise<Stripe.Checkout.Session>;
  /** Default impl is an UPSERT (see file header). Returns null only if the
   *  upsert itself returned no row, which is structurally impossible —
   *  the `user_not_found` discriminant exists for test-injected mocks. */
  resolveUserIdByEmail?: (email: string) => Promise<UserId | null>;
}

export type RedeemResult =
  | { kind: "ok"; userId: UserId; email: string }
  | { kind: "invalid_session_id" }
  | { kind: "stripe_error"; message: string }
  | { kind: "wrong_mode" }
  | { kind: "incomplete" }
  | { kind: "no_email" }
  | { kind: "user_not_found"; email: string };

// Stripe Checkout session IDs are `cs_(test|live)_<suffix>` where the
// suffix is URL-safe alphanumeric + underscore. Conservative upper bound
// keeps the regex from accepting absurd inputs but doesn't reject
// future-longer IDs.
const SESSION_ID_RE = /^cs_(test|live)_[A-Za-z0-9_]{1,300}$/;

export async function redeemCheckoutSession(
  args: RedeemArgs,
  deps: RedeemDeps = {},
): Promise<RedeemResult> {
  if (!SESSION_ID_RE.test(args.sessionId)) {
    return { kind: "invalid_session_id" };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await (deps.retrieveSession ?? defaultRetrieveSession)(
      args.sessionId,
    );
  } catch (err) {
    return {
      kind: "stripe_error",
      message: scrubString(err instanceof Error ? err.message : String(err)),
    };
  }

  if (session.mode !== "subscription") return { kind: "wrong_mode" };

  // For trialing subs with `payment_method_collection: 'if_required'`,
  // `payment_status` is `no_payment_required`. `complete` covers paid
  // immediate-charge cases. Anything else (e.g. `open`, `expired`) means
  // the user bounced off Stripe without completing.
  if (
    session.status !== "complete" ||
    (session.payment_status !== "no_payment_required" &&
      session.payment_status !== "paid")
  ) {
    return { kind: "incomplete" };
  }

  // `customer_details.email` is what Stripe captured from the user typing
  // in Checkout. With `payment_method_collection: 'if_required'` (no-card
  // trials), Stripe may skip that field entirely and only keep the
  // pre-fill `customer_email` from the session params. Fall back to that.
  // Trim defensively before lowercasing — Stripe Checkout occasionally
  // returns trailing whitespace from the customer's form input, and we
  // match against the same email canonicalization in workspace-binding.
  const rawEmail =
    session.customer_details?.email ?? session.customer_email ?? null;
  const email = rawEmail?.trim().toLowerCase();
  if (!email) return { kind: "no_email" };

  const userId = await (
    deps.resolveUserIdByEmail ?? defaultResolveUserIdByEmail
  )(email);
  if (!userId) return { kind: "user_not_found", email };

  return { kind: "ok", userId, email };
}

async function defaultRetrieveSession(
  sessionId: string,
): Promise<Stripe.Checkout.Session> {
  return getStripe().checkout.sessions.retrieve(sessionId);
}

// UPSERT, not find — eliminates the Stripe-redirect-vs-webhook race
// described in the file header. The unique constraint on `users.email`
// serializes against the webhook handler's own upsert in
// workspace-binding.ts (same column, same conflict target). lastLoginAt
// bump on conflict matches the webhook handler's behavior.
async function defaultResolveUserIdByEmail(
  email: string,
): Promise<UserId | null> {
  const db = getDb();
  const rows = await db
    .insert(users)
    .values({ email })
    .onConflictDoUpdate({
      target: users.email,
      set: { lastLoginAt: new Date() },
    })
    .returning({ id: users.id });
  const r = rows[0];
  return r ? UserId(r.id) : null;
}
