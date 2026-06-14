// src/lib/recon/detectors/d5-customer-existence.test.ts
import { describe, expect, it } from "vitest";
import {
  aggregatePaidByCustomer,
  classifyGhostStatus,
  detectD5,
  type GhostSubStatus,
} from "./d5-customer-existence";
import { buildIndexedCsv } from "../csv-index";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeInvoice } from "../types";
import type { ParsedRow } from "@/lib/csv/parser";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cust_app_1",
    email: "in-csv@example.com",
    planCode: "pro",
    status: "active",
    ...overrides,
  };
}

function inv(opts: {
  id: string;
  customer: string;
  email: string | null;
  amount: number;
  ageDays?: number;
}): StripeInvoice {
  return {
    id: opts.id,
    status: "paid",
    amount_paid: opts.amount,
    created:
      Math.floor(Date.now() / 1000) - (opts.ageDays ?? 30) * 24 * 60 * 60,
    customer: { id: opts.customer, email: opts.email },
  };
}

describe("D5 detector — customer-existence drift", () => {
  it("emits CRITICAL for ghost with active subscription", () => {
    const idx = buildIndexedCsv([row()]);
    const ghostStatus = new Map<string, GhostSubStatus>([
      ["cus_ghost", "active"],
    ]);
    const aggregates = aggregatePaidByCustomer([
      inv({ id: "in_1", customer: "cus_ghost", email: "ghost@x.io", amount: 4900 }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: ghostStatus,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("critical");
    expect(out.findings[0]?.dollarImpactCents).toBe(4900);
    expect(out.findings[0]?.stripeObjectId).toBe("cus_ghost");
    expect(out.ghostCustomerIds).toEqual(["cus_ghost"]);
  });

  it("emits HIGH for ghost with one-time charges only (no sub)", () => {
    const idx = buildIndexedCsv([row()]);
    const aggregates = aggregatePaidByCustomer([
      inv({ id: "in_1", customer: "cus_g", email: "g@x.io", amount: 1900 }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
  });

  it("does NOT emit a finding when the customer's email is in the CSV", () => {
    const idx = buildIndexedCsv([row({ email: "in-csv@example.com" })]);
    const aggregates = aggregatePaidByCustomer([
      inv({
        id: "in_1",
        customer: "cus_match",
        email: "in-csv@example.com",
        amount: 4900,
      }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    expect(out.findings).toHaveLength(0);
    expect(out.ghostCustomerIds).toHaveLength(0);
  });

  it("matches case-insensitively (Stripe email upper-case → CSV lower-case)", () => {
    const idx = buildIndexedCsv([row({ email: "user@example.com" })]);
    const aggregates = aggregatePaidByCustomer([
      inv({
        id: "in_1",
        customer: "cus_match",
        email: "USER@Example.COM",
        amount: 1000,
      }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    expect(out.findings).toHaveLength(0);
  });

  it("aggregates multiple invoices per ghost customer into one finding", () => {
    const idx = buildIndexedCsv([row({ email: "other@x.io" })]);
    const aggregates = aggregatePaidByCustomer([
      inv({ id: "in_1", customer: "cus_g", email: "g@x.io", amount: 4900 }),
      inv({ id: "in_2", customer: "cus_g", email: "g@x.io", amount: 4900 }),
      inv({ id: "in_3", customer: "cus_g", email: "g@x.io", amount: 4900 }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: new Map([["cus_g", "active"]]),
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.dollarImpactCents).toBe(14700);
  });

  it("aggregator skips silently when Stripe customer has no email (can't join)", () => {
    const aggregates = aggregatePaidByCustomer([
      inv({ id: "in_1", customer: "cus_no_email", email: null, amount: 9900 }),
    ]);
    expect(aggregates.size).toBe(0);
  });

  it("aggregator skips deleted Stripe customers", () => {
    const invoiceWithDeletedCustomer: StripeInvoice = {
      id: "in_x",
      status: "paid",
      amount_paid: 4900,
      created: Math.floor(Date.now() / 1000),
      customer: { id: "cus_dead", email: "dead@x.io", deleted: true },
    };
    const aggregates = aggregatePaidByCustomer([invoiceWithDeletedCustomer]);
    expect(aggregates.size).toBe(0);
  });

  it("H4: dedupe key is STABLE across re-scans when only the paid amount changes", () => {
    // Per CLAUDE.md §4 H4: dedupe identity excludes bucketed numerics so
    // V1.5 ack/dismiss state survives across re-scans on the same ghost.
    const idx = buildIndexedCsv([]);
    const aggA = aggregatePaidByCustomer([
      inv({ id: "i", customer: "cus_g", email: "g@x.io", amount: 100 }),
    ]);
    const aggB = aggregatePaidByCustomer([
      inv({ id: "i", customer: "cus_g", email: "g@x.io", amount: 250 }),
    ]);
    const a = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: aggA,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    const b = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: aggB,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });

  it("H4: dedupe key changes when ghost direction flips (active ↔ one_time_only)", () => {
    // Status direction IS a real direction change worth a fresh ack — it
    // means the customer's situation in Stripe materially changed.
    const idx = buildIndexedCsv([]);
    const agg = aggregatePaidByCustomer([
      inv({ id: "i", customer: "cus_g", email: "g@x.io", amount: 2900 }),
    ]);
    const a = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: agg,
      indexedCsv: idx,
      ghostSubStatus: new Map([["cus_g", "active"]]),
    });
    const b = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: agg,
      indexedCsv: idx,
      ghostSubStatus: new Map(),
    });
    expect(a.findings[0]?.dedupeKey).not.toBe(b.findings[0]?.dedupeKey);
  });
});

describe("classifyGhostStatus", () => {
  it("returns active for active/trialing/past_due", () => {
    expect(classifyGhostStatus(["active"])).toBe("active");
    expect(classifyGhostStatus(["trialing"])).toBe("active");
    expect(classifyGhostStatus(["past_due"])).toBe("active");
  });

  it("returns one_time_only for canceled/incomplete/empty", () => {
    expect(classifyGhostStatus(["canceled"])).toBe("one_time_only");
    expect(classifyGhostStatus(["incomplete"])).toBe("one_time_only");
    expect(classifyGhostStatus([])).toBe("one_time_only");
  });

  // Bug #11: a ghost with an unpaid/paused sub has a real (uncollected)
  // subscription relationship — it must not be labelled "one-time / guest".
  it('classifies unpaid/paused subs as "uncollected", not one_time_only', () => {
    expect(classifyGhostStatus(["unpaid"])).toBe("uncollected");
    expect(classifyGhostStatus(["paused"])).toBe("uncollected");
    // active still wins over uncollected when both present.
    expect(classifyGhostStatus(["unpaid", "active"])).toBe("active");
  });

  it("uncollected ghost: high severity + subscription-aware copy (no guest-checkout claim)", () => {
    const idx = buildIndexedCsv([row()]);
    const ghostStatus = new Map<string, GhostSubStatus>([["cus_unpaid", "uncollected"]]);
    const aggregates = aggregatePaidByCustomer([
      inv({ id: "in_1", customer: "cus_unpaid", email: "ghost@x.io", amount: 4900 }),
    ]);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates,
      indexedCsv: idx,
      ghostSubStatus: ghostStatus,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.severity).toBe("high");
    expect((f?.stripeValue as { subStatus?: string }).subStatus).toBe("uncollected");
    expect(f?.explanation).toMatch(/isn't currently collecting/i);
    // Must not use the one_time_only "guest checkout that never created an
    // account" framing (the copy may still say "not a guest checkout").
    expect(f?.explanation).not.toMatch(/guest checkout that never created/i);
  });
});
