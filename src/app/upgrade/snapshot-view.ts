// src/app/upgrade/snapshot-view.ts
//
// Pure view-model for the /upgrade bridge's left "snapshot you have" panel.
// Maps the real loaded audit run (or its absence) onto display strings so the
// page never fabricates a figure: a run with leakage shows its true total +
// biggest findings, a clean run shows $0, and anything we couldn't load (dev
// bypass, a run that isn't completed yet) falls back to a clearly-labeled
// example. Kept separate from page.tsx so it's unit-testable without dragging
// in the server-component / Server Action graph.

import { formatDollars } from "@/lib/util/format-dollars";
import type { loadUpgradeSnapshot } from "@/lib/recon/db-adapters";

/** The loader's return shape (incl. null) — single source of truth. */
export type UpgradeSnapshotData = Awaited<ReturnType<typeof loadUpgradeSnapshot>>;

export interface SnapshotRow {
  name: string;
  maskedId: string | null;
  value: string;
}

export interface SnapshotView {
  tag: string;
  stamp: string;
  amount: string;
  /** "loss" paints the total firebrick; "neutral" for a $0 total (firebrick is
   *  reserved for actual money lost, never for $0). */
  amountTone: "loss" | "neutral";
  caption: string;
  rows: SnapshotRow[];
  /** Findings beyond the few listed — drives the "+N more" line. */
  more: number;
  foot: string;
}

// Illustrative fallback: dev-bypass preview, or a run that isn't completed yet
// (the page is normally reached only after completion, so this is an edge).
// Stamped "Example" so a fabricated figure never reads as the founder's data.
export const EXAMPLE_SNAPSHOT: SnapshotView = {
  tag: "A sample snapshot",
  stamp: "Example",
  amount: "$4,368",
  amountTone: "loss",
  caption:
    "A sample first audit. Your own total and findings appear here once your scan completes.",
  rows: [
    { name: "Silent webhook failure", maskedId: "evt_••••YpBb", value: "$2,317" },
    { name: "Ghost-active customer", maskedId: "cus_••••def1g", value: "$847" },
    { name: "Dunning drift", maskedId: "sub_••••u4yRh", value: "$1,204" },
  ],
  more: 0,
  foot: "Example figures. Your real audit replaces them.",
};

/**
 * Map the real loaded run onto the left-panel view model. Three states:
 * real leakage, a clean completed run, and the example fallback.
 */
export function buildSnapshotView(snapshot: UpgradeSnapshotData): SnapshotView {
  if (!snapshot || snapshot.status !== "completed") return EXAMPLE_SNAPSHOT;

  // A $0 total is NOT a loss — key the clean state on the dollar figure shown,
  // not on findingsCount. This catches both a truly clean run AND a completed
  // run whose only findings carry no dollar impact (an expiring card with no
  // listed price, a webhook delivery blip). Either way: neutral "$0", no
  // firebrick, no loss-framed breakdown. Still a monitor pitch — clean the
  // morning you ran it is not clean forever.
  if (snapshot.totalLeakageCents <= 0) {
    return {
      tag: "The snapshot you have",
      stamp: "Done",
      amount: formatDollars(0),
      amountTone: "neutral",
      caption:
        "Nothing leaking the morning you ran it. The next webhook drop or expiring card won’t announce itself.",
      rows: [],
      more: 0,
      foot: "Delivered to your inbox as a signed PDF.",
    };
  }

  const rows = snapshot.top.map((f) => ({
    name: f.name,
    maskedId: f.maskedId,
    value: formatDollars(f.dollarImpactCents),
  }));
  return {
    tag: "The snapshot you have",
    stamp: "Done",
    amount: formatDollars(snapshot.totalLeakageCents),
    amountTone: "loss",
    caption:
      "One point in time, true the morning you ran it. Drift doesn’t stop there.",
    rows,
    more: Math.max(0, snapshot.findingsCount - rows.length),
    foot: "Delivered to your inbox as a signed PDF.",
  };
}
