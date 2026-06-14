// src/lib/recon/detectors/d7-period-end-drift.test.ts
import { describe, expect, it } from "vitest";
import { detectD7 } from "./d7-period-end-drift";
import { buildIndexedCsv } from "../csv-index";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "../types";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

// Anchor all tests at a fixed instant so deltas are deterministic.
const ANCHOR_MS = Date.parse("2026-05-01T00:00:00.000Z");
const ANCHOR_S = Math.floor(ANCHOR_MS / 1000);
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cus_app_1",
    email: "user@example.com",
    planCode: "pro",
    status: "active",
    currentPeriodEnd: new Date(ANCHOR_MS),
    mrrCents: 2900,
    ...overrides,
  };
}

function sub(opts: {
  id: string;
  status: StripeSubscription["status"];
  customerId: string;
  email?: string | null;
  current_period_end?: number;
  trial_end?: number | null;
  itemsCurrentPeriodEnd?: number;
}): StripeSubscription {
  return {
    id: opts.id,
    status: opts.status,
    customer: { id: opts.customerId, email: opts.email ?? null },
    created: 1735689600,
    ...(opts.current_period_end !== undefined
      ? { current_period_end: opts.current_period_end }
      : {}),
    ...(opts.trial_end !== undefined ? { trial_end: opts.trial_end } : {}),
    ...(opts.itemsCurrentPeriodEnd !== undefined
      ? {
          items: {
            data: [{ current_period_end: opts.itemsCurrentPeriodEnd }],
          },
        }
      : {}),
  };
}

describe("D7 detector — trial / period-end drift", () => {
  it("HIGH: non-trialing sub current_period_end drifts >24h from CSV", () => {
    // Stripe says renewal in 7 days; CSV says renewal at anchor → 7d drift.
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_x" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_drift",
          status: "active",
          customerId: "cus_x",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 7 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("high");
    expect(f?.category).toBe("D7");
    expect(f?.stripeObjectId).toBe("sub_drift");
    // 2900 * 0.2 = 580
    expect(f?.dollarImpactCents).toBe(580);
    expect(f?.explanation).toMatch(/disagrees/);
  });

  it("HIGH: trialing sub uses trial_end (not current_period_end) for comparison", () => {
    // Status=trialing; trial_end is 5 days off, current_period_end aligns.
    // Detector must use trial_end → fires.
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_t" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_trial",
          status: "trialing",
          customerId: "cus_t",
          email: "user@example.com",
          current_period_end: ANCHOR_S, // matches CSV
          trial_end: ANCHOR_S + 5 * 24 * 3600, // 5d off
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("high");
    expect((f?.stripeValue as { refField: string }).refField).toBe("trial_end");
  });

  it("SUPPRESS: drift exactly at 24h tolerance → no finding", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_edge" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_edge",
          status: "active",
          customerId: "cus_edge",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 24 * 3600, // exactly 24h
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SUPPRESS: drift just under 24h (e.g. 12h) → no finding (clock skew tolerance)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_skew" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_skew",
          status: "active",
          customerId: "cus_skew",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 12 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: Stripe sub has no current_period_end and no trial_end", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_nocpe" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_nocpe",
          status: "active",
          customerId: "cus_nocpe",
          email: "user@example.com",
          // omit cpe + trial_end → can't compare
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: CSV row missing currentPeriodEnd → no comparison possible", () => {
    const noCpeRow: ParsedRow = {
      externalCustomerId: "cus_csv_nocpe",
      email: "user@example.com",
      planCode: "pro",
      status: "active",
      mrrCents: 2900,
    };
    const idx = buildIndexedCsv([noCpeRow]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_x",
          status: "active",
          customerId: "cus_csv_nocpe",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 30 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("SKIP: trialing sub with null trial_end falls back to current_period_end if available", () => {
    // status=trialing, trial_end=null, current_period_end=7d off → should fire
    // via current_period_end path.
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_fall" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_fall",
          status: "trialing",
          customerId: "cus_fall",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 7 * 24 * 3600,
          trial_end: null,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect((out.findings[0]?.stripeValue as { refField: string }).refField).toBe(
      "current_period_end",
    );
  });

  it("HIGH: Basil shape — reads sub.items.data[0].current_period_end when top-level absent", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_basil" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_basil",
          status: "active",
          customerId: "cus_basil",
          email: "user@example.com",
          // top-level current_period_end intentionally absent (Basil 2025-03-31+)
          itemsCurrentPeriodEnd: ANCHOR_S + 7 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
    expect(out.findings[0]?.stripeObjectId).toBe("sub_basil");
  });

  it("HIGH: items[0].current_period_end takes precedence over top-level when both present", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_pref" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_pref",
          status: "active",
          customerId: "cus_pref",
          email: "user@example.com",
          // top-level says aligned (no drift); items says 7d drift.
          // Detector must use items → finding fires.
          current_period_end: ANCHOR_S,
          itemsCurrentPeriodEnd: ANCHOR_S + 7 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("HIGH: stripe ref BEFORE csv current_period_end (negative drift) still fires", () => {
    // Stripe says renewal was 7d ago; CSV says renewal at anchor. abs() makes
    // direction symmetric. Regression guard: if someone removes Math.abs the
    // detector would silently miss early-renewal cases.
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_neg" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_neg",
          status: "active",
          customerId: "cus_neg",
          email: "user@example.com",
          current_period_end: ANCHOR_S - 7 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("FIRES: drift just over 24h (24h + 1s) emits a finding (boundary)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_jo" })]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_jo",
          status: "active",
          customerId: "cus_jo",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 24 * 3600 + 1,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
  });

  it("HIGH: missing mrrCents → impact = 0, finding still emitted", () => {
    const noMrr: ParsedRow = {
      externalCustomerId: "cus_no_mrr",
      email: "user@example.com",
      planCode: "pro",
      status: "active",
      currentPeriodEnd: new Date(ANCHOR_MS),
    };
    const idx = buildIndexedCsv([noMrr]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_nomrr",
          status: "active",
          customerId: "cus_no_mrr",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 7 * 24 * 3600,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
    expect(out.findings[0]?.severity).toBe("high");
  });

  // Bug #12: a delta just over 24h must not render "by 24 hours (>24h
  // tolerance)" — Math.round(24.01) was 24. Math.ceil keeps it consistent.
  it('explanation reads "25 hours" (not 24) for a delta just past the tolerance', () => {
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_1",
          status: "active",
          customerId: "cus_app_1",
          email: "user@example.com",
          current_period_end: ANCHOR_S + 24 * 3600 + 60, // 24h 1m past CSV
        }),
      ],
      indexedCsv: buildIndexedCsv([row()]),
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.explanation).toMatch(/by 25 hours \(>24h tolerance\)/);
    expect(out.findings[0]?.explanation).not.toMatch(/by 24 hours/);
  });
});
