// src/lib/billing/paid-audit-fulfillment.ts
//
// Fulfillment for a paid ENTRY audit ($12.99 key-only / $20 key+CSV). Unlike a
// re-run, the audit_run row already exists: intake finalize created it at
// `status: "pending"` but DEFERRED the recon→pdf→email pipeline fire behind
// payment. Given the paid Checkout session + the pending run id, this:
//   1. resolves the workspace + audit from the run,
//   2. binds the Stripe-collected email onto the owner if it was blank,
//   3. fires `audit.run.requested` with a run-scoped Inngest event id.
//
// Both the synchronous success route and the webhook backstop call this with
// the same run id, so it is safe to run more than once: the Inngest event id
// `paid-audit-<auditRunId>` dedupes the fan-out, and the downstream pipeline is
// itself idempotent (markRunning CAS, findings onConflictDoNothing). No row is
// inserted here — that already happened at finalize.

import type Stripe from "stripe";
import { loadContext } from "@/lib/recon/db-adapters";
import { inngest } from "@/lib/jobs/inngest-client";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { bindOwnerEmailIfMissing } from "./owner-email";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pull the pending audit_run UUID out of a Checkout session we recognize as a
 * paid entry audit. Reads `metadata.audit_run_id` first, falling back to the
 * `paid_audit:<uuid>` client_reference_id. Returns null when the session isn't a
 * paid audit or carries no usable id.
 */
export function paidAuditRunIdFromSession(
  session: Pick<
    Stripe.Checkout.Session,
    "mode" | "metadata" | "client_reference_id"
  >,
): string | null {
  if (session.mode !== "payment") return null;
  if (session.metadata?.["kind"] !== "paid_audit") return null;

  const fromMeta = session.metadata?.["audit_run_id"];
  if (fromMeta && UUID_RE.test(fromMeta)) return fromMeta;

  const ref = session.client_reference_id ?? "";
  const m = ref.startsWith("paid_audit:")
    ? ref.slice("paid_audit:".length)
    : "";
  return UUID_RE.test(m) ? m : null;
}

export interface FulfillPaidAuditArgs {
  /** Stripe Checkout session id — used only for logging/idempotency context. */
  sessionId: string;
  /** The pending audit_run created at finalize, whose pipeline we now fire. */
  auditRunId: AuditRunId;
  /** Email Stripe collected at payment. Bound onto the owner when the run's
   *  workspace has no owner email yet, so the PDF gets delivered. */
  collectedEmail?: string | null;
}

export interface FulfillPaidAuditResult {
  auditRunId: AuditRunId;
}

export interface FulfillPaidAuditDeps {
  /** Resolve { workspaceId, auditId } from the pending run. Throws if the
   *  workspace has no stored Stripe key. */
  resolveContext: (
    auditRunId: AuditRunId,
  ) => Promise<{ workspaceId: WorkspaceId; auditId: AuditId }>;
  /** Fill the workspace owner's email ONLY when blank. Best-effort; never throws. */
  bindOwnerEmailIfMissing: (
    workspaceId: WorkspaceId,
    email: string,
  ) => Promise<void>;
  /** Fire the recon→pdf→email pipeline for the (already-created) run. */
  fireAuditRequested: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  }) => Promise<void>;
}

export async function fulfillPaidAudit(
  args: FulfillPaidAuditArgs,
  deps: FulfillPaidAuditDeps,
): Promise<FulfillPaidAuditResult> {
  const { workspaceId, auditId } = await deps.resolveContext(args.auditRunId);

  // Bind the Stripe-collected email onto the owner if it was blank, BEFORE
  // firing — so the pipeline's email step has a recipient. No-op otherwise.
  if (args.collectedEmail) {
    await deps.bindOwnerEmailIfMissing(workspaceId, args.collectedEmail);
  }

  await deps.fireAuditRequested({
    workspaceId,
    auditId,
    auditRunId: args.auditRunId,
  });

  return { auditRunId: args.auditRunId };
}

/** Drizzle + Inngest backed defaults. */
export function defaultFulfillPaidAuditDeps(): FulfillPaidAuditDeps {
  return {
    resolveContext: async (auditRunId) => {
      const ctx = await loadContext(auditRunId);
      return {
        workspaceId: WorkspaceId(ctx.workspaceId),
        auditId: ctx.auditId,
      };
    },
    bindOwnerEmailIfMissing: (workspaceId, email) =>
      bindOwnerEmailIfMissing(workspaceId, email),
    fireAuditRequested: async ({ workspaceId, auditId, auditRunId }) => {
      await inngest.send({
        name: "audit.run.requested",
        data: { workspaceId, auditId, auditRunId },
        // Run-scoped id: the success route + webhook backstop both fire for the
        // same run, so this collapses them to a single pipeline run.
        id: `paid-audit-${auditRunId}`,
      });
    },
  };
}

// ── Success-route core (pure, no Stripe SDK import) ─────────────────────────
//
// Lives here (not in the route file) so it's unit-testable without loading the
// `stripe` package: the route wires `getStripe()` into `retrieveSession`.

export interface PaidAuditSuccessDeps {
  retrieveSession: (sessionId: string) => Promise<Stripe.Checkout.Session>;
  fulfill: (args: {
    sessionId: string;
    auditRunId: AuditRunId;
    collectedEmail?: string | null;
  }) => Promise<{ auditRunId: AuditRunId }>;
}

export type PaidAuditSuccessOutcome =
  | { kind: "fulfilled"; auditRunId: AuditRunId }
  // Paid but fulfillment threw — never tell the user they weren't charged. We
  // still know the run id from the session, so we can land them on its page;
  // the webhook backstop converges the pipeline.
  | { kind: "pending"; auditRunId: AuditRunId }
  // No/invalid session, unpaid, or not a paid-audit session.
  | { kind: "rejected"; reason: string };

const SESSION_ID_RE = /^cs_[A-Za-z0-9_]+$/;

export async function processPaidAuditSuccess(
  sessionId: string | null,
  deps: PaidAuditSuccessDeps,
): Promise<PaidAuditSuccessOutcome> {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) {
    return { kind: "rejected", reason: "missing_session" };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await deps.retrieveSession(sessionId);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[paid-audit-success] session retrieve failed",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return { kind: "rejected", reason: "retrieve_failed" };
  }

  // Gate on Stripe's authoritative payment state — a guessed session id can't
  // fire a run.
  if (session.status !== "complete" || session.payment_status !== "paid") {
    return { kind: "rejected", reason: "not_paid" };
  }

  const runId = paidAuditRunIdFromSession(session);
  if (!runId) {
    return { kind: "rejected", reason: "not_a_paid_audit" };
  }

  try {
    const { auditRunId } = await deps.fulfill({
      sessionId,
      auditRunId: AuditRunId(runId),
      collectedEmail: session.customer_details?.email ?? null,
    });
    return { kind: "fulfilled", auditRunId };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[paid-audit-success] fulfillment failed after payment — webhook backstop",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return { kind: "pending", auditRunId: AuditRunId(runId) };
  }
}
