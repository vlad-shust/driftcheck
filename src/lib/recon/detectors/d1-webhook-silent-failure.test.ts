// src/lib/recon/detectors/d1-webhook-silent-failure.test.ts
import { describe, expect, it } from "vitest";
import { detectD1 } from "./d1-webhook-silent-failure";
import { buildIndexedCsv } from "../csv-index";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeEvent, StripeSubscription } from "../types";
import { computeTotalLeakageCents } from "../leakage";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
const SCAN_AT = new Date("2026-05-01T12:00:00Z");

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cust_app_1",
    email: "user@example.com",
    planCode: "pro",
    status: "active",
    mrrCents: 2900,
    ...overrides,
  };
}

function ev(opts: {
  id: string;
  type: string;
  object: Record<string, unknown>;
  pendingWebhooks?: number;
  createdEpoch?: number;
}): StripeEvent {
  return {
    id: opts.id,
    type: opts.type,
    created: opts.createdEpoch ?? Math.floor(SCAN_AT.getTime() / 1000) - 3600,
    pending_webhooks: opts.pendingWebhooks ?? 0,
    request: null,
    data: { object: opts.object },
  };
}

/** A current (non-canceled) subscription from the active-subs pull, used by D1
 *  to cross-check whether a historical event has since been superseded. */
function activeSub(
  customerId: string,
  status: StripeSubscription["status"],
): StripeSubscription {
  return {
    id: `sub_${customerId}`,
    status,
    customer: { id: customerId, email: null },
    created: 1735689600,
  };
}

const DAYS_S = 24 * 60 * 60;

describe("D1 detector — webhook silent failure (with CSV)", () => {
  it("CRITICAL: subscription.deleted but CSV row still active", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_1",
          type: "customer.subscription.deleted",
          object: { id: "sub_1", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("critical");
    expect(f?.stripeObjectType).toBe("subscription");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.csvRowExternalId).toBe("cus_x");
    // 2900 * 0.30 = 870
    expect(f?.dollarImpactCents).toBe(870);
  });

  it("SUPPRESS: subscription.deleted and CSV already canceled", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "canceled" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_1",
          type: "customer.subscription.deleted",
          object: { id: "sub_1", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("CRITICAL: invoice.payment_succeeded but CSV row missing", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_other", email: "other@x.io" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_2",
          type: "invoice.payment_succeeded",
          object: { id: "in_1", customer: "cus_missing" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("critical");
    expect(f?.stripeObjectType).toBe("invoice");
    expect(f?.stripeObjectId).toBe("in_1");
    expect(f?.csvRowExternalId).toBeNull();
    // No CSV row → no mrrCents → impact 0.
    expect(f?.dollarImpactCents).toBe(0);
  });

  it("CRITICAL: subscription.updated to active but CSV is_trial=true", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_t", isTrial: true, status: "trialing" }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_3",
          type: "customer.subscription.updated",
          object: { id: "sub_t", customer: "cus_t", status: "active" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("critical");
    expect(out.findings[0]?.dollarImpactCents).toBe(870);
  });

  it("HIGH: customer.created but CSV row missing", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_known" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_4",
          type: "customer.created",
          object: { id: "cus_new", email: "newuser@x.io" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
    expect(out.findings[0]?.stripeObjectType).toBe("customer");
    expect(out.findings[0]?.stripeObjectId).toBe("cus_new");
  });

  it("HIGH: customer.deleted but CSV row still active", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_5",
          type: "customer.deleted",
          object: { id: "cus_x", email: "user@example.com" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("MEDIUM: trial_will_end but CSV is_trial != true", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", isTrial: false }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_6",
          type: "customer.subscription.trial_will_end",
          object: { id: "sub_x", customer: "cus_x" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("medium");
  });

  it("HIGH: invoice.payment_failed + CSV active + no flag", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", status: "active" }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_7",
          type: "invoice.payment_failed",
          object: { id: "in_pf", customer: "cus_x" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("SUPPRESS: invoice.payment_failed but CSV already flagged", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", status: "active", isPaymentFailed: true }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_7b",
          type: "invoice.payment_failed",
          object: { id: "in_pf", customer: "cus_x" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("HIGH: checkout.session.completed but CSV row missing", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_other" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_8",
          type: "checkout.session.completed",
          object: { id: "cs_1", customer: "cus_new" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
    expect(out.findings[0]?.stripeObjectType).toBe("checkout_session");
  });

  it("LOOKUP: falls back to email when external_customer_id misses", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "internal_42", email: "user@example.com" }),
    ]);
    // Stripe sub uses "cus_xyz" (Stripe id), CSV uses "internal_42" (founder's
    // own id). Email match drives the join.
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_9",
          type: "invoice.payment_succeeded",
          object: {
            id: "in_xyz",
            customer: "cus_xyz",
            customer_email: "user@example.com",
          },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    // CSV row exists, status=active, payment success — no mismatch.
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: events not in the D1 type list", () => {
    const idx = buildIndexedCsv([row()]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_skip",
          type: "charge.refunded",
          object: { id: "ch_1", customer: "cus_app_1" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("MULTI-ROW: emits one finding per matching CSV row when email is shared", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "internal_a", email: "shared@x.io", status: "active" }),
      row({ externalCustomerId: "internal_b", email: "shared@x.io", status: "active" }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_multi",
          type: "customer.subscription.deleted",
          object: {
            id: "sub_x",
            customer: "cus_unknown",
            customer_email: "shared@x.io",
          },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(2);
    expect(out.findings.map((f) => f.csvRowExternalId).sort()).toEqual([
      "internal_a",
      "internal_b",
    ]);
  });

  it("SKIP: subscription.created with row already present (no false-positive)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_c",
          type: "customer.subscription.created",
          object: { id: "sub_c", customer: "cus_x", status: "active" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });
});

describe("D1 detector — without CSV (partial confidence)", () => {
  const TWENTY_FIVE_HRS_S = 25 * 60 * 60;

  it("MEDIUM: pending_webhooks > 0 + age > 24h", () => {
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_stuck",
          type: "customer.subscription.created",
          object: { id: "sub_stuck", customer: "cus_x" },
          pendingWebhooks: 1,
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - TWENTY_FIVE_HRS_S,
        }),
      ],
      indexedCsv: null,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("medium");
    expect(f?.stripeObjectType).toBe("event");
    expect(f?.stripeObjectId).toBe("evt_stuck");
    expect(f?.dollarImpactCents).toBe(0);
    expect(f?.csvRowExternalId).toBeNull();
  });

  it("SKIP: pending_webhooks > 0 but still inside 24h retry window", () => {
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_fresh",
          type: "customer.subscription.created",
          object: { id: "sub_fresh", customer: "cus_x" },
          pendingWebhooks: 1,
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - 3600, // 1h ago
        }),
      ],
      indexedCsv: null,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: pending_webhooks = 0 (drained)", () => {
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_drained",
          type: "customer.subscription.created",
          object: { id: "sub_d", customer: "cus_x" },
          pendingWebhooks: 0,
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - TWENTY_FIVE_HRS_S,
        }),
      ],
      indexedCsv: null,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: stuck event but type not in D1 list", () => {
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_other",
          type: "charge.succeeded",
          object: { id: "ch_1" },
          pendingWebhooks: 1,
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - TWENTY_FIVE_HRS_S,
        }),
      ],
      indexedCsv: null,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("DEDUPE: stable across re-scan (same event re-processed)", () => {
    const event = ev({
      id: "evt_stable",
      type: "customer.subscription.deleted",
      object: { id: "sub_s", customer: "cus_x" },
      pendingWebhooks: 1,
      createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - TWENTY_FIVE_HRS_S,
    });
    const a = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [event],
      indexedCsv: null,
      scanAt: SCAN_AT,
    });
    const b = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [event],
      indexedCsv: null,
      // Different scan time — dedupe key must not depend on it.
      scanAt: new Date(SCAN_AT.getTime() + 60 * 60 * 1000),
    });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });
});

