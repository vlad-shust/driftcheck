// src/lib/billing/monitor-trial-fulfillment.ts
//
// Fulfillment for the MONITOR-TRIAL onboarding's free first scan. A signed-in
// user ran the "Run your first scan" funnel: intake finalize created the
// audit_run at `status: "pending"` but DEFERRED the recon→pdf→email pipeline
// behind a card-required monitor subscription (createMonitorTrialCheckoutSession).
// When that subscription's `checkout.session.completed` arrives, we fire the
// pipeline — free.
//
// Distinct from paid-audit fulfillment in two ways: the session is
// `mode: "subscription"` (not "payment"), and there's no payment to verify —
// `payment_method_collection: "always"` means a `complete` session already
// proves a card was attached, which is the only gate the user asked for.
//
// Both the subscription webhook handler and the success route call this for the
// same run id, so it is safe to run more than once: the Inngest event id
// `monitor-trial-<auditRunId>` collapses the fan-out, and the downstream
// pipeline is itself idempotent (markRunning CAS, findings onConflictDoNothing).
// No row is inserted here — that already happened at finalize.

import type Stripe from "stripe";
import { loadContext } from "@/lib/recon/db-adapters";
import { inngest } from "@/lib/jobs/inngest-client";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pull the pending audit_run UUID out of a Checkout session we recognize as a
 * monitor-trial onboarding subscription. Returns null for every other
 * subscription session — crucially, the post-paid-audit `/upgrade` subscribe,
 * which carries metadata only on `subscription_data` (never the top-level
 * `session.metadata` read here), so its already-completed audit is never
 * re-fired. Reads `metadata.audit_run_id` first, falling back to the
 * `audit_run:<uuid>` client_reference_id.
 */
export function monitorTrialRunIdFromSession(
  session: Pick<
    Stripe.Checkout.Session,
    "mode" | "metadata" | "client_reference_id"
  >,
): string | null {
  if (session.mode !== "subscription") return null;
  if (session.metadata?.["kind"] !== "monitor_trial") return null;

  const fromMeta = session.metadata?.["audit_run_id"];
  if (fromMeta && UUID_RE.test(fromMeta)) return fromMeta;

  const ref = session.client_reference_id ?? "";
  const m = ref.startsWith("audit_run:") ? ref.slice("audit_run:".length) : "";
  return UUID_RE.test(m) ? m : null;
}

export interface FulfillMonitorTrialArgs {
  /** Stripe Checkout session id — used only for logging/idempotency context. */
  sessionId: string;
  /** The pending audit_run created at finalize, whose pipeline we now fire. */
  auditRunId: AuditRunId;
}

export interface FulfillMonitorTrialResult {
  auditRunId: AuditRunId;
}

export interface FulfillMonitorTrialDeps {
  /** Resolve { workspaceId, auditId } from the pending run. Throws if the
   *  workspace has no stored Stripe key. */
  resolveContext: (
    auditRunId: AuditRunId,
  ) => Promise<{ workspaceId: WorkspaceId; auditId: AuditId }>;
  /** Fire the recon→pdf→email pipeline for the (already-created) run. */
  fireAuditRequested: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  }) => Promise<void>;
}

export async function fulfillMonitorTrialFirstScan(
  args: FulfillMonitorTrialArgs,
  deps: FulfillMonitorTrialDeps,
): Promise<FulfillMonitorTrialResult> {
  const { workspaceId, auditId } = await deps.resolveContext(args.auditRunId);

  await deps.fireAuditRequested({
    workspaceId,
    auditId,
    auditRunId: args.auditRunId,
  });

  return { auditRunId: args.auditRunId };
}

/** Drizzle + Inngest backed defaults. */
export function defaultFulfillMonitorTrialDeps(): FulfillMonitorTrialDeps {
  return {
    resolveContext: async (auditRunId) => {
      const ctx = await loadContext(auditRunId);
      return {
        workspaceId: WorkspaceId(ctx.workspaceId),
        auditId: ctx.auditId,
      };
    },
    fireAuditRequested: async ({ workspaceId, auditId, auditRunId }) => {
      await inngest.send({
        name: "audit.run.requested",
        data: { workspaceId, auditId, auditRunId },
        // Run-scoped id: the webhook + the success route both fire for the same
        // run, so this collapses them to a single pipeline run.
        id: `monitor-trial-${auditRunId}`,
      });
    },
  };
}
