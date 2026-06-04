// src/lib/billing/owner-email.ts
//
// Shared fulfillment helper: fill a workspace owner's email ONLY when it's
// currently blank — so a paid audit/re-run of an audit that ran anonymously
// (email is required at intake today, but legacy rows + edge cases exist) can
// still email the PDF. Never overwrites an existing address (that's the audit's
// real owner). Best-effort: a unique collision (the email already belongs to
// another user) is swallowed so a missed email delivery never fails a paid
// fulfillment — the on-page report still renders.

import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import type { WorkspaceId } from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";

export async function bindOwnerEmailIfMissing(
  workspaceId: WorkspaceId,
  email: string,
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  try {
    const db = getDb();
    // The owner is resolved via a scalar subquery on the workspace; the
    // isNull guard makes this a no-op when the owner already has an email.
    await db
      .update(users)
      .set({ email: normalized })
      .where(
        and(
          eq(
            users.id,
            sql`(SELECT owner_user_id FROM workspaces WHERE id = ${workspaceId})`,
          ),
          isNull(users.email),
        ),
      );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[billing] bindOwnerEmailIfMissing failed — PDF email may be skipped",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
  }
}
