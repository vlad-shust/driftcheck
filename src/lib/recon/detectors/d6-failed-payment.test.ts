// src/lib/recon/detectors/d6-failed-payment.test.ts
import { describe, expect, it } from "vitest";
import { detectD6 } from "./d6-failed-payment";
import { buildIndexedCsv } from "../csv-index";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "../types";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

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

function sub(opts: {
  id: string;
  status: StripeSubscription["status"];
  customerId: string;
  email?: string | null;
}): StripeSubscription {
  return {
    id: opts.id,
    status: opts.status,
    customer: { id: opts.customerId, email: opts.email ?? null },
    created: 1735689600,
  };
}

describe("D6 detector — failed-payment / dunning drift", () => {
  it("HIGH: past_due + CSV active + no flag → impact = round(mrr × 0.65)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", mrrCents: 2900 }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_1",
          status: "past_due",
          customerId: "cus_x",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D6");
    expect(f?.severity).toBe("high");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.csvRowExternalId).toBe("cus_x");
    // 2900 * 0.65 = 1885
    expect(f?.dollarImpactCents).toBe(1885);
    expect(f?.explanation).toMatch(/Dunning drift/);
  });

  it("HIGH: unpaid + CSV active + no flag → emits finding", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_y" })]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_2",
          status: "unpaid",
          customerId: "cus_y",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("SUPPRESS: past_due + CSV active + isPaymentFailed=true → no finding", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_z", isPaymentFailed: true }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_3",
          status: "past_due",
          customerId: "cus_z",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: past_due + CSV canceled (D3's territory, not ours)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_q", status: "canceled" }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_4",
          status: "past_due",
          customerId: "cus_q",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: active Stripe sub (status filter)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_w" })]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_5",
          status: "active",
          customerId: "cus_w",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("NOT FIRED: past_due but no CSV row for the customer", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_present" })]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_6",
          status: "past_due",
          customerId: "cus_missing",
          email: "stranger@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("HIGH: past_due + active + no flag, mrrCents missing → impact = 0", () => {
    // Build the row directly to omit mrrCents (Partial<ParsedRow> can't take
    // mrrCents: undefined under exactOptionalPropertyTypes).
    const noMrrRow: ParsedRow = {
      externalCustomerId: "cus_no_mrr",
      email: "user@example.com",
      planCode: "pro",
      status: "active",
    };
    const idx = buildIndexedCsv([noMrrRow]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_7",
          status: "past_due",
          customerId: "cus_no_mrr",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(0);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("SKIP: stripe customer email is null AND id not in CSV → no finding", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "cus_known" })]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_x",
          status: "past_due",
          customerId: "cus_unknown",
          email: null,
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("C4: emits one finding per CSV row when email maps to multiple rows", () => {
    const idx = buildIndexedCsv([
      row({
        externalCustomerId: "cust_a",
        email: "shared@x.io",
        status: "active",
        mrrCents: 1000,
      }),
      row({
        externalCustomerId: "cust_b",
        email: "shared@x.io",
        status: "active",
        mrrCents: 2000,
      }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_x",
          status: "past_due",
          customerId: "cus_unknown",
          email: "shared@x.io",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    const externalIds = out.findings.map((f) => f.csvRowExternalId).sort();
    expect(externalIds).toEqual(["cust_a", "cust_b"]);
    const impacts = new Map(
      out.findings.map((f) => [f.csvRowExternalId, f.dollarImpactCents]),
    );
    expect(impacts.get("cust_a")).toBe(Math.round(1000 * 0.65));
    expect(impacts.get("cust_b")).toBe(Math.round(2000 * 0.65));
  });

  // Bug #6: two distinct CSV rows for one external_customer_id (a duplicate
  // export) used to share a dedupeKey, so the 2nd finding was dropped on
  // persist. Including plan_code keeps distinct rows distinct.
  it("distinct CSV rows for one external id get distinct dedupe keys (different plans)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", planCode: "pro", mrrCents: 1000 }),
      row({ externalCustomerId: "cus_x", planCode: "scale", mrrCents: 2000 }),
    ]);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_1", status: "past_due", customerId: "cus_x", email: null }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    const keys = out.findings.map((f) => f.dedupeKey);
    expect(new Set(keys).size).toBe(2); // no collision → both survive persist
  });
});
