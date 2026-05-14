// src/lib/billing/portal.ts
//
// Thin helper: given a workspaceId, returns the Stripe customer id of the
// active subscription row (or null if the webhook hasn't created one yet).
// Split out from actions.ts so it's testable in isolation and so portal
// look-up cost stays one indexed query, not the full account snapshot.

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { subscriptions } from "@/lib/db/schema";
import {
  StripeCustomerId,
  type WorkspaceId,
} from "@/lib/types/brand";

export async function getSubscriptionCustomerId(
  workspaceId: WorkspaceId,
): Promise<StripeCustomerId | null> {
  const db = getDb();
  const rows = await db
    .select({ customerId: subscriptions.stripeCustomerId })
    .from(subscriptions)
    .where(eq(subscriptions.workspaceId, workspaceId))
    .limit(1);
  const r = rows[0];
  return r ? StripeCustomerId(r.customerId) : null;
}
