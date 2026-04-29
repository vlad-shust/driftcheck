// src/lib/recon/detectors/d3-subscription-state.test.ts
import { describe, expect, it } from "vitest";
import { detectD3 } from "./d3-subscription-state";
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

describe("D3 detector — subscription state mismatch", () => {
  it("CRITICAL: Stripe-active + CSV-canceled (leaked service)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_x", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_1",
          status: "active",
          customerId: "cus_x",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0];
    expect(f?.category).toBe("D3");
    expect(f?.severity).toBe("critical");
    expect(f?.stripeObjectId).toBe("sub_1");
    expect(f?.csvRowExternalId).toBe("cus_x");
    expect(f?.explanation).toMatch(/refund liability/);
  });

  it("HIGH: Stripe-canceled + CSV-active (phantom paying user)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_y", status: "active" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_2",
          status: "canceled",
          customerId: "cus_y",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.severity).toBe("high");
    expect(out.findings[0]?.explanation).toMatch(/revenue leak/);
  });

  it("no finding when status agrees (active ↔ active)", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_z", status: "active" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_3", status: "active", customerId: "cus_z" }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("no finding for trialing/past_due/paused — V1 only handles active↔canceled", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_a", status: "active" }),
      row({ externalCustomerId: "cus_b", status: "canceled" }),
      row({ externalCustomerId: "cus_c", status: "active" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_a", status: "trialing", customerId: "cus_a" }),
        sub({ id: "sub_b", status: "past_due", customerId: "cus_b" }),
        sub({ id: "sub_c", status: "paused", customerId: "cus_c" }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("falls back to email lookup when external_customer_id doesn't match", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "user_internal_42", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_e",
          status: "active",
          customerId: "cus_stripe_99",
          email: "user@example.com",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.csvRowExternalId).toBe("user_internal_42");
  });

  it("no finding when CSV row missing entirely (D5 territory)", () => {
    const idx = buildIndexedCsv([row({ externalCustomerId: "other_user" })]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_orphan",
          status: "active",
          customerId: "cus_unknown",
          email: "ghost@x.io",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(0);
  });

  it("matches case-insensitively on the email fallback", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "user_X", email: "user@example.com", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({
          id: "sub_c",
          status: "active",
          customerId: "cus_no_match",
          email: "USER@EXAMPLE.COM",
        }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(1);
  });

  it("dedupe key is stable across re-runs of the same state pair", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_d", status: "canceled" }),
    ]);
    const args = {
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_d", status: "active" as const, customerId: "cus_d" }),
      ],
      indexedCsv: idx,
    };
    const a = detectD3(args);
    const b = detectD3(args);
    expect(a.findings[0]?.dedupeKey).toBe(b.findings[0]?.dedupeKey);
  });

  it("dedupe key changes when the status pair flips direction", () => {
    const idxLeak = buildIndexedCsv([
      row({ externalCustomerId: "cus_e", status: "canceled" }),
    ]);
    const idxPhantom = buildIndexedCsv([
      row({ externalCustomerId: "cus_e", status: "active" }),
    ]);
    const a = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_e", status: "active", customerId: "cus_e" })],
      indexedCsv: idxLeak,
    });
    const b = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [sub({ id: "sub_e", status: "canceled", customerId: "cus_e" })],
      indexedCsv: idxPhantom,
    });
    expect(a.findings[0]?.dedupeKey).not.toBe(b.findings[0]?.dedupeKey);
  });

  it("multiple subscriptions for the same customer each emit their own finding", () => {
    const idx = buildIndexedCsv([
      row({ externalCustomerId: "cus_multi", status: "canceled" }),
    ]);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: [
        sub({ id: "sub_m1", status: "active", customerId: "cus_multi" }),
        sub({ id: "sub_m2", status: "active", customerId: "cus_multi" }),
      ],
      indexedCsv: idx,
    });
    expect(out.findings).toHaveLength(2);
    expect(out.findings[0]?.dedupeKey).not.toBe(out.findings[1]?.dedupeKey);
  });
});