// Bug #1: the with-CSV path joined EVERY event in the 90-day window to the
// CURRENT CSV snapshot, with no recency/supersession guard. A historical event
// that has since been superseded (churn→resubscribe, trial→convert,
// dunning→recover) fired a false finding against today's correct CSV state.
// The fix cross-checks each event against the current active-subs pull.
describe("D1 detector — stale-event suppression (cross-check vs current Stripe state)", () => {
  it("SUPPRESS: subscription.deleted 60d ago but customer has a current active sub (churn→resubscribe)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_del",
          type: "customer.subscription.deleted",
          object: { id: "sub_old", customer: "cus_x", status: "canceled" },
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - 60 * DAYS_S,
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [activeSub("cus_x", "active")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("FIRES: subscription.deleted and customer has NO current sub (genuine canceled-but-active drift)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_del",
          type: "customer.subscription.deleted",
          object: { id: "sub_old", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("critical");
  });

  it("FIRES: subscription.deleted and the customer's only current sub is unpaid (not serving — doesn't justify CSV active)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_del",
          type: "customer.subscription.deleted",
          object: { id: "sub_old", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      // unpaid = Stripe stopped collecting; CSV "active" is still drift.
      activeSubscriptions: [activeSub("cus_x", "unpaid")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("critical");
  });

  it("SUPPRESS: trial_will_end 80d ago but the sub already converted (current status active)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", isTrial: false })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_t",
          type: "customer.subscription.trial_will_end",
          object: { id: "sub_x", customer: "cus_x" },
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - 80 * DAYS_S,
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [activeSub("cus_x", "active")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("FIRES: trial_will_end and the sub is STILL trialing but CSV not flagged is_trial", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", isTrial: false })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_t",
          type: "customer.subscription.trial_will_end",
          object: { id: "sub_x", customer: "cus_x" },
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [activeSub("cus_x", "trialing")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("medium");
  });

  it("SUPPRESS: invoice.payment_failed 70d ago but the customer recovered (current status active)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_pf",
          type: "invoice.payment_failed",
          object: { id: "in_pf", customer: "cus_x" },
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - 70 * DAYS_S,
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [activeSub("cus_x", "active")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("FIRES: invoice.payment_failed and the customer is still past_due (real silent dunning)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_pf",
          type: "invoice.payment_failed",
          object: { id: "in_pf", customer: "cus_x" },
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [activeSub("cus_x", "past_due")],
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("BACKWARD-COMPAT: no activeSubscriptions provided → keeps event-only behavior (fires)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x", status: "active" })]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_del",
          type: "customer.subscription.deleted",
          object: { id: "sub_old", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    expect(out.findings).toHaveLength(1);
  });
});

// Bug #2: D1 keyed invoice findings on the invoice id, so the leakage rollup
// (MAX per stripeObjectId) could not collapse repeated charges to one customer
// — N paid invoices each added the full MRR. The fix rolls matched invoice
// findings up to the subscription (or customer) so they collapse under MAX.
describe("D1 detector — leakage rollup collapses repeated invoices", () => {
  it("3 payment_succeeded charges on one canceled customer count ONCE in leakage (MAX, not Σ)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", status: "canceled", mrrCents: 10000 }),
    ]);
    const mk = (id: string) =>
      ev({
        id: `evt_${id}`,
        type: "invoice.payment_succeeded",
        object: { id, customer: "cus_x", subscription: "sub_x" },
      });
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [mk("in_1"), mk("in_2"), mk("in_3")],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    // The 3 charges share a dedupeKey (same sub + csv row + event type), so
    // they collapse to ONE finding — matching what persistFindings stores.
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    // impact = round(10000 * 0.30) = 3000, leakage = 3000 (not 9000).
    expect(f?.dollarImpactCents).toBe(3000);
    expect(f?.stripeObjectId).toBe("sub_x");
    // type now agrees with the rolled-up id.
    expect(f?.stripeObjectType).toBe("subscription");
    expect(computeTotalLeakageCents(out.findings)).toBe(3000);
    // All raw invoice ids preserved for traceability.
    expect(
      ((f?.stripeValue as { invoiceIds?: string[] }).invoiceIds ?? []).sort(),
    ).toEqual(["in_1", "in_2", "in_3"]);
  });
});

