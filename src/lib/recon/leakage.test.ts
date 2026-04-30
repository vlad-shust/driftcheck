// src/lib/recon/leakage.test.ts
import { describe, expect, it } from "vitest";
import { computeTotalLeakageCents } from "./leakage";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { Finding } from "./types";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");

function finding(opts: {
  category: Finding["category"];
  severity: Finding["severity"];
  stripeObjectId: string | null;
  dollarImpactCents: number;
}): Finding {
  return {
    workspaceId: WS,
    auditRunId: RUN,
    category: opts.category,
    severity: opts.severity,
    stripeObjectType: opts.stripeObjectId === null ? null : "subscription",
    stripeObjectId: opts.stripeObjectId,
    csvRowExternalId: null,
    stripeValue: null,
    csvValue: null,
    dollarImpactCents: opts.dollarImpactCents,
    explanation: "",
    dedupeKey: `${opts.category}-${opts.stripeObjectId}-${opts.dollarImpactCents}`,
  };
}

describe("computeTotalLeakageCents (C3 cross-detector max)", () => {
  it("D6 + D7 on same sub → max impact, not sum", () => {
    const findings = [
      finding({ category: "D6", severity: "high", stripeObjectId: "sub_x", dollarImpactCents: 1885 }),
      finding({ category: "D7", severity: "high", stripeObjectId: "sub_x", dollarImpactCents: 580 }),
    ];
    expect(computeTotalLeakageCents(findings)).toBe(1885);
  });

  it("two distinct subs each with one finding → sum across objects", () => {
    const findings = [
      finding({ category: "D6", severity: "high", stripeObjectId: "sub_a", dollarImpactCents: 1000 }),
      finding({ category: "D7", severity: "high", stripeObjectId: "sub_b", dollarImpactCents: 200 }),
    ];
    expect(computeTotalLeakageCents(findings)).toBe(1200);
  });

  it("findings without stripeObjectId (e.g. D2 endpoint) keep simple Σ semantics", () => {
    const findings = [
      finding({ category: "D2", severity: "high", stripeObjectId: null, dollarImpactCents: 0 }),
      finding({ category: "D2", severity: "medium", stripeObjectId: null, dollarImpactCents: 0 }),
      finding({ category: "D6", severity: "high", stripeObjectId: "sub_x", dollarImpactCents: 500 }),
    ];
    expect(computeTotalLeakageCents(findings)).toBe(500);
  });

  it("excludes low/medium severities from leakage rollup", () => {
    const findings = [
      finding({ category: "D5", severity: "critical", stripeObjectId: "sub_a", dollarImpactCents: 9999 }),
      finding({ category: "D6", severity: "medium", stripeObjectId: "sub_b", dollarImpactCents: 500 }),
      finding({ category: "D7", severity: "low", stripeObjectId: "sub_c", dollarImpactCents: 100 }),
    ];
    expect(computeTotalLeakageCents(findings)).toBe(9999);
  });

  it("returns 0 when no critical/high findings exist", () => {
    expect(computeTotalLeakageCents([])).toBe(0);
    expect(
      computeTotalLeakageCents([
        finding({ category: "D2", severity: "medium", stripeObjectId: null, dollarImpactCents: 0 }),
      ]),
    ).toBe(0);
  });

  it("D6 + D7 on same sub where D7 has higher impact → picks D7", () => {
    const findings = [
      finding({ category: "D6", severity: "high", stripeObjectId: "sub_x", dollarImpactCents: 200 }),
      finding({ category: "D7", severity: "high", stripeObjectId: "sub_x", dollarImpactCents: 800 }),
    ];
    expect(computeTotalLeakageCents(findings)).toBe(800);
  });
});
