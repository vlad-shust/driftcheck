// src/lib/recon/csv-validation.test.ts
//
// Cross-detector tests for CSV failure modes the per-detector tests don't
// cover head-on:
//   1. Multi-row CSV — same external_id (length 2) and same email
//      (length 2 by email-fallback). Each detector must emit one finding
//      per matching row, NEVER deduplicate at the multi-row layer.
//   2. Optional columns absent (is_payment_failed undefined for D6,
//      currentPeriodEnd undefined for D7) — detectors must skip the row
//      gracefully, not throw, not emit false findings.
//   3. Empty CSV (no rows at all) — buildIndexedCsv([]) is the canonical
//      shape D2 (which doesn't need CSV at all) sees in production when
//      the user submits without an upload. Every detector below must
//      return zero findings without crashing.
//
// These guard the §7.4 contract that user-uploaded CSVs of any shape get
// processed safely, even when columns are missing or rows are duplicated.

import { describe, expect, it } from "vitest";
import { detectD3 } from "./detectors/d3-subscription-state";
import { detectD5 } from "./detectors/d5-customer-existence";
import { detectD6 } from "./detectors/d6-failed-payment";
import { detectD7 } from "./detectors/d7-period-end-drift";
import { buildIndexedCsv } from "./csv-index";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "./types";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cust_app_1",
    email: "user@example.com",
    planCode: "pro",
    status: "active",
    ...overrides,
  };
}

function sub(opts: {
  id: string;
  status: StripeSubscription["status"];
  customerId: string;
  email?: string | null;
  trial_end?: number;
  current_period_end?: number;
  items?: StripeSubscription["items"];
}): StripeSubscription {
  return {
    id: opts.id,
    status: opts.status,
    customer: { id: opts.customerId, email: opts.email ?? null },
    created: 1735689600,
    ...(opts.trial_end !== undefined ? { trial_end: opts.trial_end } : {}),
    ...(opts.current_period_end !== undefined
      ? { current_period_end: opts.current_period_end }
      : {}),
    ...(opts.items !== undefined ? { items: opts.items } : {}),
  };
}

// ─────────────────────────────────────────────────────────────────────
// Multi-row CSV scenarios
// ─────────────────────────────────────────────────────────────────────

