// src/lib/billing/workspace-binding.ts
//
// Pure helper called from the Stripe billing webhook on
// `checkout.session.completed`. Given the email Stripe captured + an
// optional `audit_run:<uuid>` hint from `client_reference_id`, resolves
// to a (userId, workspaceId) the subscription should be attached to.
//
// Algorithm (in order):
//   1. Upsert user by email.
//   2. If audit_run hint resolves to a workspace owned by THIS user, use it.
//      (Mismatch → log + fall through; never silently bind to a workspace
//      the paying user doesn't own.)
//   3. Else: most-recent non-deleted workspace owned by user.
//   4. Else: create a stub workspace (no Stripe key yet). The user can't
//      run a monitor scan until they upload one via the /account re-upload
//      flow (Spec 6), but the subscription row is real and billing works.
//
// Function-level dependency injection (mirrors `src/app/api/audit/intake.ts`)
// so tests don't need a drizzle chain mock. The webhook handler builds the
// default impls via `defaultBindingDeps()`.

import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  audits,
  auditRuns,
  users,
  workspaces,
} from "@/lib/db/schema";
import { UserId, WorkspaceId, type AuditRunId } from "@/lib/types/brand";
import { loggerSafe } from "@/lib/log/safe";

export interface BindWorkspaceArgs {
  /** Lowercased email captured by Stripe Checkout. */
  email: string;
  /** Raw `client_reference_id` from the Checkout session, if any. We
   *  accept the `audit_run:<uuid>` prefix the Spec 2 helper writes, OR a
   *  bare UUID for forward-compat. */
  clientReferenceId?: string | null;
}

export interface AuditRunOwnership {
  workspaceId: WorkspaceId;
  ownerUserId: UserId;
}

export interface BindWorkspaceDeps {
  upsertUser: (email: string) => Promise<UserId>;
  findAuditRunOwnership: (
    auditRunId: AuditRunId,
  ) => Promise<AuditRunOwnership | null>;
  getLatestWorkspaceForUser: (
    userId: UserId,
  ) => Promise<WorkspaceId | null>;
  createStubWorkspace: (userId: UserId) => Promise<WorkspaceId>;
}

export interface BindWorkspaceResult {
  userId: UserId;
  workspaceId: WorkspaceId;
  via: "audit_run" | "latest" | "stub";
}

const AUDIT_RUN_PREFIX = "audit_run:";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseAuditRunHint(raw: string | null | undefined): AuditRunId | null {
  if (!raw) return null;
  const v = raw.startsWith(AUDIT_RUN_PREFIX)
    ? raw.slice(AUDIT_RUN_PREFIX.length)
    : raw;
  if (!UUID_RE.test(v)) return null;
  return v as AuditRunId;
}

export async function bindWorkspaceForCheckout(
  args: BindWorkspaceArgs,
  deps: BindWorkspaceDeps,
): Promise<BindWorkspaceResult> {
  // Trim defensively: Stripe's customer_details.email is usually clean,
  // but some checkout flows preserve trailing whitespace from form input
  // and we'd otherwise create a duplicate user row keyed off the
  // whitespace-bearing string.
  const email = args.email.trim().toLowerCase();
  const userId = await deps.upsertUser(email);

  const auditRunHint = parseAuditRunHint(args.clientReferenceId);
  if (auditRunHint) {
    const hit = await deps.findAuditRunOwnership(auditRunHint);
    if (hit && hit.ownerUserId === userId) {
      return { userId, workspaceId: hit.workspaceId, via: "audit_run" };
    }
    if (hit && hit.ownerUserId !== userId) {
      // Different user owns the audit_run referenced by the Checkout. Most
      // likely cause: the user changed their email at the Stripe Checkout
      // step. Don't bind to a workspace they don't own.
      // eslint-disable-next-line no-console
      console.warn(
        "[binding] audit_run hint owner mismatch — falling back",
        loggerSafe({ email, auditRunHint }),
      );
    }
  }

  const latest = await deps.getLatestWorkspaceForUser(userId);
  if (latest) return { userId, workspaceId: latest, via: "latest" };

  const stub = await deps.createStubWorkspace(userId);
  return { userId, workspaceId: stub, via: "stub" };
}

/**
 * Default drizzle-backed implementations. Webhook route wires these in;
 * tests skip and pass mocks directly.
 */
export function defaultBindingDeps(): BindWorkspaceDeps {
  return {
    upsertUser: async (email) => {
      const db = getDb();
      const row = (
        await db
          .insert(users)
          .values({ email })
          .onConflictDoUpdate({
            target: users.email,
            set: { lastLoginAt: new Date() },
          })
          .returning({ id: users.id })
      )[0];
      if (!row) throw new Error("[binding] user upsert returned no row");
      return UserId(row.id);
    },
    findAuditRunOwnership: async (auditRunId) => {
      const db = getDb();
      const rows = await db
        .select({
          workspaceId: workspaces.id,
          ownerUserId: workspaces.ownerUserId,
        })
        .from(auditRuns)
        .innerJoin(audits, eq(audits.id, auditRuns.auditId))
        .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
        .where(eq(auditRuns.id, auditRunId))
        .limit(1);
      const r = rows[0];
      if (!r) return null;
      return {
        workspaceId: WorkspaceId(r.workspaceId),
        ownerUserId: UserId(r.ownerUserId),
      };
    },
    getLatestWorkspaceForUser: async (userId) => {
      const db = getDb();
      const rows = await db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(
          and(
            eq(workspaces.ownerUserId, userId),
            isNull(workspaces.deletedAt),
          ),
        )
        .orderBy(desc(workspaces.createdAt))
        .limit(1);
      const r = rows[0];
      return r ? WorkspaceId(r.id) : null;
    },
    createStubWorkspace: async (userId) => {
      const db = getDb();
      const row = (
        await db
          .insert(workspaces)
          .values({
            ownerUserId: userId,
            plan: "monitor",
            displayName: null,
          })
          .onConflictDoUpdate({
            target: [workspaces.ownerUserId, workspaces.stripeAccountId],
            set: { plan: "monitor" },
          })
          .returning({ id: workspaces.id })
      )[0];
      if (!row) throw new Error("[binding] stub workspace upsert returned no row");
      return WorkspaceId(row.id);
    },
  };
}
