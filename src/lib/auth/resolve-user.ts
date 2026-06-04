// src/lib/auth/resolve-user.ts
//
// Single source of truth for "verified email → Driftcheck userId". An UPSERT on
// users.email: creates the user on first sight, bumps lastLoginAt otherwise.
// Shared by billing checkout redemption AND the sign-in factors (email OTP,
// Google) so every entry point canonicalizes identically and races safely
// against the one users.email unique constraint (see workspace-binding.ts).
//
// Callers must pass an email that has already been VERIFIED real (Stripe
// checkout, a delivered OTP, or a Google id_token with email_verified) — this
// only normalizes (trim + lowercase) and upserts; it is not an auth check.

import { getDb, type Db } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import type { UserId } from "@/lib/types/brand";

export interface ResolveUserDeps {
  db?: Db;
}

export async function resolveUserIdByEmail(
  email: string,
  deps: ResolveUserDeps = {},
): Promise<UserId> {
  const normalized = email.trim().toLowerCase();
  const db = deps.db ?? getDb();
  const rows = await db
    .insert(users)
    .values({ email: normalized })
    .onConflictDoUpdate({
      target: users.email,
      set: { lastLoginAt: new Date() },
    })
    .returning({ id: users.id });
  const r = rows[0];
  // Structurally impossible — insert-or-update always returns the row.
  if (!r) throw new Error("resolveUserIdByEmail: upsert returned no row");
  return r.id;
}
