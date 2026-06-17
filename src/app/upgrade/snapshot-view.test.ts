// src/app/upgrade/snapshot-view.test.ts
import { describe, expect, it } from "vitest";
import {
  buildSnapshotView,
  EXAMPLE_SNAPSHOT,
  type UpgradeSnapshotData,
} from "./snapshot-view";

function completed(
  over: Partial<NonNullable<UpgradeSnapshotData>> = {},
): NonNullable<UpgradeSnapshotData> {
  return {
    status: "completed",
    totalLeakageCents: 104400,
    findingsCount: 3,
    top: [
      { name: "Silent webhook failure", maskedId: "evt_••••mK2v", dollarImpactCents: 41200 },
      { name: "Ghost-active customer", maskedId: "cus_••••s5qw", dollarImpactCents: 3900 },
      { name: "Dunning drift", maskedId: null, dollarImpactCents: 2900 },
    ],
    ...over,
  };
}

describe("buildSnapshotView", () => {
  it("renders the real total + findings for a completed run with leakage", () => {
    const v = buildSnapshotView(completed());
    expect(v.tag).toBe("The snapshot you have");
    expect(v.stamp).toBe("Done");
    // Real total, whole-dollar formatted to match the audit page.
    expect(v.amount).toBe("$1,044");
    // Real money lost → firebrick.
    expect(v.amountTone).toBe("loss");
    expect(v.rows).toEqual([
      { name: "Silent webhook failure", maskedId: "evt_••••mK2v", value: "$412" },
      { name: "Ghost-active customer", maskedId: "cus_••••s5qw", value: "$39" },
      { name: "Dunning drift", maskedId: null, value: "$29" },
    ]);
  });

  it("surfaces '+N more' when the run has findings beyond the listed few", () => {
    const v = buildSnapshotView(completed({ findingsCount: 6 }));
    // 6 total findings, 3 listed → 3 more.
    expect(v.more).toBe(3);
  });

  it("does not over-count 'more' when listed rows equal the finding count", () => {
    const v = buildSnapshotView(completed({ findingsCount: 3 }));
    expect(v.more).toBe(0);
  });

  it("never produces a negative 'more' if the count lags the listed rows", () => {
    const v = buildSnapshotView(completed({ findingsCount: 1 }));
    expect(v.more).toBe(0);
  });

  it("shows a neutral $0 clean state with no rows for a completed run with no findings", () => {
    const v = buildSnapshotView(
      completed({ findingsCount: 0, totalLeakageCents: 0, top: [] }),
    );
    expect(v.amount).toBe("$0");
    // $0 is not a loss — never firebrick.
    expect(v.amountTone).toBe("neutral");
    expect(v.rows).toHaveLength(0);
    expect(v.more).toBe(0);
    expect(v.stamp).toBe("Done");
    // Still a real snapshot, not the example.
    expect(v.tag).toBe("The snapshot you have");
  });

  it("treats a completed run with findings but $0 total as neutral, not a firebrick loss", () => {
    // Reachable in prod: e.g. only a high-severity card-expiring-soon (D9) with
    // no listed price → findingsCount > 0 but totalLeakageCents === 0.
    const v = buildSnapshotView(
      completed({
        findingsCount: 2,
        totalLeakageCents: 0,
        top: [
          { name: "Card expiring soon", maskedId: "cus_••••pL9c", dollarImpactCents: 0 },
          { name: "Webhook delivery failure", maskedId: null, dollarImpactCents: 0 },
        ],
      }),
    );
    expect(v.amount).toBe("$0");
    expect(v.amountTone).toBe("neutral");
    // No loss-framed breakdown of $0 rows.
    expect(v.rows).toHaveLength(0);
    expect(v.caption).not.toMatch(/drift doesn’t stop there/i);
  });

  it("falls back to the labeled example when no run loaded (null)", () => {
    const v = buildSnapshotView(null);
    expect(v).toBe(EXAMPLE_SNAPSHOT);
    expect(v.stamp).toBe("Example");
  });

  it("falls back to the example when the run is not completed yet", () => {
    const v = buildSnapshotView(completed({ status: "running" }));
    expect(v).toBe(EXAMPLE_SNAPSHOT);
  });

  it("the example is honestly stamped and self-describing (no fabricated total as fact)", () => {
    expect(EXAMPLE_SNAPSHOT.stamp).toBe("Example");
    expect(EXAMPLE_SNAPSHOT.tag).toMatch(/sample/i);
    expect(EXAMPLE_SNAPSHOT.foot).toMatch(/example/i);
  });
});
