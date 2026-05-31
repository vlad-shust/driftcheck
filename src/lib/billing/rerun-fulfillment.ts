// src/lib/billing/rerun-fulfillment.ts
//
// Fulfillment for a paid ($12.99) audit re-run. Given the Stripe Checkout
// session id + the originating (already-completed) audit_run, this:
//   1. resolves the workspace + audit from the originating run (same CSV+key),
//   2. inserts a fresh audit_run (trigger="rerun") with a DETERMINISTIC id
//      derived from the session id, ON CONFLICT DO NOTHING,
//   3. fires `audit.run.requested` with a session-scoped Inngest event id.
//
// Both the synchronous success route and the webhook backstop call this with
// the same session id, so it is safe to run more than once: the deterministic
// id + ON CONFLICT collapse the insert, and the Inngest event id dedupes the
// fan-out. The downstream pipeline is itself idempotent (markRunning CAS,
// findings onConflictDoNothing), so at worst a duplicate call is a no-op.

import { and, eq, isNull, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { getDb } from "@/lib/db/client";
import { auditRuns, users } from "@/lib/db/schema";
import { loadContext } from "@/lib/recon/db-adapters";
import { inngest } from "@/lib/jobs/inngest-client";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { deriveRerunAuditRunId } from "./rerun-id";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pull the originating audit_run UUID out of a Checkout session that we
 * recognize as a re-run. Reads `metadata.audit_run_id` first, falling back to
 * the `rerun:<uuid>` client_reference_id. Returns null when the session isn't
 * a rerun or carries no usable id.
 */
export function rerunAuditRunIdFromSession(
  session: Pick<
    Stripe.Checkout.Session,
    "mode" | "metadata" | "client_reference_id"
  >,
): string | null {
  if (session.mode !== "payment") return null;
  if (session.metadata?.["kind"] !== "rerun") return null;

  const fromMeta = session.metadata?.["audit_run_id"];
  if (fromMeta && UUID_RE.test(fromMeta)) return fromMeta;

  const ref = session.client_reference_id ?? "";
  const m = ref.startsWith("rerun:") ? ref.slice("rerun:".length) : "";
  return UUID_RE.test(m) ? m : null;
}

export interface FulfillRerunArgs {
  /** Stripe Checkout session id — the idempotency seed. */
  sessionId: string;
  /** The completed audit_run the user paid to re-run. */
  originatingAuditRunId: AuditRunId;
  /** Email Stripe collected at payment. When a legacy originating audit has no
   *  owner email (email is now required at intake), we bind this onto the owner
   *  so the fresh PDF gets delivered. Null when Stripe captured none (shouldn't
   *  happen). */
  collectedEmail?: string | null;
}

export interface FulfillRerunResult {
  newRunId: AuditRunId;
  /** True if this call created the row; false if it already existed (a prior
   *  success-route hit or webhook delivery won the race). */
  created: boolean;
}

export interface FulfillRerunDeps {
  /** Resolve { workspaceId, auditId } from the originating run. Throws if the
   *  workspace has no stored Stripe key. */
  resolveContext: (
    auditRunId: AuditRunId,
  ) => Promise<{ workspaceId: WorkspaceId; auditId: AuditId }>;
  /** Insert the fresh rerun row. Returns true when newly inserted, false when
   *  the deterministic id already existed. */
  insertRerunRun: (newRunId: AuditRunId, auditId: AuditId) => Promise<boolean>;
  /** Fill the workspace owner's email ONLY when it's currently blank — so a
   *  paid re-run of an anonymous audit can still email the PDF. Never
   *  overwrites an existing address. Best-effort: must not throw. */
  bindOwnerEmailIfMissing: (
    workspaceId: WorkspaceId,
    email: string,
  ) => Promise<void>;
  /** Fire the recon→pdf→email pipeline for the new run. */
  fireAuditRequested: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
    sessionId: string;
  }) => Promise<void>;
}

