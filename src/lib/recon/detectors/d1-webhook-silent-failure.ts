// src/lib/recon/detectors/d1-webhook-silent-failure.ts — §7.4 D1.
//
// Two paths:
//   With CSV    — for each state-changing event, derive expected post-event
//                 CSV state and emit when CSV disagrees (or row missing where
//                 the event implies it should exist).
//   Without CSV — partial-confidence: events with `pending_webhooks > 0`
//                 older than 24h are likely silent failures (per-event,
//                 medium severity, impact 0). Complements D2's per-endpoint
//                 view.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { ParsedRow } from "@/lib/csv/parser";
import type { IndexedCsv } from "../csv-index";
import {
  buildDedupeKey,
  expandedCustomer,
  type Finding,
  type StripeEvent,
  type StripeSubscription,
} from "../types";
import { LEAKAGE_PROBS } from "../heuristics";

const D1_EVENT_TYPES: ReadonlySet<string> = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.trial_will_end",
  "invoice.payment_succeeded",
  "invoice.payment_failed",
  "customer.created",
  "customer.deleted",
  "checkout.session.completed",
]);

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface D1Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  events: readonly StripeEvent[];
  /** Null when the audit had no CSV — switches the detector to partial-confidence mode. */
  indexedCsv: IndexedCsv | null;
  /**
   * Current (non-canceled) subscriptions from the active-subs pull, keyed by
   * Stripe customer id by the detector. Used to suppress STALE events: a
   * historical `subscription.deleted` / `trial_will_end` / `payment_failed`
   * that has since been superseded (resubscribe / convert / recovery) must not
   * be flagged against today's already-correct CSV. Optional — when omitted
   * (unit tests in isolation, or a degraded active-subs pull) the detector
   * keeps its event-only behavior.
   */
  activeSubscriptions?: readonly StripeSubscription[];
  scanAt: Date;
}

/** Per-customer snapshot of current Stripe state used for staleness checks.
 *  Note `listActiveSubscriptions` returns every NON-CANCELED sub (incl.
 *  `unpaid`, `incomplete`, `paused`), so we look at concrete statuses rather
 *  than mere presence — `unpaid`/`incomplete` do NOT justify a CSV "active". */
interface CurrentState {
  /** Has a sub in a genuinely-serving status (active / trialing / past_due). */
  serving: boolean;
  /** At least one current sub is `trialing`. */
  trialing: boolean;
  /** At least one current sub is `past_due` or `unpaid` (still dunning). */
  dunning: boolean;
}

const NO_CURRENT_STATE: CurrentState = {
  serving: false,
  trialing: false,
  dunning: false,
};

const SERVING_STATUSES: ReadonlySet<StripeSubscription["status"]> = new Set([
  "active",
  "trialing",
  "past_due",
]);

// Indexed under BOTH the Stripe customer id and the (lowercased) customer
// email, so the staleness lookup mirrors the CSV join's id-first/email-fallback
// matching — otherwise suppression silently never engages for CSVs keyed by a
// founder-internal id (a common solo-founder shape).
function buildCurrentStateIndex(
  subs: readonly StripeSubscription[],
): Map<string, CurrentState> {
  const byKey = new Map<string, CurrentState>();
  const apply = (key: string, status: StripeSubscription["status"]): void => {
    const prev = byKey.get(key) ?? NO_CURRENT_STATE;
    byKey.set(key, {
      serving: prev.serving || SERVING_STATUSES.has(status),
      trialing: prev.trialing || status === "trialing",
      dunning: prev.dunning || status === "past_due" || status === "unpaid",
    });
  };
  for (const sub of subs) {
    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;
    apply(customer.id, sub.status);
    if (customer.email) apply(customer.email.toLowerCase(), sub.status);
  }
  return byKey;
}

export interface D1Output {
  findings: Finding[];
}

export function detectD1(input: D1Input): D1Output {
  return input.indexedCsv === null
    ? detectWithoutCsv(input)
    : detectWithCsv(input, input.indexedCsv);
}

// ─── With-CSV path ──────────────────────────────────────────────────────────