describe("CSV multi-row → detector iteration (D3, D6, D7)", () => {
  it("D3 multi-row by externalCustomerId — emits one finding per matching row", () => {
    // Single Stripe sub, but the CSV has 2 rows with the same external
    // customer id (e.g. duplicate import or migration overlap). The
    // detector iterates and emits one finding per CSV row.
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", email: "a@b.com", status: "canceled" }),
      row({ externalCustomerId: "cus_x", email: "alias@b.com", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_1",
          status: "active",
          customerId: "cus_x",
          email: "a@b.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    expect(out.findings.every((f) => f.category === "D3")).toBe(true);
    // Each finding has the same stripe sub but distinct csvRowExternalId
    // would normally collide here (same id) — but the dedupe key is
    // (category, sub.id, csvRow.externalCustomerId), so we expect both to
    // share the same dedupe key. This is intentional per H4: re-scans
    // collide deterministically. For the "one finding per row" iteration,
    // however, we still emit two findings up the call chain — the dedupe
    // collapse happens at persist time, not in the detector.
  });

  it("D3 multi-row by email (fallback) — both rows produce findings", () => {
    // Stripe customer id doesn't match either CSV row's external_customer_id;
    // findCustomer falls back to email lookup, finds 2 rows.
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "internal_a", email: "shared@x.com", status: "canceled" }),
      row({ externalCustomerId: "internal_b", email: "shared@x.com", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_1",
          status: "active",
          customerId: "cus_no_match",
          email: "shared@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    // distinct dedupe keys via different externalCustomerId
    const externalIds = out.findings.map((f) => f.csvRowExternalId);
    expect(externalIds).toEqual(
      expect.arrayContaining(["internal_a", "internal_b"]),
    );
  });

  it("D6 multi-row past_due + active CSV — emits one finding per row", () => {
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_y",
        email: "u@y.com",
        status: "active",
        mrrCents: 2900,
        isPaymentFailed: false,
      }),
      row({
        externalCustomerId: "cus_y",
        email: "alt@y.com",
        status: "active",
        mrrCents: 2900,
        isPaymentFailed: false,
      }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_2",
          status: "past_due",
          customerId: "cus_y",
          email: "u@y.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    expect(out.findings.every((f) => f.category === "D6")).toBe(true);
  });

  it("D7 multi-row by externalId — emits one finding per matching row", () => {
    const stripeMs = 1_735_689_600_000; // some current_period_end
    const csvMs = stripeMs + 5 * 24 * 60 * 60 * 1000; // 5 days off
    // Both rows must share externalCustomerId — findCustomer is id-first
    // and returns ALL rows for the matched id (no email fallback once
    // an id match exists). This mirrors the D3 multi-row-by-externalId
    // case above.
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_z",
        email: "primary@z.com",
        currentPeriodEnd: new Date(csvMs),
      }),
      row({
        externalCustomerId: "cus_z",
        email: "alias@z.com",
        currentPeriodEnd: new Date(csvMs),
      }),
    ]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_3",
          status: "active",
          customerId: "cus_z",
          email: "primary@z.com",
          items: {
            data: [{ current_period_end: stripeMs / 1000 }],
          } as StripeSubscription["items"],
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    expect(out.findings.every((f) => f.category === "D7")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Optional columns missing → graceful skip
// ─────────────────────────────────────────────────────────────────────

describe("CSV optional columns missing → graceful detector behavior", () => {
  it("D6: isPaymentFailed=undefined treats as not-failed → finding still fires", () => {
    // CSV uploader doesn't include `is_payment_failed`. Per D6 spec, this
    // row should NOT suppress: the app DB hasn't told us payment failed,
    // so the dunning gap is real.
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_w",
        email: "w@x.com",
        status: "active",
        mrrCents: 4900,
        // isPaymentFailed: intentionally undefined
      }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_w",
          status: "past_due",
          customerId: "cus_w",
          email: "w@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.category).toBe("D6");
  });

  it("D6: isPaymentFailed=true suppresses — app already knows", () => {
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_w",
        email: "w@x.com",
        status: "active",
        mrrCents: 4900,
        isPaymentFailed: true,
      }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_w",
          status: "past_due",
          customerId: "cus_w",
          email: "w@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("D7: currentPeriodEnd=undefined → row is skipped (no false finding)", () => {
    const stripeMs = 1_735_689_600_000;
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_v",
        email: "v@x.com",
        // currentPeriodEnd: intentionally undefined
      }),
    ]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_v",
          status: "active",
          customerId: "cus_v",
          email: "v@x.com",
          items: {
            data: [{ current_period_end: stripeMs / 1000 }],
          } as StripeSubscription["items"],
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("D6: mrrCents=undefined → finding fires with 0 dollar impact, no crash", () => {
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cus_n",
        email: "n@x.com",
        status: "active",
        // mrrCents: undefined
      }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_n",
          status: "past_due",
          customerId: "cus_n",
          email: "n@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    // mrrCents fallback to 0 → leakageCents derived from heuristic on 0 = 0.
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Empty CSV → no detector crashes
// ─────────────────────────────────────────────────────────────────────

describe("Empty CSV (no rows) → all detectors return safely", () => {
  it("buildIndexedCsv([]) produces a usable empty index", () => {
    const idx = buildIndexedCsv([]);
    expect(idx.totalRows).toBe(0);
    expect(idx.byEmail.size).toBe(0);
    expect(idx.byExternalCustomerId.size).toBe(0);
    expect(idx.findCustomer("cus_anything", "anything@x.com")).toEqual([]);
  });

  it("D3 with empty CSV + active subs → zero findings", () => {
    const idx = buildIndexedCsv([]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_e",
          status: "active",
          customerId: "cus_e",
          email: "e@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("D5 with empty CSV + paid customer → ghost finding (correct behavior)", () => {
    // D5's whole point: customer in Stripe paid but missing from CSV.
    // Empty CSV makes EVERY paid Stripe customer a ghost.
    const idx = buildIndexedCsv([]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: new Map([
        [
          "cus_ghost",
          { customerId: "cus_ghost", email: "ghost@x.com", paidCents: 9900 },
        ],
      ]),
      indexedCsv: idx,
      ghostSubStatus: new Map([["cus_ghost", "active"]]),
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.category).toBe("D5");
  });

  it("D6 with empty CSV + past_due sub → zero findings", () => {
    const idx = buildIndexedCsv([]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_p",
          status: "past_due",
          customerId: "cus_p",
          email: "p@x.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("D7 with empty CSV + sub with period_end → zero findings", () => {
    const idx = buildIndexedCsv([]);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_q",
          status: "active",
          customerId: "cus_q",
          email: "q@x.com",
          items: {
            data: [{ current_period_end: 1_735_689_600 }],
          } as StripeSubscription["items"],
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────
// findCustomer fallback chain
// ─────────────────────────────────────────────────────────────────────

describe("IndexedCsv.findCustomer — id-first, email-fallback contract", () => {
  it("ID match wins over email match (same email, different ids)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_target", email: "shared@x.com" }),
      row({ externalCustomerId: "cus_other", email: "shared@x.com" }),
    ]);
    const found = idx.findCustomer("cus_target", "shared@x.com");
    expect(found).toHaveLength(1);
    expect(found[0]?.externalCustomerId).toBe("cus_target");
  });

  it("Falls back to email when ID misses", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_a", email: "u@x.com" }),
      row({ externalCustomerId: "cus_b", email: "u@x.com" }),
    ]);
    const found = idx.findCustomer("cus_unknown", "u@x.com");
    expect(found).toHaveLength(2);
  });

  it("Returns empty array when neither ID nor email match", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_a", email: "u@x.com" }),
    ]);
    expect(idx.findCustomer("cus_xx", "nobody@x.com")).toEqual([]);
  });

  it("Email lookup is case-insensitive (via parser-lowercased contract)", () => {
    // Parser invariant: email is always lowercased on parse. Test that
    // findCustomer respects that — caller may pass any case.
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_a", email: "vlad@example.com" }),
    ]);
    expect(idx.findCustomer("cus_unknown", "Vlad@Example.com")).toHaveLength(1);
  });

  it("Null/undefined email + missing id → empty (no crash)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_a", email: "u@x.com" }),
    ]);
    expect(idx.findCustomer("cus_x", null)).toEqual([]);
    expect(idx.findCustomer("cus_x", undefined)).toEqual([]);
  });
});
