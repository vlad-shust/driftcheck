// src/lib/billing/portal.ts
//
// Resolve a user's subscription for the /account surface (display + Billing
// Portal). Scoped to the USER, not a single workspace: a user with 2+ Stripe
// accounts has one workspace per account, and the subscription may live on an
// OLDER workspace than /account's newest-workspace pick. Looking up by
// workspace alone left such users stuck on "Setting up your subscription…"
// with the Portal button returning portal_unavailable despite live billing.

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  subscriptions,
  users,
  workspaces,
  type Subscription,
} from "@/lib/db/schema";
import { StripeCustomerId, type UserId } from "@/lib/types/brand";

// Prefer a live subscription (active > trialing > past_due > unpaid) over a
// terminal one, then the most recently created. With one sub per user this
// is a no-op; with several it surfaces the one that actually matters.
const SUB_STATUS_RANK = sql`CASE ${subscriptions.status}
        WHEN 'active' THEN 4
        WHEN 'trialing' THEN 3
        WHEN 'past_due' THEN 2
        WHEN 'unpaid' THEN 1
        ELSE 0
      END DESC`;

export async function getSubscriptionForUser(
  userId: UserId,
): Promise<Subscription | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(subscriptions)
    .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
    .where(
      and(eq(workspaces.ownerUserId, userId), isNull(workspaces.deletedAt)),
    )
    .orderBy(SUB_STATUS_RANK, desc(subscriptions.createdAt))
    .limit(1);
  const r = rows[0];
  return r ? r.subscriptions : null;
}

export async function getSubscriptionCustomerIdForUser(
  userId: UserId,
): Promise<StripeCustomerId | null> {
  const sub = await getSubscriptionForUser(userId);
  return sub ? StripeCustomerId(sub.stripeCustomerId) : null;
}

/**
 * A status Stripe still honors — starting a SECOND checkout for the same owner
 * while one of these is live would mint a duplicate subscription and
 * double-bill. Terminal statuses (canceled / incomplete / paused) do not block
 * a fresh subscribe. Pure + status-only so it's trivially testable.
 */
export function statusBlocksNewCheckout(
  status: Subscription["status"],
): boolean {
  return (
    status === "active" ||
    status === "trialing" ||
    status === "past_due" ||
    status === "unpaid"
  );
}

/**
 * Read-only (no user upsert): the live, checkout-blocking subscription for an
 * email's owner, if any. Mirrors getSubscriptionForUser's ranked query but
 * resolves the owner by email and returns null unless the top subscription is
 * one Stripe still honors. Used to guard /upgrade against double-subscribing.
 */
export async function getLiveSubscriptionByEmail(
  email: string,
): Promise<Subscription | null> {
  const db = getDb();
  const normalized = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(subscriptions)
    .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(and(eq(users.email, normalized), isNull(workspaces.deletedAt)))
    .orderBy(SUB_STATUS_RANK, desc(subscriptions.createdAt))
    .limit(1);
  const r = rows[0];
  const sub = r ? r.subscriptions : null;
  return sub && statusBlocksNewCheckout(sub.status) ? sub : null;
}