function detectWithCsv(input: D1Input, indexedCsv: IndexedCsv): D1Output {
  // Accumulate by dedupeKey so the in-memory findings count matches what
  // persistFindings stores (it upserts on (audit_run_id, dedupe_key) with
  // onConflictDoNothing). Repeated invoices for one subscription share a
  // dedupeKey post-rollup; we keep one finding and aggregate the invoice ids.
  const byKey = new Map<string, Finding>();
  const add = (f: Finding): void => {
    const existing = byKey.get(f.dedupeKey);
    if (!existing) {
      byKey.set(f.dedupeKey, f);
      return;
    }
    const prev = existing.stripeValue as { invoiceIds?: string[] };
    const next = f.stripeValue as { invoiceIds?: string[] };
    if (prev.invoiceIds && next.invoiceIds) {
      for (const id of next.invoiceIds) {
        if (!prev.invoiceIds.includes(id)) prev.invoiceIds.push(id);
      }
    }
  };
  const currentByKey = buildCurrentStateIndex(input.activeSubscriptions ?? []);

  for (const event of input.events) {
    if (!D1_EVENT_TYPES.has(event.type)) continue;

    const ref = extractCustomerRef(event);
    // No customer reference at all means we can't join — skip silently.
    // (Some checkout sessions have neither customer id nor customer_email
    // for guest flows; those don't drive D1.)
    if (ref.customerId === null && ref.customerEmail === null) continue;

    // Cross-check the event against the customer's CURRENT Stripe state so a
    // superseded historical event doesn't fire against the now-correct CSV.
    // id-first, email-fallback — mirrors the CSV join.
    const current =
      (ref.customerId !== null ? currentByKey.get(ref.customerId) : undefined) ??
      (ref.customerEmail !== null
        ? currentByKey.get(ref.customerEmail)
        : undefined) ??
      NO_CURRENT_STATE;

    const csvRows = indexedCsv.findCustomer(
      ref.customerId ?? "",
      ref.customerEmail,
    );

    if (csvRows.length === 0) {
      const verdict = classifyMismatch(event, null, current);
      if (verdict === null) continue;
      add(buildFinding(input, event, null, verdict, ref));
      continue;
    }

    for (const csvRow of csvRows) {
      const verdict = classifyMismatch(event, csvRow, current);
      if (verdict === null) continue;
      add(buildFinding(input, event, csvRow, verdict, ref));
    }
  }

  return { findings: [...byKey.values()] };
}

// ─── Without-CSV path ───────────────────────────────────────────────────────

function detectWithoutCsv(input: D1Input): D1Output {
  const findings: Finding[] = [];
  const cutoffMs = input.scanAt.getTime() - TWENTY_FOUR_HOURS_MS;

  for (const event of input.events) {
    if (!D1_EVENT_TYPES.has(event.type)) continue;
    if (event.pending_webhooks <= 0) continue;
    const eventCreatedMs = event.created * 1000;
    // Still inside Stripe's retry window — too fresh to flag.
    if (eventCreatedMs > cutoffMs) continue;

    const ageHours = Math.round(
      (input.scanAt.getTime() - eventCreatedMs) / (60 * 60 * 1000),
    );

    findings.push({
      workspaceId: input.workspaceId,
      auditRunId: input.auditRunId,
      category: "D1",
      severity: "medium",
      stripeObjectType: "event",
      stripeObjectId: event.id,
      csvRowExternalId: null,
      stripeValue: {
        eventType: event.type,
        pendingWebhooks: event.pending_webhooks,
        createdAt: new Date(eventCreatedMs).toISOString(),
      },
      csvValue: null,
      dollarImpactCents: 0,
      explanation: `Stripe event ${event.id} (${event.type}) still has ${event.pending_webhooks} pending webhook(s) ${ageHours}h after creation — likely silent failure. Partial confidence: no app-DB CSV provided, so we can't confirm a state mismatch.`,
      dedupeKey: buildDedupeKey({
        category: "D1",
        stripeObjectId: event.id,
        csvRowExternalId: null,
        normalizedValuePair: "silent_failure",
      }),
    });
  }

  return { findings };
}

// ─── Mismatch classification ────────────────────────────────────────────────

interface Verdict {
  severity: "critical" | "high" | "medium";
  explanation: string;
}

