// tests/integration/csv-pipeline.integration.test.ts
//
// Full-chain CSV integration test. Runs a real customers.csv fixture
// through:
//
//   bytes → parseCsv → buildIndexedCsv → detect{D3,D5,D6,D7} → findings
//
// And asserts the full set of findings matches the golden expectations
// in `stripe-data.ts`. Catches regressions that per-detector unit tests
// miss because they bypass the parser+index seam (e.g., header
// case-mapping, optional-column type coercion, multi-row indexing).
//
// Stripe shapes here are hand-built against `src/lib/recon/types.ts`
// — see CLAUDE.md note about replacing with real recordings.

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseCsv } from "@/lib/csv/parser";
import { buildIndexedCsv } from "@/lib/recon/csv-index";
import { detectD3 } from "@/lib/recon/detectors/d3-subscription-state";
import { detectD5 } from "@/lib/recon/detectors/d5-customer-existence";
import { detectD6 } from "@/lib/recon/detectors/d6-failed-payment";
import { detectD7 } from "@/lib/recon/detectors/d7-period-end-drift";
import { computeTotalLeakageCents } from "@/lib/recon/leakage";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import {
  SUBSCRIPTIONS,
  D5_AGGREGATES,
  D5_GHOST_SUB_STATUS,
  EXPECTED,
} from "../fixtures/integration/stripe-data";

const FIXTURE_PATH = join(
  __dirname,
  "..",
  "fixtures",
  "integration",
  "customers.csv",
);

const WS = WorkspaceId("ws_int");
const RUN = AuditRunId("run_int");

describe("Full CSV pipeline integration — fixture customers.csv → all detectors", () => {
  it("parses real CSV bytes from disk", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const result = parseCsv(bytes);

    expect(result.malformedRows).toBe(0);
    expect(result.totalRows).toBe(11);
    expect(result.rows).toHaveLength(11);

    // Spot-check that fixture rows parsed with correct types.
    const clean = result.rows.find((r) => r.externalCustomerId === "cust_001");
    expect(clean?.email).toBe("clean1@example.com");
    expect(clean?.planCode).toBe("pro");
    expect(clean?.status).toBe("active");
    expect(clean?.mrrCents).toBe(2900);
    expect(clean?.currentPeriodEnd).toBeInstanceOf(Date);
    expect(clean?.isPaymentFailed).toBe(false);

    const leaked = result.rows.find((r) => r.externalCustomerId === "cust_010");
    expect(leaked?.status).toBe("canceled");

    const known = result.rows.find((r) => r.externalCustomerId === "cust_040");
    expect(known?.isPaymentFailed).toBe(true);
  });

  it("indexes parsed rows by id and email", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const result = parseCsv(bytes);
    const idx = buildIndexedCsv(result.rows);

    expect(idx.totalRows).toBe(11);
    // ID lookup hits a single row.
    const byId = idx.findCustomer("cust_001", null);
    expect(byId).toHaveLength(1);
    expect(byId[0]?.email).toBe("clean1@example.com");
    // Email fallback when ID misses.
    const byEmail = idx.findCustomer("cus_no_match", "leaked2@example.com");
    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]?.externalCustomerId).toBe("cust_011");
    // Truly unknown both → empty.
    expect(idx.findCustomer("cus_x", "nobody@x.com")).toEqual([]);
  });

  it("D3 produces exactly 3 findings (2 leaked + 1 phantom)", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);
    const out = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });

    expect(out.findings).toHaveLength(EXPECTED.D3);

    const leakedCount = out.findings.filter(
      (f) => f.severity === "critical",
    ).length;
    const phantomCount = out.findings.filter(
      (f) => f.severity === "high",
    ).length;
    expect(leakedCount).toBe(2);
    expect(phantomCount).toBe(1);

    // Each finding ties back to a known fixture sub.
    const stripeIds = out.findings.map((f) => f.stripeObjectId);
    expect(stripeIds).toEqual(
      expect.arrayContaining([
        "sub_leaked_1",
        "sub_leaked_2",
        "sub_phantom_1",
      ]),
    );
  });

  it("D5 produces exactly 2 ghost findings", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);
    const out = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: D5_AGGREGATES,
      indexedCsv: idx,
      ghostSubStatus: D5_GHOST_SUB_STATUS,
    });

    expect(out.findings).toHaveLength(EXPECTED.D5);
    expect(out.ghostCustomerIds).toEqual(
      expect.arrayContaining(["cus_ghost_a", "cus_ghost_b"]),
    );
  });

  it("D6 produces 2 stuck-dunning findings (1 suppressed by isPaymentFailed)", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);
    const out = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });

    expect(out.findings).toHaveLength(EXPECTED.D6);

    // Suppressed sub absent from findings.
    const stripeIds = out.findings.map((f) => f.stripeObjectId);
    expect(stripeIds).toEqual(
      expect.arrayContaining(["sub_dunning_1", "sub_dunning_2"]),
    );
    expect(stripeIds).not.toContain("sub_known_1");
  });

  it("D7 produces 1 period-drift finding (6h-off sub is within tolerance)", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);
    const out = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });

    expect(out.findings).toHaveLength(EXPECTED.D7);
    expect(out.findings[0]?.stripeObjectId).toBe("sub_drift_1");
  });

  it("Full pipeline: total findings count matches golden expectation", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);

    const d3 = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });
    const d5 = detectD5({
      workspaceId: WS,
      auditRunId: RUN,
      aggregates: D5_AGGREGATES,
      indexedCsv: idx,
      ghostSubStatus: D5_GHOST_SUB_STATUS,
    });
    const d6 = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });
    const d7 = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });

    const all = [
      ...d3.findings,
      ...d5.findings,
      ...d6.findings,
      ...d7.findings,
    ];
    expect(all).toHaveLength(EXPECTED.total);

    // Total leakage is positive and de-duped via computeTotalLeakageCents
    // (groups by stripeObjectId so D6+D7 on same sub don't double-count).
    const leakage = computeTotalLeakageCents(all);
    expect(leakage).toBeGreaterThan(0);
  });

  it("Clean rows produce no findings (regression guard for false positives)", async () => {
    const bytes = await readFile(FIXTURE_PATH);
    const idx = buildIndexedCsv(parseCsv(bytes).rows);

    const d3 = detectD3({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });
    const d6 = detectD6({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });
    const d7 = detectD7({
      workspaceId: WS,
      auditRunId: RUN,
      subscriptions: SUBSCRIPTIONS,
      indexedCsv: idx,
    });

    // Clean fixtures (cust_001/002/003 + cust_060) must NOT appear in any
    // finding's stripeObjectId.
    const allIds = [
      ...d3.findings,
      ...d6.findings,
      ...d7.findings,
    ].map((f) => f.stripeObjectId);

    expect(allIds).not.toContain("sub_clean_1");
    expect(allIds).not.toContain("sub_clean_2");
    expect(allIds).not.toContain("sub_clean_3");
    expect(allIds).not.toContain("sub_tight_1");
  });
});
