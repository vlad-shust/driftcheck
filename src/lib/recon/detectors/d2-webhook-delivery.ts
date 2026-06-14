// src/lib/recon/detectors/d2-webhook-delivery.ts
//
// Master R2 caveat: Stripe's `events` API does not expose per-endpoint
// delivery state. We compute one workspace-wide success ratio and assign
// it to every configured endpoint; the PDF methodology footer documents
// this. Don't try to be more clever in V1.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import {
  buildDedupeKey,
  type Finding,
  type StripeEvent,
  type StripeWebhookEndpoint,
} from "../types";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

const HIGH_SEVERITY_EVENT_TYPES: ReadonlySet<string> = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.trial_will_end",
  "invoice.payment_succeeded",
  "invoice.payment_failed",
  "checkout.session.completed",
  "customer.created",
  "customer.deleted",
]);

export interface D2Input {
  workspaceId: WorkspaceId;
  auditRunId: AuditRunId;
  endpoints: readonly StripeWebhookEndpoint[];
  events: readonly StripeEvent[];
  /** When the scan ran. Used to apply the ≥24h "didn't drain" rule. */
  scanAt: Date;
}

export interface D2Output {
  findings: Finding[];
  /** Per-endpoint snapshot for `webhook_endpoints_observed` row writes. */
  observed: Array<{
    endpoint: StripeWebhookEndpoint;
    successRatio30d: number;
    undrainedHighSeverityCount: number;
    lastFailureAt: Date | null;
  }>;
}

export function detectD2(input: D2Input): D2Output {
  const cutoff = input.scanAt.getTime() - TWENTY_FOUR_HOURS_MS;
  const eventsConsidered = input.events.length;
  let drainedCount = 0;
  let undrainedHighSev = 0;
  const undrainedHighSevIds: string[] = [];
  let lastFailureAt: Date | null = null;

  for (const ev of input.events) {
    const eventCreatedMs = ev.created * 1000;
    const ageOk = eventCreatedMs <= cutoff;
    const drained = ev.pending_webhooks === 0;

    if (drained) {
      drainedCount += 1;
      continue;
    }

    // Too fresh to count: Stripe may still be retrying. Treat as drained so
    // retries-in-flight don't drag the ratio down.
    if (!ageOk) {
      drainedCount += 1;
      continue;
    }

    const t = new Date(eventCreatedMs);
    if (lastFailureAt === null || t > lastFailureAt) lastFailureAt = t;

    if (HIGH_SEVERITY_EVENT_TYPES.has(ev.type)) {
      undrainedHighSev += 1;
      undrainedHighSevIds.push(ev.id);
    }
  }

  const successRatio =
    eventsConsidered === 0 ? 1 : drainedCount / eventsConsidered;

  const findings: Finding[] = [];

  for (const endpoint of input.endpoints) {
    // Stripe makes no delivery attempts to disabled endpoints, so a
    // workspace-wide undrained-event signal must not be pinned on them. They
    // still appear in `observed` below (recorded with isActive:false).
    if (endpoint.status !== "enabled") continue;

    const flagRatio = successRatio < 0.95;
    const flagHighSev = undrainedHighSev >= 1;
    if (!flagRatio && !flagHighSev) continue;

    // §7.4 severity rubric: high if any high-sev event missed; medium for ratio-only failures.
    const severity = flagHighSev ? "high" : "medium";

    const explanation = flagHighSev
      ? `Endpoint ${endpoint.url} has ${undrainedHighSev} high-severity events (subscription/invoice/checkout) that did not drain to pending_webhooks=0 within 24h. Each one likely means a state change in Stripe that your app never received. Last failure: ${lastFailureAt?.toISOString() ?? "unknown"}.`
      : `Endpoint ${endpoint.url} delivered ${(successRatio * 100).toFixed(1)}% of events within 24h over the scan window — below the 95% threshold. Stripe retries for 3 days; events that never reach 200 within that window are silent state losses.`;

    const stripeValue = {
      endpointId: endpoint.id,
      url: endpoint.url,
      successRatio30d: successRatio,
      eventsConsidered,
      undrainedHighSeverity: undrainedHighSev,
      undrainedHighSeverityIds: undrainedHighSevIds.slice(0, 5),
    };

    findings.push({
      workspaceId: input.workspaceId,
      auditRunId: input.auditRunId,
      category: "D2",
      severity,
      stripeObjectType: "webhook_endpoint",
      stripeObjectId: endpoint.id,
      csvRowExternalId: null,
      stripeValue,
      csvValue: null,
      // V1: no per-endpoint dollar impact; the PDF cover aggregates D2 via a
      // fixed conservative multiple.
      dollarImpactCents: 0,
      explanation,
      // H4: dedupe identity is (category, endpointId). No ratio/count
      // numerics — those churn every scan as the event window shifts and
      // would break V1.5 ack/dismiss survival across re-scans.
      dedupeKey: buildDedupeKey({
        category: "D2",
        stripeObjectId: endpoint.id,
        csvRowExternalId: null,
        normalizedValuePair: "delivery",
      }),
    });
  }

  return {
    findings,
    observed: input.endpoints.map((endpoint) => ({
      endpoint,
      successRatio30d: successRatio,
      undrainedHighSeverityCount: undrainedHighSev,
      lastFailureAt,
    })),
  };
}
