// scripts/dev-seed.ts
//
// Insert one fake user + workspace so /api/audit can be exercised end-to-end
// in dev. Idempotent — re-running upserts the same row.
//
// Run: `npm run seed`  (requires DATABASE_URL in .env.local)

import { config } from "dotenv";
config({ path: ".env.local" });

import { getDb } from "../src/lib/db/client";
import { users, workspaces } from "../src/lib/db/schema";
import { StripeAccountId as toStripeAccountId } from "../src/lib/types/brand";

// Stub Stripe account id for the seed row. Required because migration 0001
// declares (owner_user_id, stripe_account_id) UNIQUE NULLS NOT DISTINCT —
// re-running the seed without this would conflict on (id, NULL).
const SEED_STRIPE_ACCOUNT_ID = "acct_seed_placeholder";

async function main(): Promise<void> {
  const db = getDb();
  const userRow = (
    await db
      .insert(users)
      .values({ email: "dev@stripetruth.local" })
      .onConflictDoUpdate({
        target: users.email,
        set: { lastLoginAt: new Date() },
      })
      .returning({ id: users.id, email: users.email })
  )[0];
  if (!userRow) throw new Error("user upsert returned no row");

  const wsRow = (
    await db
      .insert(workspaces)
      .values({
        ownerUserId: userRow.id,
        stripeAccountId: toStripeAccountId(SEED_STRIPE_ACCOUNT_ID),
        plan: "free_audit",
        displayName: "Dev workspace",
      })
      .onConflictDoUpdate({
        target: [workspaces.ownerUserId, workspaces.stripeAccountId],
        set: { displayName: "Dev workspace" },
      })
      .returning({ id: workspaces.id })
  )[0];
  if (!wsRow) throw new Error("workspace insert returned no row");

  // eslint-disable-next-line no-console
  console.log("seeded:", { user: userRow, workspaceId: wsRow.id });
  process.exit(0);
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error("seed failed:", err);
  process.exit(1);
});
