// src/lib/recon/detectors/d2-webhook-delivery.test.ts
import { describe, expect, it } from "vitest";
import { detectD2 } from "./d2-webhook-delivery";
import {
  AuditRunId,
  WorkspaceId,
  WebhookEndpointId as toEndpointId,
} from "@/lib/types/brand";
import type { StripeEvent, StripeWebhookEndpoint } from "../types";

const WS = WorkspaceId("ws_test");
const RUN = AuditRunId("run_test");

function endpoint(id: string, url: string): StripeWebhookEndpoint {
  // Cast through a known-good helper to keep branded-type discipline in tests.
  void toEndpointId;
  return {
    id,
    url,
    enabled_events: ["*"],
    status: "enabled",
    created: 1735689600,
  };
}

function ev(opts: {
  id: string;
  type: string;
  ageHours: number;
  pending: number;
  scanAt: Date;
}): StripeEvent {
  return {
    id: opts.id,
    type: opts.type,
    created: Math.floor((opts.scanAt.getTime() - opts.ageHours * 3600 * 1000) / 1000),
    pending_webhooks: opts.pending,
    request: null,
    data: { object: { id: `obj_${opts.id}` } },
  };
}

describe("D2 detector — webhook delivery failure", () => {
  const scanAt = new Date("2026-04-28T12:00:00Z");
  const endpoints = [endpoint("we_1", "https://api.example.com/stripe-webhooks")];

  it("emits no findings when every event drained", () => {
    const events: StripeEvent[] = [
      ev({ id: "evt_1", type: "invoice.payment_succeeded", ageHours: 48, pending: 0, scanAt }),
      ev({ id: "evt_2", type: "customer.subscription.updated", ageHours: 30, pending: 0, scanAt }),
    ];
    const out = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    expect(out.findings).toHaveLength(0);
    expect(out.observed[0]?.successRatio30d).toBe(1);
  });

  it("emits a high-severity finding when a state-changing event didn't drain in 24h", () => {
    const events: StripeEvent[] = [
      // Drained
      ev({ id: "evt_1", type: "invoice.payment_succeeded", ageHours: 48, pending: 0, scanAt }),
      // Un-drained, old enough, high-severity type
      ev({
        id: "evt_2",
        type: "customer.subscription.deleted",
        ageHours: 48,
        pending: 1,
        scanAt,
      }),
    ];
    const out = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    expect(out.findings).toHaveLength(1);
    const finding = out.findings[0];
    expect(finding?.category).toBe("D2");
    expect(finding?.severity).toBe("high");
    expect(finding?.stripeObjectId).toBe("we_1");
    expect(finding?.explanation).toMatch(/customer\.subscription\.deleted|high-severity/i);
  });

  it("emits a medium-severity finding when ratio < 0.95 with no high-sev miss", () => {
    // 100 events; 6 didn't drain; none are high-sev → ratio 0.94 → medium.
    const events: StripeEvent[] = [];
    for (let i = 0; i < 94; i++) {
      events.push(
        ev({ id: `evt_${i}`, type: "charge.succeeded", ageHours: 48, pending: 0, scanAt }),
      );
    }
    for (let i = 0; i < 6; i++) {
      events.push(
        ev({
          id: `evt_undrained_${i}`,
          // not in HIGH_SEVERITY_EVENT_TYPES
          type: "charge.dispute.funds_withdrawn",
          ageHours: 48,
          pending: 1,
          scanAt,
        }),
      );
    }
    const out = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("medium");
  });

  it("does not penalise events younger than 24h (Stripe may still be retrying)", () => {
    const events: StripeEvent[] = [
      ev({
        id: "evt_fresh",
        type: "customer.subscription.deleted",
        ageHours: 1, // too fresh
        pending: 1,
        scanAt,
      }),
      ev({ id: "evt_drained", type: "invoice.payment_succeeded", ageHours: 48, pending: 0, scanAt }),
    ];
    const out = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    expect(out.findings).toHaveLength(0);
  });

  it("dedupe keys are stable across scans of the same state", () => {
    const events: StripeEvent[] = [
      ev({
        id: "evt_2",
        type: "customer.subscription.deleted",
        ageHours: 48,
        pending: 1,
        scanAt,
      }),
    ];
    const a = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    const b = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints, events, scanAt });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });

  it("emits zero findings when there are no endpoints (workspace not yet configured)", () => {
    const events: StripeEvent[] = [
      ev({
        id: "evt_2",
        type: "customer.subscription.deleted",
        ageHours: 48,
        pending: 1,
        scanAt,
      }),
    ];
    const out = detectD2({
      workspaceId: WS,
      auditRunId: RUN,
      endpoints: [],
      events,
      scanAt,
    });
    expect(out.findings).toHaveLength(0);
    expect(out.observed).toHaveLength(0);
  });

  // Bug #5: Stripe makes no delivery attempts to disabled endpoints, so a
  // workspace-wide undrained-event signal must not be pinned on them.
  it("does not flag a disabled endpoint, but still records it in observed", () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const eps: StripeWebhookEndpoint[] = [
      { ...endpoint("we_on", "https://api.example.com/on"), status: "enabled" },
      { ...endpoint("we_off", "https://api.example.com/off"), status: "disabled" },
    ];
    const events = [
      // one undrained high-severity event, ≥24h old → workspace-wide signal
      ev({ id: "evt_1", type: "invoice.payment_failed", ageHours: 48, pending: 1, scanAt }),
    ];
    const out = detectD2({ workspaceId: WS, auditRunId: RUN, endpoints: eps, events, scanAt });
    // Only the enabled endpoint is flagged.
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.stripeObjectId).toBe("we_on");
    // Both endpoints are still observed (disabled one recorded with isActive:false downstream).
    expect(out.observed.map((o) => o.endpoint.id).sort()).toEqual(["we_off", "we_on"]);
  });
});