// Bug #1 (review follow-up): the staleness cross-check must engage even when
// the CSV is keyed by a founder-internal id and the join lands via the
// email fallback — otherwise the suppression silently never runs for those
// (common) audits. CurrentState is indexed by id AND lowercased email.
describe("D1 detector — stale-event suppression via email fallback", () => {
  it("SUPPRESS: payment_failed recovered, matched to current state by email (Stripe id differs)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "internal_42", email: "u@x.io", status: "active" }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_pf",
          type: "invoice.payment_failed",
          // event customer id matches neither the CSV id nor the sub id —
          // only the email ties them together.
          object: { id: "in_pf", customer: "cus_event", customer_email: "u@x.io" },
          createdEpoch: Math.floor(SCAN_AT.getTime() / 1000) - 70 * DAYS_S,
        }),
      ],
      indexedCsv: idx,
      activeSubscriptions: [
        {
          id: "sub_recovered",
          status: "active",
          customer: { id: "cus_other", email: "u@x.io" },
          created: 1735689600,
        },
      ],
      scanAt: SCAN_AT,
    });
    // current state (active, not dunning) found via email → recovered → suppress.
    expect(out.findings).toHaveLength(0);
  });
});

// Bug #10: two subscription.updated events on one sub that disagree in OPPOSITE
// directions used to share a dedupeKey (keyed on event type only) and collapse
// to one finding. Encoding the drift direction keeps them distinct.
describe("D1 detector — cross-direction dedupe", () => {
  it("opposite-direction subscription.updated events on one sub get distinct keys", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", status: "active", isTrial: true }),
    ]);
    const out = detectD1({
      workspaceId: WS,
      auditRunId: RUN,
      events: [
        ev({
          id: "evt_a",
          type: "customer.subscription.updated",
          object: { id: "sub_1", customer: "cus_x", status: "active" },
        }),
        ev({
          id: "evt_b",
          type: "customer.subscription.updated",
          object: { id: "sub_1", customer: "cus_x", status: "canceled" },
        }),
      ],
      indexedCsv: idx,
      scanAt: SCAN_AT,
    });
    // Both drifts surface (trial-convert + retains-access), distinct keys.
    expect(out.findings).toHaveLength(2);
    expect(new Set(out.findings.map((f) => f.dedupeKey)).size).toBe(2);
  });
});
