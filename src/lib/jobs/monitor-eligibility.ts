// src/lib/jobs/monitor-eligibility.ts
//
// Selects workspaces the nightly monitor cron should scan: paying users
// (subscription in trialing/active), not soft-deleted, with a Stripe key
// stored (skips stub workspaces from Spec 3 that paid before running a
// free audit).
//
// Function-level DI so tests pass a list-stub; production wires drizzle.

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { subscriptions, workspaces } from "@/lib/db/schema";
import { WorkspaceId } from "@/lib/types/brand";

const MONITOR_ELIGIBLE_STATUSES = ["trialing", "active"] as const;

export interface ListEligibleDeps {
  listEligibleWorkspaceIds: () => Promise<WorkspaceId[]>;
}

export async function listEligibleWorkspaceIds(
  deps: ListEligibleDeps,
): Promise<WorkspaceId[]> {
  return deps.listEligibleWorkspaceIds();
}

export function defaultListEligibleDeps(): ListEligibleDeps {
  return {
    listEligibleWorkspaceIds: async () => {
      const db = getDb();
      const rows = await db
        .select({ id: workspaces.id })
        .from(workspaces)
        .innerJoin(
          subscriptions,
          eq(subscriptions.workspaceId, workspaces.id),
        )
        .where(
          and(
            inArray(subscriptions.status, [...MONITOR_ELIGIBLE_STATUSES]),
            isNull(workspaces.deletedAt),
            isNotNull(workspaces.stripeKeyEncrypted),
          ),
        );
      return rows.map((r) => WorkspaceId(r.id));
    },
  };
}
