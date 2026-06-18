// src/lib/billing/webhook.ts
//
// Stripe billing webhook handler (Driftcheck's own merchant account).
// Dispatches on event type after signature verification (done at the
// route boundary) and event-ID-based idempotency (done here against the
// `stripe_billing_events` table from Spec 1).
//
// Events handled:
//   - checkout.session.completed     → bind workspace, upsert sub, plan→monitor
//   - customer.subscription.updated  → update status / periods / cancel flag
//   - customer.subscription.created  → same upsert path as `.updated`
//   - customer.subscription.deleted  → status=canceled, plan→free_audit
//   - invoice.payment_failed         → log only (Stripe handles dunning)
//   - everything else                → "ignored" result, no DB write
//
// On any handler exception, returns `{ kind: "error" }`. The route maps
// that to a 500 so Stripe retries with exponential backoff.

import { and, eq, notInArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { getDb } from "@/lib/db/client";
import {
  stripeBillingEvents,
  subscriptions,
  users,
  workspaces,
  type Subscription,
} from "@/lib/db/schema";
import {
  PriceId,
  StripeCustomerId,
  StripeSubscriptionId,
  StripeEventId,
  WorkspaceId,
  type WorkspacePlan,
} from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import {
  bindWorkspaceForCheckout,
  defaultBindingDeps,
  type BindWorkspaceDeps,
} from "./workspace-binding";
import { sendTrialWelcome } from "@/lib/email/send-trial-welcome";
import { sendSubscriptionActive } from "@/lib/email/send-subscription-active";
import {
  defaultFulfillRerunDeps,
  fulfillRerun,
  rerunAuditRunIdFromSession,
} from "./rerun-fulfillment";
import {
  defaultFulfillPaidAuditDeps,
  fulfillPaidAudit,
  paidAuditRunIdFromSession,
} from "./paid-audit-fulfillment";
import {
  defaultFulfillMonitorTrialDeps,
  fulfillMonitorTrialFirstScan,
  monitorTrialRunIdFromSession,
} from "./monitor-trial-fulfillment";
import { AuditRunId } from "@/lib/types/brand";

export type SubscriptionStatus = Subscription["status"];

export interface UpsertSubscriptionArgs {
  workspaceId: WorkspaceId;
  stripeCustomerId: StripeCustomerId;
  stripeSubscriptionId: StripeSubscriptionId;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  trialEnd: Date | null;
  priceId: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface UpdateSubscriptionByStripeIdArgs {
  stripeSubscriptionId: StripeSubscriptionId;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  trialEnd: Date | null;
  priceId: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface UpdateSubscriptionResult {
  workspaceId: WorkspaceId | null;
  /** Status the row held BEFORE this update was applied. Lets the handler
   *  detect transitions (e.g., trialing → active = "card just added"). Null
   *  when no row existed (out-of-order webhook delivery). */
  previousStatus: SubscriptionStatus | null;
  /** Owner email for the workspace, when the row existed. Used to address
   *  lifecycle emails without a second DB hop. */
  ownerEmail: string | null;
}

export interface WebhookDeps {
  /** Returns true if this event_id was newly claimed; false if already seen. */
  tryClaimEvent: (
    eventId: StripeEventId,
    eventType: string,
    payload: unknown,
  ) => Promise<boolean>;
  markEventProcessed: (eventId: StripeEventId) => Promise<void>;
  bindingDeps: BindWorkspaceDeps;
  upsertSubscription: (args: UpsertSubscriptionArgs) => Promise<void>;
  updateSubscriptionByStripeId: (
    args: UpdateSubscriptionByStripeIdArgs,
  ) => Promise<UpdateSubscriptionResult>;
  /** Reflect a failed invoice as `past_due` WITHOUT clobbering
   *  period/price/trial (unlike updateSubscriptionByStripeId). No-op when the
   *  row is missing (out-of-order delivery) or already terminal
   *  (canceled / incomplete_expired). */
  markSubscriptionPastDue: (
    stripeSubscriptionId: StripeSubscriptionId,
  ) => Promise<{ workspaceId: WorkspaceId | null }>;
  setWorkspacePlan: (
    workspaceId: WorkspaceId,
    plan: WorkspacePlan,
  ) => Promise<void>;
  /** Fire-and-forget lifecycle emails. Injected for testability + so the
   *  default implementation can be env-gated (silent when RESEND_API_KEY
   *  is absent). Both should never throw — they log + swallow internally. */
  sendTrialWelcome: (args: {
    to: string;
    trialEndsAt: Date;
  }) => Promise<unknown>;
  sendSubscriptionActive: (args: {
    to: string;
    nextBillAt: Date | null;
  }) => Promise<unknown>;
  /** Idempotent backstop for a paid audit re-run. Mirrors the sync
   *  success route so a missed redirect still spins the run. */
  fulfillRerun: (args: {
    sessionId: string;
    originatingAuditRunId: AuditRunId;
  }) => Promise<{ newRunId: AuditRunId }>;
  /** Idempotent backstop for a paid ENTRY audit. Fires the deferred pipeline
   *  for the already-created pending run if the success redirect was missed. */
  fulfillPaidAudit: (args: {
    sessionId: string;
    auditRunId: AuditRunId;
    collectedEmail?: string | null;
  }) => Promise<{ auditRunId: AuditRunId }>;
  /** Idempotent backstop for the MONITOR-TRIAL onboarding's free first scan.
   *  Fires the deferred pipeline once the card-required trial subscription
   *  completes (same Inngest id as the success route, so no double run). */
  fulfillMonitorTrialFirstScan: (args: {
    sessionId: string;
    auditRunId: AuditRunId;
  }) => Promise<{ auditRunId: AuditRunId }>;
}

export type WebhookResult =
  | { kind: "duplicate" }
  | { kind: "ignored"; eventType: string }
  | {
      kind: "processed";
      eventType: string;
      details: Record<string, string | number | boolean>;
    }
  | { kind: "error"; eventType: string; message: string };

const TRIAL_DAYS = 14;

function stripeStatusToOurs(s: Stripe.Subscription.Status): SubscriptionStatus {
  // Direct mapping — our enum matches Stripe's set (widened in 0003).
  return s as SubscriptionStatus;
}

function epochToDate(seconds: number | null | undefined): Date | null {
  if (!seconds) return null;
  return new Date(seconds * 1000);
}

function priceIdFromSubscription(
  sub: Stripe.Subscription,
): string | null {
  const item = sub.items.data[0];
  if (!item) return null;
  const p = item.price;
  return typeof p === "string" ? p : (p?.id ?? null);
}

function asString(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === "string" ? v : v.id;
}

// `current_period_end` lives on the first subscription item in Stripe's
// newer schema (older events sometimes still report it at the sub level).
// We probe both shapes so the handler is resilient to API version drift.
function currentPeriodEndFromSubscription(
  sub: Stripe.Subscription,
): Date | null {
  const sLevel = (sub as unknown as { current_period_end?: number })
    .current_period_end;
  if (typeof sLevel === "number") return epochToDate(sLevel);
  const iLevel = (sub.items.data[0] as unknown as { current_period_end?: number } | undefined)
    ?.current_period_end;
  return epochToDate(iLevel);
}

// Stripe relocated the invoice→subscription pointer across API versions.
// Probe the legacy top-level field, the 2025-08-27 `parent.subscription_details`
// shape, and finally the first line item so dunning reflection survives the
// version drift the same way `currentPeriodEndFromSubscription` does.
function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const legacy = (
    invoice as unknown as { subscription?: string | { id: string } | null }
  ).subscription;
  const legacyId = asString(legacy ?? null);
  if (legacyId) return legacyId;

  const parent = (
    invoice as unknown as {
      parent?: {
        subscription_details?: {
          subscription?: string | { id: string } | null;
        } | null;
      } | null;
    }
  ).parent;
  const fromParent = asString(
    parent?.subscription_details?.subscription ?? null,
  );
  if (fromParent) return fromParent;

  const line = (
    invoice as unknown as {
      lines?: { data?: Array<{ subscription?: string | { id: string } | null }> };
    }
  ).lines?.data?.[0];
  return asString(line?.subscription ?? null);
}

export async function handleBillingWebhook(
  event: Stripe.Event,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const eventId = StripeEventId(event.id);
  const eventType = event.type;

  let claimed: boolean;
  try {
    claimed = await deps.tryClaimEvent(eventId, eventType, event);
  } catch (err) {
    return {
      kind: "error",
      eventType,
      message: scrubString(err instanceof Error ? err.message : String(err)),
    };
  }
  if (!claimed) return { kind: "duplicate" };

  try {
    const result = await dispatch(event, deps);
    if (result.kind === "processed" || result.kind === "ignored") {
      await deps.markEventProcessed(eventId);
    }
    return result;
  } catch (err) {
    // Handler exception. processed_at stays NULL so a retry sweep (V1.5)
    // or Stripe's own redelivery picks it up. Return error → route returns
    // 500 → Stripe retries.
    return {
      kind: "error",
      eventType,
      message: scrubString(err instanceof Error ? err.message : String(err)),
    };
  }
}

async function dispatch(
  event: Stripe.Event,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      // One-time `payment` sessions (a $12.99 re-run or a paid ENTRY audit)
      // carry `kind` metadata and MUST NOT fall through to
      // handleCheckoutCompleted (which requires a `subscription` field and
      // 500s without one). Handle them first — gated on payment actually being
      // captured. A non-one-time session returns null → subscription path.
      const oneTime = await dispatchOneTimeCheckout(session, event.type, deps);
      if (oneTime) return oneTime;
      return handleCheckoutCompleted(session, deps);
    }
    case "checkout.session.async_payment_succeeded": {
      // Delayed-notification methods (bank debit / SEPA) fire
      // `checkout.session.completed` with payment_status:"unpaid" first, then
      // this once the charge clears — that's where we fulfill the one-time
      // audit/rerun for them. (Requires the Stripe webhook endpoint to
      // subscribe to this event; without the subscription it's simply never
      // delivered and card payments are unaffected.)
      const session = event.data.object as Stripe.Checkout.Session;
      return (
        (await dispatchOneTimeCheckout(session, event.type, deps)) ?? {
          kind: "ignored",
          eventType: event.type,
        }
      );
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
      return handleSubscriptionUpdated(
        event.data.object as Stripe.Subscription,
        event.type,
        deps,
      );
    case "customer.subscription.deleted":
      return handleSubscriptionDeleted(
        event.data.object as Stripe.Subscription,
        deps,
      );
    case "invoice.payment_failed":
      return handleInvoicePaymentFailed(
        event.data.object as Stripe.Invoice,
        deps,
      );
    default:
      return { kind: "ignored", eventType: event.type };
  }
}

async function handleCheckoutCompleted(
  session: Stripe.Checkout.Session,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const email = session.customer_details?.email?.toLowerCase();
  const customerId = asString(session.customer);
  const subscriptionId = asString(session.subscription);

  if (!email || !customerId || !subscriptionId) {
    return {
      kind: "error",
      eventType: "checkout.session.completed",
      message: `missing required fields (email=${!!email}, customer=${!!customerId}, subscription=${!!subscriptionId})`,
    };
  }

  const binding = await bindWorkspaceForCheckout(
    {
      email,
      clientReferenceId: session.client_reference_id ?? null,
    },
    deps.bindingDeps,
  );

  const trialEnd = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

  await deps.upsertSubscription({
    workspaceId: binding.workspaceId,
    stripeCustomerId: StripeCustomerId(customerId),
    stripeSubscriptionId: StripeSubscriptionId(subscriptionId),
    // Optimistic — subsequent customer.subscription.created/updated event
    // will refine to Stripe's actual status (`trialing`, or `active` if
    // the line item had no trial).
    status: "trialing",
    currentPeriodEnd: null,
    trialEnd,
    priceId: null,
    cancelAtPeriodEnd: false,
  });

  await deps.setWorkspacePlan(binding.workspaceId, "monitor");

  // Fire the trial-welcome email. Fire-and-forget — `sendTrialWelcome`
  // swallows its own errors so a Resend hiccup doesn't 500 the webhook
  // (which would cause Stripe to retry and we'd re-mail on success).
  await deps.sendTrialWelcome({ to: email, trialEndsAt: trialEnd });

  // MONITOR-TRIAL onboarding only: a card is now on file, so fire the deferred
  // free first scan. Returns null for the post-paid-audit `/upgrade` subscribe
  // (no top-level `kind` metadata) — its audit already ran, never re-fired.
  // Idempotent with the success-route fast-path via the `monitor-trial-<id>`
  // Inngest event id.
  //
  // Fail-OPEN: this fire makes an external Inngest call AFTER sendTrialWelcome
  // (which is deliberately non-idempotent). A throw here would 500 the webhook,
  // Stripe would retry the whole event, and the trial-welcome email would
  // re-send. The success-route fast-path + the next clean Stripe redelivery both
  // remain backstops to fire the scan, so swallow and stay `processed`.
  const monitorTrialRunId = monitorTrialRunIdFromSession(session);
  if (monitorTrialRunId) {
    try {
      await deps.fulfillMonitorTrialFirstScan({
        sessionId: session.id,
        auditRunId: AuditRunId(monitorTrialRunId),
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        "[webhook] monitor-trial first scan fire failed — fast-path/retry backstop",
        loggerSafe({
          message: scrubString(err instanceof Error ? err.message : String(err)),
        }),
      );
    }
  }

  return {
    kind: "processed",
    eventType: "checkout.session.completed",
    details: {
      workspaceId: binding.workspaceId,
      via: binding.via,
      ...(monitorTrialRunId ? { monitorTrialFirstScan: true } : {}),
    },
  };
}

// Rerun + paid-entry audits are one-time `payment` Checkout sessions tagged via
// metadata. Returns a result when the session is one of those, or null when it
// isn't (so checkout.session.completed falls through to the subscription
// handler).
//
// Gates on payment_status:"paid" BEFORE fulfilling — a delayed-notification
// method (bank debit / SEPA) fires `completed` while still "unpaid", and
// fulfilling then would email the finished paid PDF for a charge that can still
// fail. The real fulfillment for those arrives via async_payment_succeeded.
// Mirrors the sync success-route guards (rerun-fulfillment / paid-audit-
// fulfillment both require status==="complete" && payment_status==="paid").
async function dispatchOneTimeCheckout(
  session: Stripe.Checkout.Session,
  eventType: string,
  deps: WebhookDeps,
): Promise<WebhookResult | null> {
  const rerunOriginating = rerunAuditRunIdFromSession(session);
  const paidAuditRunId = rerunOriginating
    ? null
    : paidAuditRunIdFromSession(session);
  if (!rerunOriginating && !paidAuditRunId) return null;

  if (session.status !== "complete" || session.payment_status !== "paid") {
    // Not captured yet (or it failed). Don't fulfill — wait for
    // async_payment_succeeded. Marked processed so Stripe stops retrying THIS
    // delivery; the paid event arrives as a separate, idempotent one.
    return { kind: "ignored", eventType };
  }

  // Pass the actual event type through (async vs completed) for telemetry.
  if (rerunOriginating) {
    return handleRerunCheckout(session, rerunOriginating, eventType, deps);
  }
  return handlePaidAuditCheckout(
    session,
    paidAuditRunId as string,
    eventType,
    deps,
  );
}

async function handleRerunCheckout(
  session: Stripe.Checkout.Session,
  originatingAuditRunId: string,
  eventType: string,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const { newRunId } = await deps.fulfillRerun({
    sessionId: session.id,
    originatingAuditRunId: AuditRunId(originatingAuditRunId),
  });
  return {
    kind: "processed",
    eventType,
    details: { kind: "rerun", newRunId },
  };
}

async function handlePaidAuditCheckout(
  session: Stripe.Checkout.Session,
  auditRunId: string,
  eventType: string,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const { auditRunId: runId } = await deps.fulfillPaidAudit({
    sessionId: session.id,
    auditRunId: AuditRunId(auditRunId),
    collectedEmail: session.customer_details?.email ?? null,
  });
  return {
    kind: "processed",
    eventType,
    details: { kind: "paid_audit", auditRunId: runId },
  };
}

async function handleSubscriptionUpdated(
  sub: Stripe.Subscription,
  eventType: string,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const newStatus = stripeStatusToOurs(sub.status);
  const result = await deps.updateSubscriptionByStripeId({
    stripeSubscriptionId: StripeSubscriptionId(sub.id),
    status: newStatus,
    currentPeriodEnd: currentPeriodEndFromSubscription(sub),
    trialEnd: epochToDate(sub.trial_end),
    priceId: priceIdFromSubscription(sub),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
  });
  if (!result.workspaceId) {
    // No subscription row yet — checkout.session.completed hasn't been
    // processed (Stripe does NOT guarantee event ordering). Return `error`
    // (→ 500) so Stripe RETRIES this event with backoff: a 200 here would
    // tell Stripe to stop, permanently losing this event's real status +
    // price_id and leaving the row stuck on the checkout path's optimistic
    // `trialing` / null-price write. `markEventProcessed` only runs for
    // processed/ignored, so the claim's processed_at stays NULL and the
    // retry re-claims cleanly once the checkout row exists.
    // eslint-disable-next-line no-console
    console.warn(
      "[billing] subscription update before checkout — retrying",
      loggerSafe({ stripeSubscriptionId: sub.id, eventType }),
    );
    return {
      kind: "error",
      eventType,
      message: "subscription row not yet created — deferring for Stripe retry",
    };
  }

  // Lifecycle email: trialing → active is the canonical "card added, trial
  // converted" moment, but past_due → active (retry succeeded) is a similar
  // positive transition worth confirming. Skip when previous status was
  // already active (no real transition) or when the email is unknown.
  if (
    newStatus === "active" &&
    result.previousStatus !== "active" &&
    result.ownerEmail
  ) {
    await deps.sendSubscriptionActive({
      to: result.ownerEmail,
      nextBillAt: currentPeriodEndFromSubscription(sub),
    });
  }

  return {
    kind: "processed",
    eventType,
    details: { status: sub.status, workspaceId: result.workspaceId },
  };
}

async function handleSubscriptionDeleted(
  sub: Stripe.Subscription,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const result = await deps.updateSubscriptionByStripeId({
    stripeSubscriptionId: StripeSubscriptionId(sub.id),
    status: "canceled",
    currentPeriodEnd: currentPeriodEndFromSubscription(sub),
    trialEnd: epochToDate(sub.trial_end),
    priceId: priceIdFromSubscription(sub),
    cancelAtPeriodEnd: true,
  });
  if (!result.workspaceId) {
    return {
      kind: "ignored",
      eventType: "customer.subscription.deleted",
    };
  }
  await deps.setWorkspacePlan(result.workspaceId, "free_audit");
  return {
    kind: "processed",
    eventType: "customer.subscription.deleted",
    details: { workspaceId: result.workspaceId },
  };
}

async function handleInvoicePaymentFailed(
  invoice: Stripe.Invoice,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const subId = subscriptionIdFromInvoice(invoice);
  if (!subId) {
    // One-off invoice (no subscription) — nothing to reflect.
    return { kind: "ignored", eventType: "invoice.payment_failed" };
  }
  const result = await deps.markSubscriptionPastDue(
    StripeSubscriptionId(subId),
  );
  if (!result.workspaceId) {
    // No subscription row yet (out-of-order delivery) or already terminal.
    // `customer.subscription.updated` is the canonical status source and will
    // reconcile past_due with its own retry, so we don't 500 here.
    // eslint-disable-next-line no-console
    console.warn(
      "[billing] invoice.payment_failed: no live subscription row to flag",
      loggerSafe({ stripeSubscriptionId: subId }),
    );
    return { kind: "ignored", eventType: "invoice.payment_failed" };
  }
  return {
    kind: "processed",
    eventType: "invoice.payment_failed",
    details: { workspaceId: result.workspaceId, status: "past_due" },
  };
}

/** Default drizzle-backed deps. Webhook route wires these in. */
export function defaultWebhookDeps(): WebhookDeps {
  return {
    tryClaimEvent: async (eventId, eventType, payload) => {
      // CLAIM SEMANTICS: return true if this caller should run the
      // handler. Two ways the row may already exist:
      //   - processed_at IS NOT NULL → genuinely duplicate, handler ran
      //     and succeeded last time. Skip (return false).
      //   - processed_at IS NULL → previous handler crashed between INSERT
      //     and markEventProcessed. Re-claim so retries can converge.
      //     We bump received_at as the cheap "I claimed it" marker; the
      //     UPDATE only fires when processed_at IS NULL so a true
      //     duplicate stays untouched.
      const db = getDb();
      const rows = await db
        .insert(stripeBillingEvents)
        .values({
          stripeEventId: eventId,
          eventType,
          payload,
        })
        .onConflictDoUpdate({
          target: stripeBillingEvents.stripeEventId,
          set: { receivedAt: new Date() },
          setWhere: sql`${stripeBillingEvents.processedAt} IS NULL`,
        })
        .returning({ id: stripeBillingEvents.id });
      return rows.length > 0;
    },
    markEventProcessed: async (eventId) => {
      const db = getDb();
      await db
        .update(stripeBillingEvents)
        .set({ processedAt: new Date() })
        .where(eq(stripeBillingEvents.stripeEventId, eventId));
    },
    bindingDeps: defaultBindingDeps(),
    upsertSubscription: async (args) => {
      const db = getDb();
      const priceIdBranded = args.priceId ? PriceId(args.priceId) : null;
      await db
        .insert(subscriptions)
        .values({
          workspaceId: args.workspaceId,
          stripeCustomerId: args.stripeCustomerId,
          stripeSubscriptionId: args.stripeSubscriptionId,
          status: args.status,
          currentPeriodEnd: args.currentPeriodEnd,
          trialEnd: args.trialEnd,
          priceId: priceIdBranded,
          cancelAtPeriodEnd: args.cancelAtPeriodEnd,
        })
        .onConflictDoUpdate({
          target: subscriptions.workspaceId,
          set: {
            stripeCustomerId: args.stripeCustomerId,
            stripeSubscriptionId: args.stripeSubscriptionId,
            status: args.status,
            currentPeriodEnd: args.currentPeriodEnd,
            trialEnd: args.trialEnd,
            priceId: priceIdBranded,
            cancelAtPeriodEnd: args.cancelAtPeriodEnd,
          },
        });
    },
    updateSubscriptionByStripeId: async (args) => {
      const db = getDb();
      const priceIdBranded = args.priceId ? PriceId(args.priceId) : null;

      // Read the existing row (previous status + workspace + owner email)
      // first so the handler can detect transitions like trialing → active.
      // One JOIN; if no row exists, the UPDATE returns zero rows below.
      const priorRows = await db
        .select({
          status: subscriptions.status,
          workspaceId: subscriptions.workspaceId,
          ownerEmail: users.email,
        })
        .from(subscriptions)
        .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
        .innerJoin(users, eq(users.id, workspaces.ownerUserId))
        .where(
          eq(subscriptions.stripeSubscriptionId, args.stripeSubscriptionId),
        )
        .limit(1);
      const prior = priorRows[0] ?? null;

      const rows = await db
        .update(subscriptions)
        .set({
          status: args.status,
          currentPeriodEnd: args.currentPeriodEnd,
          trialEnd: args.trialEnd,
          priceId: priceIdBranded,
          cancelAtPeriodEnd: args.cancelAtPeriodEnd,
        })
        .where(
          eq(subscriptions.stripeSubscriptionId, args.stripeSubscriptionId),
        )
        .returning({ workspaceId: subscriptions.workspaceId });
      const r = rows[0];
      return {
        workspaceId: r ? WorkspaceId(r.workspaceId) : null,
        previousStatus: prior?.status ?? null,
        ownerEmail: prior?.ownerEmail ?? null,
      };
    },
    markSubscriptionPastDue: async (stripeSubscriptionId) => {
      const db = getDb();
      // Only flip a live subscription; never resurrect a canceled/expired row.
      // Leaves period/price/trial untouched (unlike updateSubscriptionByStripeId)
      // so a later customer.subscription.updated can still carry the truth.
      const rows = await db
        .update(subscriptions)
        .set({ status: "past_due" })
        .where(
          and(
            eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId),
            notInArray(subscriptions.status, [
              "canceled",
              "incomplete_expired",
            ]),
          ),
        )
        .returning({ workspaceId: subscriptions.workspaceId });
      const r = rows[0];
      return { workspaceId: r ? WorkspaceId(r.workspaceId) : null };
    },
    setWorkspacePlan: async (workspaceId, plan) => {
      const db = getDb();
      await db
        .update(workspaces)
        .set({ plan })
        .where(and(eq(workspaces.id, workspaceId)));
    },
    sendTrialWelcome: async (args) => sendTrialWelcome(args),
    sendSubscriptionActive: async (args) => sendSubscriptionActive(args),
    fulfillRerun: async (args) => fulfillRerun(args, defaultFulfillRerunDeps()),
    fulfillPaidAudit: async (args) =>
      fulfillPaidAudit(args, defaultFulfillPaidAuditDeps()),
    fulfillMonitorTrialFirstScan: async (args) =>
      fulfillMonitorTrialFirstScan(args, defaultFulfillMonitorTrialDeps()),
  };
}