export async function fulfillRerun(
  args: FulfillRerunArgs,
  deps: FulfillRerunDeps,
): Promise<FulfillRerunResult> {
  const { workspaceId, auditId } = await deps.resolveContext(
    args.originatingAuditRunId,
  );

  const newRunId = AuditRunId(deriveRerunAuditRunId(args.sessionId));
  const created = await deps.insertRerunRun(newRunId, auditId);

  // Bind the Stripe-collected email onto the owner if it was blank, BEFORE
  // firing — so the pipeline's email step has a recipient for the fresh PDF.
  // No-op when the owner already had an email (never overwrites).
  if (args.collectedEmail) {
    await deps.bindOwnerEmailIfMissing(workspaceId, args.collectedEmail);
  }

  // Always fire — the Inngest event id makes a second send a no-op, and the
  // pipeline is idempotent. Firing even when created=false closes the gap
  // where a prior caller inserted the row but crashed before sending.
  await deps.fireAuditRequested({
    workspaceId,
    auditId,
    auditRunId: newRunId,
    sessionId: args.sessionId,
  });

  return { newRunId, created };
}

/** Drizzle + Inngest backed defaults. */
export function defaultFulfillRerunDeps(): FulfillRerunDeps {
  return {
    resolveContext: async (auditRunId) => {
      const ctx = await loadContext(auditRunId);
      return {
        workspaceId: WorkspaceId(ctx.workspaceId),
        auditId: ctx.auditId,
      };
    },
    insertRerunRun: async (newRunId, auditId) => {
      const db = getDb();
      const rows = await db
        .insert(auditRuns)
        .values({
          id: newRunId,
          auditId,
          trigger: "rerun",
          status: "pending",
        })
        .onConflictDoNothing({ target: auditRuns.id })
        .returning({ id: auditRuns.id });
      return rows.length > 0;
    },
    bindOwnerEmailIfMissing: async (workspaceId, email) => {
      const normalized = email.trim().toLowerCase();
      if (!normalized) return;
      try {
        const db = getDb();
        // Fill the owner's email only when it's currently NULL — never
        // overwrite an existing address (that's the audit's real owner). The
        // owner is resolved via a scalar subquery on the workspace. A unique
        // collision (the email already belongs to another user) is swallowed:
        // the on-page report still renders, so a missed email delivery must
        // not fail a paid fulfillment.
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
          "[rerun] bindOwnerEmailIfMissing failed — PDF email may be skipped",
          loggerSafe({
            message: scrubString(
              err instanceof Error ? err.message : String(err),
            ),
          }),
        );
      }
    },
    fireAuditRequested: async ({ workspaceId, auditId, auditRunId, sessionId }) => {
      await inngest.send({
        name: "audit.run.requested",
        data: { workspaceId, auditId, auditRunId },
        id: `rerun-${sessionId}`,
      });
    },
  };
}

// ── Success-route core (pure, no Stripe SDK import) ─────────────────────────
//
// Lives here (not in the route file) so it's unit-testable without loading the
// `stripe` package: the route wires `getStripe()` into `retrieveSession`.

export interface RerunSuccessDeps {
  retrieveSession: (sessionId: string) => Promise<Stripe.Checkout.Session>;
  fulfill: (args: {
    sessionId: string;
    originatingAuditRunId: AuditRunId;
    collectedEmail?: string | null;
  }) => Promise<{ newRunId: AuditRunId }>;
}

export type RerunSuccessOutcome =
  | { kind: "fulfilled"; newRunId: AuditRunId }
  // Paid but something downstream failed — never tell the user they weren't
  // charged. The webhook backstop will converge the run.
  | { kind: "pending" }
  // No/invalid session, or unpaid — nothing was created.
  | { kind: "rejected"; reason: string };

const SESSION_ID_RE = /^cs_[A-Za-z0-9_]+$/;

export async function processRerunSuccess(
  sessionId: string | null,
  deps: RerunSuccessDeps,
): Promise<RerunSuccessOutcome> {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) {
    return { kind: "rejected", reason: "missing_session" };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await deps.retrieveSession(sessionId);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[rerun-success] session retrieve failed",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return { kind: "rejected", reason: "retrieve_failed" };
  }

  // Gate on Stripe's authoritative payment state — this is what stops a
  // guessed session id (and thus a guessed deterministic run id) from minting
  // a run.
  if (session.status !== "complete" || session.payment_status !== "paid") {
    return { kind: "rejected", reason: "not_paid" };
  }

  const originating = rerunAuditRunIdFromSession(session);
  if (!originating) {
    return { kind: "rejected", reason: "not_a_rerun" };
  }

  try {
    const { newRunId } = await deps.fulfill({
      sessionId,
      originatingAuditRunId: AuditRunId(originating),
      collectedEmail: session.customer_details?.email ?? null,
    });
    return { kind: "fulfilled", newRunId };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[rerun-success] fulfillment failed after payment — webhook backstop",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return { kind: "pending" };
  }
}