function classifyMismatch(
  event: StripeEvent,
  csvRow: ParsedRow | null,
  current: CurrentState,
): Verdict | null {
  const obj = event.data.object;

  switch (event.type) {
    case "customer.subscription.deleted": {
      // Spec critical: cancelled-Stripe-but-active-app.
      if (csvRow === null) return null;
      if (csvRow.status === "canceled") return null;
      // Stale-event guard: the customer has a current serving sub, so the old
      // cancellation was processed and they simply re-subscribed — CSV active
      // is correct, not drift.
      if (current.serving) return null;
      return {
        severity: "critical",
        explanation: `Stripe subscription was canceled (event ${event.id}) but app DB still has ${csvRow.externalCustomerId} as ${csvRow.status}. Customer retains access while billing has stopped — refund-liability risk.`,
      };
    }

    case "customer.subscription.created": {
      if (csvRow === null) {
        return {
          severity: "high",
          explanation: `Stripe subscription was created (event ${event.id}) but app DB has no row for this customer. Provisioning webhook likely silent.`,
        };
      }
      // Row exists — V1 doesn't try to validate status here (in-flight webhooks).
      return null;
    }

    case "customer.subscription.updated": {
      if (csvRow === null) return null;
      const subStatus = stringField(obj, "status");

      // Spec critical: trial-converted-but-still-flagged-trial.
      if (subStatus === "active" && csvRow.isTrial === true) {
        return {
          severity: "critical",
          explanation: `Stripe subscription transitioned to active (event ${event.id}) but app DB still has ${csvRow.externalCustomerId} flagged is_trial=true. Trial converted but the conversion webhook never landed — paid features at trial price.`,
        };
      }

      // Generic active↔canceled disagreements (D3 covers the broader steady-state
      // case; D1 fires here on the specific event-driven mismatch).
      if (subStatus === "active" && csvRow.status === "canceled") {
        return {
          severity: "high",
          explanation: `Stripe subscription update set status=active (event ${event.id}) but app DB has ${csvRow.externalCustomerId} as canceled. Reactivation webhook likely silent.`,
        };
      }
      if (subStatus === "canceled" && csvRow.status === "active") {
        // Stale-event guard: a later event re-activated the customer (they have
        // a current serving sub), so the historical cancel no longer reflects state.
        if (current.serving) return null;
        return {
          severity: "critical",
          explanation: `Stripe subscription update set status=canceled (event ${event.id}) but app DB has ${csvRow.externalCustomerId} as active. Customer retains access without billing.`,
        };
      }
      return null;
    }

    case "customer.subscription.trial_will_end": {
      if (csvRow === null) return null;
      // App should know it's a trial if Stripe is sending trial_will_end.
      if (csvRow.isTrial !== true) {
        // Stale-event guard: the customer has a current serving sub that is no
        // longer trialing — the trial already converted, so is_trial=false is
        // the correct current state, not a missed trial-start webhook.
        if (current.serving && !current.trialing) return null;
        return {
          severity: "medium",
          explanation: `Stripe sent trial_will_end (event ${event.id}) for ${csvRow.externalCustomerId} but app DB doesn't flag this row as is_trial=true. The original trial-start webhook may have been silent.`,
        };
      }
      return null;
    }

    case "invoice.payment_succeeded": {
      // Spec critical: paid-Stripe-but-no-user.
      if (csvRow === null) {
        return {
          severity: "critical",
          explanation: `Stripe charged a successful payment (event ${event.id}) but app DB has no row for this customer. Paying user not provisioned — invoice.paid webhook likely silent.`,
        };
      }
      if (csvRow.status === "canceled") {
        return {
          severity: "high",
          explanation: `Stripe charged a successful payment (event ${event.id}) but app DB has ${csvRow.externalCustomerId} as canceled. Charged a canceled customer — refund liability.`,
        };
      }
      return null;
    }

    case "invoice.payment_failed": {
      if (csvRow === null) return null;
      // App already knows — no finding.
      if (csvRow.isPaymentFailed === true) return null;
      if (csvRow.status === "active") {
        // Stale-event guard: the customer has a current serving sub and is no
        // longer past_due/unpaid — the payment recovered, so active+no-flag is
        // the correct current state, not a missed dunning webhook.
        if (current.serving && !current.dunning) return null;
        return {
          severity: "high",
          explanation: `Stripe payment failed (event ${event.id}) but app DB has ${csvRow.externalCustomerId} as active without is_payment_failed flag. Dunning webhook likely silent.`,
        };
      }
      return null;
    }

    case "customer.created": {
      if (csvRow === null) {
        return {
          severity: "high",
          explanation: `Stripe created customer (event ${event.id}) but app DB has no row for them. customer.created webhook likely silent.`,
        };
      }
      return null;
    }

    case "customer.deleted": {
      if (csvRow === null) return null;
      if (csvRow.status === "canceled") return null;
      // Stale-event guard: the customer has a current serving sub, so they
      // clearly still exist (or were recreated) — the old delete is superseded.
      if (current.serving) return null;
      return {
        severity: "high",
        explanation: `Stripe deleted customer (event ${event.id}) but app DB has ${csvRow.externalCustomerId} as ${csvRow.status}. customer.deleted webhook likely silent — orphaned app row.`,
      };
    }

    case "checkout.session.completed": {
      if (csvRow === null) {
        return {
          severity: "high",
          explanation: `Stripe checkout session completed (event ${event.id}) but app DB has no row for this customer. Post-checkout provisioning webhook likely silent.`,
        };
      }
      return null;
    }

    default:
      return null;
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function extractCustomerRef(event: StripeEvent): {
  customerId: string | null;
  customerEmail: string | null;
} {
  const obj = event.data.object;

  // Customer events: the object IS the customer.
  if (event.type === "customer.created" || event.type === "customer.deleted") {
    const id = stringField(obj, "id");
    const email = stringField(obj, "email");
    return {
      customerId: id,
      customerEmail: email !== null ? email.toLowerCase() : null,
    };
  }

  // Everything else: read `customer` (id or expanded object). Checkout
  // sessions also expose `customer_email` for guest-mode flows.
  const cust = obj["customer"];
  let customerId: string | null = null;
  if (typeof cust === "string") {
    customerId = cust;
  } else if (cust !== null && typeof cust === "object") {
    const inner = cust as Record<string, unknown>;
    if (typeof inner["id"] === "string") customerId = inner["id"];
  }

  const customerEmail = stringField(obj, "customer_email");

  return {
    customerId,
    customerEmail: customerEmail !== null ? customerEmail.toLowerCase() : null,
  };
}

function stringField(
  obj: Record<string, unknown>,
  key: string,
): string | null {
  const v = obj[key];
  return typeof v === "string" ? v : null;
}

function buildFinding(
  input: D1Input,
  event: StripeEvent,
  csvRow: ParsedRow | null,
  verdict: Verdict,
  ref: { customerId: string | null; customerEmail: string | null },
): Finding {
  const invoiceId = typeof event.data.object["id"] === "string"
    ? (event.data.object["id"] as string)
    : event.id;
  // Leakage rolls up via MAX-per-stripeObjectId. Repeated invoices for one
  // matched customer must collapse, else N monthly charges each add the full
  // MRR. Roll matched invoice findings up to their subscription (or customer),
  // keeping the raw invoice id(s) in stripeValue. Unmatched (no-CSV-row)
  // invoice findings have impact 0 and keep the invoice id as their object.
  const rollup =
    event.type.startsWith("invoice.") && csvRow !== null
      ? invoiceRollup(event, ref)
      : null;
  const stripeObjectId = rollup?.id ?? invoiceId;
  // Keep type and id in agreement: a rolled-up invoice finding's object is now
  // a subscription/customer, not the invoice.
  const stripeObjectType = rollup?.type ?? stripeObjectTypeFor(event.type);

  const mrrCents = csvRow?.mrrCents ?? 0;
  const dollarImpactCents = Math.round(mrrCents * LEAKAGE_PROBS.silentWebhook);

  return {
    workspaceId: input.workspaceId,
    auditRunId: input.auditRunId,
    category: "D1",
    severity: verdict.severity,
    stripeObjectType,
    stripeObjectId,
    csvRowExternalId: csvRow?.externalCustomerId ?? null,
    stripeValue: {
      eventType: event.type,
      eventId: event.id,
      customerId: ref.customerId,
      ...(event.type.startsWith("invoice.") ? { invoiceIds: [invoiceId] } : {}),
      ...(typeof event.data.object["status"] === "string"
        ? { status: event.data.object["status"] }
        : {}),
    },
    csvValue:
      csvRow !== null
        ? {
            externalCustomerId: csvRow.externalCustomerId,
            status: csvRow.status,
            isTrial: csvRow.isTrial ?? null,
            isPaymentFailed: csvRow.isPaymentFailed ?? null,
          }
        : null,
    dollarImpactCents,
    explanation: verdict.explanation,
    // H4: dedupe identity is (D1, stripeObjectId, csvRow.externalId) + the drift
    // DIRECTION, not just event.type. Two distinct subscription.updated drifts
    // on one sub (e.g. →active-trial-convert vs →canceled) carry the same event
    // type but disagree in opposite directions; keying on type alone collapsed
    // them and dropped one. Encoding stripe-status + csv-status + trial keeps
    // them distinct while repeated invoices (same direction) still collapse.
    // All fields are static (no amounts/timestamps), so re-scans stay stable.
    dedupeKey: buildDedupeKey({
      category: "D1",
      stripeObjectId,
      csvRowExternalId: csvRow?.externalCustomerId ?? null,
      normalizedValuePair: `event=${event.type}|stripe=${
        typeof event.data.object["status"] === "string"
          ? event.data.object["status"]
          : ""
      }|csv=${csvRow?.status ?? ""}|trial=${csvRow?.isTrial ?? ""}`,
    }),
  };
}

/** Rollup object for a matched invoice finding: the subscription it belongs to,
 *  else the customer, so repeated charges collapse under the leakage MAX.
 *  Returns null when neither is available (keep the invoice id as the object). */
function invoiceRollup(
  event: StripeEvent,
  ref: { customerId: string | null },
): { id: string; type: string } | null {
  const sub = event.data.object["subscription"];
  if (typeof sub === "string" && sub !== "") {
    return { id: sub, type: "subscription" };
  }
  if (ref.customerId !== null) return { id: ref.customerId, type: "customer" };
  return null;
}

function stripeObjectTypeFor(eventType: string): string {
  if (eventType.startsWith("customer.subscription.")) return "subscription";
  if (eventType.startsWith("invoice.")) return "invoice";
  if (eventType.startsWith("customer.")) return "customer";
  if (eventType.startsWith("checkout.session.")) return "checkout_session";
  return "event";
}
