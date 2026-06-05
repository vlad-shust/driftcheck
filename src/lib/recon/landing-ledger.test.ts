import { describe, expect, it } from "vitest";
import {
  buildAuditLedger,
  maskStripeId,
  formatAge,
  type LedgerAudit,
  type LedgerRow,
  type RawFinding,
} from "@/lib/recon/landing-ledger";

const NOW = Date.parse("2026-06-05T12:00:00.000Z");

// noUncheckedIndexedAccess is on — a tiny typed accessor keeps the assertions
// clean without `!` sprinkled everywhere.
function at<T>(arr: ReadonlyArray<T>, i: number): T {
  const v = arr[i];
  if (v === undefined) throw new Error(`no element at index ${i}`);
  return v;
}

function f(over: Partial<RawFinding> = {}): RawFinding {
  return {
    auditRunId: "audit-A",
    workspaceId: "ws-1",
    category: "D5",
    stripeObjectId: "cus_UT2UkGqXMohPV2",
    dollarImpactCents: 2900,
    createdAt: new Date(NOW - 3 * 24 * 60 * 60 * 1000), // 3d ago
    ...over,
  };
}

describe("maskStripeId", () => {
  it("keeps the type prefix and masks the middle", () => {
    expect(maskStripeId("cus_UT2UkGqXMohPV2")).toBe("cus_UT2U••••hPV2");
  });
  it("leaves short bodies and prefix-less ids reasonable", () => {
    expect(maskStripeId("cus_abc")).toBe("cus_abc");
    expect(maskStripeId("nodelimiterbutlong")).toBe("node••••long");
  });
});

describe("formatAge", () => {
  it("buckets minutes / hours / days", () => {
    expect(formatAge(new Date(NOW - 30_000), NOW)).toBe("just now");
    expect(formatAge(new Date(NOW - 5 * 60_000), NOW)).toBe("5m ago");
    expect(formatAge(new Date(NOW - 3 * 60 * 60_000), NOW)).toBe("3h ago");
    expect(formatAge(new Date(NOW - 3 * 24 * 60 * 60_000), NOW)).toBe("3d ago");
  });
});

describe("buildAuditLedger", () => {
  it("groups by audit and totals only the rows of that audit (coherent total)", () => {
    const rows: RawFinding[] = [
      f({ auditRunId: "A", stripeObjectId: "cus_aaaa1111", dollarImpactCents: 2900 }),
      f({ auditRunId: "A", category: "D10", stripeObjectId: "sub_bbbb2222", dollarImpactCents: 1885 }),
      f({ auditRunId: "A", stripeObjectId: "cus_cccc3333", dollarImpactCents: 900 }),
      f({ auditRunId: "B", category: "D4", stripeObjectId: "cus_dddd4444", dollarImpactCents: 5000 }),
      f({ auditRunId: "B", category: "D5", stripeObjectId: "cus_eeee5555", dollarImpactCents: 5000 }),
      f({ auditRunId: "B", category: "D6", stripeObjectId: "cus_ffff6666", dollarImpactCents: 5000 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 3 });
    expect(out).toHaveLength(2);
    // B has 3 distinct categories → ranks first over A's 2.
    expect(at(out, 0).count).toBe(3);
    expect(at(out, 0).totalAtRisk).toBe("$150.00");
    const a = out.find((x: LedgerAudit) => x.totalAtRisk === "$56.85");
    expect(a).toBeDefined(); // 29.00 + 18.85 + 9.00
  });

  it("dedupes findings within an audit by (category, stripeObjectId)", () => {
    const rows: RawFinding[] = [
      f({ auditRunId: "A", stripeObjectId: "cus_dup", dollarImpactCents: 2900 }),
      f({ auditRunId: "A", stripeObjectId: "cus_dup", dollarImpactCents: 2900 }), // dup
      f({ auditRunId: "A", stripeObjectId: "cus_other", dollarImpactCents: 1000 }),
      f({ auditRunId: "A", stripeObjectId: "cus_third", dollarImpactCents: 1000 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 1 });
    expect(out).toHaveLength(1);
    expect(at(out, 0).count).toBe(3); // dup collapsed
    expect(at(out, 0).totalAtRisk).toBe("$49.00");
  });

  it("collapses re-runs of the same audit into one rotation entry", () => {
    const mk = (auditRunId: string, ageDays: number): RawFinding[] => [
      f({ auditRunId, stripeObjectId: "cus_r1", dollarImpactCents: 2900, createdAt: new Date(NOW - ageDays * 86_400_000) }),
      f({ auditRunId, stripeObjectId: "cus_r2", dollarImpactCents: 2900, createdAt: new Date(NOW - ageDays * 86_400_000) }),
      f({ auditRunId, stripeObjectId: "cus_r3", dollarImpactCents: 2900, createdAt: new Date(NOW - ageDays * 86_400_000) }),
    ];
    // Same workspace, identical total/count/categories across three re-runs.
    const rows = [...mk("run3", 1), ...mk("run2", 2), ...mk("run1", 3)];
    const out = buildAuditLedger(rows, NOW, { minFindings: 1 });
    expect(out).toHaveLength(1);
    expect(at(out, 0).age).toBe("yesterday"); // newest re-run kept (1 day → "yesterday")
  });

  it("collapses content-identical audits across DIFFERENT workspaces (same demo, different test keys)", () => {
    const demo = (auditRunId: string, workspaceId: string): RawFinding[] => [
      f({ auditRunId, workspaceId, stripeObjectId: "cus_d1", dollarImpactCents: 2900 }),
      f({ auditRunId, workspaceId, stripeObjectId: "cus_d2", dollarImpactCents: 2900 }),
      f({ auditRunId, workspaceId, stripeObjectId: "cus_d3", dollarImpactCents: 2900 }),
    ];
    const rows = [
      ...demo("run-a", "ws-1"),
      ...demo("run-b", "ws-2"),
      ...demo("run-c", "ws-3"),
      // a genuinely different audit survives alongside the collapsed demo
      f({ auditRunId: "real", workspaceId: "ws-9", category: "D10", stripeObjectId: "sub_real", dollarImpactCents: 5000 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 1 });
    expect(out).toHaveLength(2); // 3 identical demos → 1, plus the distinct one
  });

  it("diversity-orders rows so leak types alternate, and masks ids", () => {
    const rows: RawFinding[] = [
      f({ auditRunId: "A", category: "D5", stripeObjectId: "cus_UT2UkGqXMo0001", dollarImpactCents: 2900 }),
      f({ auditRunId: "A", category: "D5", stripeObjectId: "cus_UT2UkGqXMo0002", dollarImpactCents: 2900 }),
      f({ auditRunId: "A", category: "D5", stripeObjectId: "cus_UT2UkGqXMo0003", dollarImpactCents: 2900 }),
      f({ auditRunId: "A", category: "D10", stripeObjectId: "sub_1TYOabcdef01", dollarImpactCents: 1885 }),
      f({ auditRunId: "A", category: "D10", stripeObjectId: "sub_1TYOabcdef02", dollarImpactCents: 1885 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 1 });
    const types = at(out, 0).findings.map((r: LedgerRow) => r.type);
    // First two rows are different leak types, not two ghosts back-to-back.
    expect(at(types, 0)).not.toBe(at(types, 1));
    expect(at(at(out, 0).findings, 0).meta).toMatch(/••••/);
  });

  it("falls back when no audit meets minFindings (never empty on thin data)", () => {
    const rows: RawFinding[] = [
      f({ auditRunId: "solo", category: "D10", stripeObjectId: "sub_x", dollarImpactCents: 1885 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 3 });
    expect(out).toHaveLength(1);
    expect(at(out, 0).count).toBe(1);
  });

  it("ignores zero-impact rows", () => {
    const rows: RawFinding[] = [
      f({ auditRunId: "A", category: "D1", stripeObjectId: "cus_paid", dollarImpactCents: 0 }),
      f({ auditRunId: "A", stripeObjectId: "cus_real", dollarImpactCents: 2900 }),
    ];
    const out = buildAuditLedger(rows, NOW, { minFindings: 1 });
    expect(at(out, 0).count).toBe(1);
  });
});
