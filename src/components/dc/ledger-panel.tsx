"use client";

import { useEffect, useRef, useState } from "react";

// One real audit's worth of findings + its TRUE total. The panel shows a single
// audit at a time and rotates through the (content-distinct) real audits, so the
// rows and the "At risk" figure always belong to one account and cohere. See
// `src/lib/recon/landing-ledger.ts` for the grouping/dedupe/diversity logic.
interface LedgerRow {
  amount: string;
  type: string;
  meta: string;
}
interface LedgerAudit {
  count: number;
  totalAtRisk: string;
  age: string;
  findings: ReadonlyArray<LedgerRow>;
}

// Unhurried cadence — swap to the next real audit every 12s. Long enough to
// read an audit; this is quiet evidence, not a stock ticker.
const ROTATE_MS = 12_000;
const POLL_MS = 60_000;
const SKELETON_ROWS = 6;

export function LedgerPanel(): React.ReactNode {
  const [audits, setAudits] = useState<ReadonlyArray<LedgerAudit>>([]);
  const [idx, setIdx] = useState(0);
  // Bumped on a manual arrow click to restart the auto-rotation timer, so the
  // audit a reader navigates to gets a fresh 12s before it advances on its own.
  const [navTick, setNavTick] = useState(0);
  // Pause rotation while hovered so a reader can finish an audit before it swaps.
  const pausedRef = useRef(false);

  // Initial fetch + poll. Silent failure — this is a decorative widget, and we
  // NEVER fall back to seeded/sample rows: the ledger shows real audit findings
  // or nothing at all. A failed fetch just leaves the skeleton up; the next poll
  // retries.
  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      try {
        const res = await fetch("/api/landing/recent-findings", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as LedgerAudit[];
        if (!cancelled && Array.isArray(data) && data.length > 0) {
          setAudits(data);
          // Keep the current audit in range if the pool shrank on refetch.
          setIdx((i) => (i < data.length ? i : 0));
        }
      } catch {
        // ignore — the next poll will retry
      }
    }
    void load();
    const pollTimer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, []);

  // Rotation between audits. Off under reduced motion and when there's only one
  // real audit to show (thin data) — in both cases the single audit stays put.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || audits.length <= 1) return;
    const id = setInterval(() => {
      if (!pausedRef.current) setIdx((i) => (i + 1) % audits.length);
    }, ROTATE_MS);
    return () => clearInterval(id);
    // navTick restarts the timer after a manual nav so the picked audit holds.
  }, [audits.length, navTick]);

  // Manual prev/next. Wraps around; also resets the rotation clock (navTick).
  const go = (delta: number): void => {
    if (audits.length <= 1) return;
    setIdx((i) => (i + delta + audits.length) % audits.length);
    setNavTick((t) => t + 1);
  };

  const loading = audits.length === 0;
  const current = loading ? null : audits[idx % audits.length];
  const rows = current ? current.findings : [];

  const renderSkeleton = (key: string): React.ReactNode => (
    <div key={key} className="dc-row dc-row--skeleton" aria-hidden>
      <div className="dc-row__line1">
        <span className="dc-row__type dc-skel dc-skel--md" />
        <span className="dc-row__amount dc-skel dc-skel--sm" />
      </div>
      <div className="dc-row__line2">
        <span className="dc-row__ids dc-skel dc-skel--lg" />
      </div>
    </div>
  );

  return (
    <aside
      className="dc-ledger"
      aria-label="Recent findings from a live customer audit"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
    >
      <div className="dc-ledger__header">
        <div className="dc-ledger__head-top">
          <span className="dc-ledger__title">Recent findings</span>
          <span className="dc-ledger__count">
            {loading ? (
              <span className="dc-skel dc-skel--sm" aria-hidden />
            ) : (
              `${current!.count} findings`
            )}
          </span>
        </div>
        {/* Conveys the volume of REAL audits behind the rotation (not just the
            one on screen) — each row set + total still belongs to that single
            audit, but the "N of M" makes the body of real data visible. The
            chevrons let a reader page through manually; auto-rotation continues. */}
        <div className="dc-ledger__sub-row">
          <p className="dc-ledger__sub">
            {loading
              ? "Live customer data · anonymized"
              : `Audit ${(idx % audits.length) + 1} of ${audits.length} · live customer data · ${current!.age}`}
          </p>
          {!loading && audits.length > 1 ? (
            <div className="dc-ledger__nav">
              <button
                type="button"
                className="dc-ledger__nav-btn"
                aria-label="Previous audit"
                onClick={() => go(-1)}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  <path
                    d="M10 3.5 5.5 8 10 12.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                className="dc-ledger__nav-btn"
                aria-label="Next audit"
                onClick={() => go(1)}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  <path
                    d="M6 3.5 10.5 8 6 12.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {/* Scrollable findings list — shows the whole audit; a half-row peeks
          under the fold when there's more, hinting it scrolls. Re-keyed per
          audit so the list re-mounts (scroll resets to top, rows fade in
          staggered) on every swap. Not an aria-live region: a decorative widget
          that auto-rotates shouldn't re-announce itself every 12s. */}
      <div
        key={loading ? "sk" : `audit-${idx % audits.length}`}
        className="dc-ledger__rows"
      >
        {loading
          ? Array.from({ length: SKELETON_ROWS }).map((_, i) =>
              renderSkeleton(`sk-${i}`),
            )
          : rows.map((f, i) => (
              <div
                key={`${idx}-${i}`}
                className="dc-row dc-ledger__row"
                style={{ ["--row-i"]: i } as React.CSSProperties}
              >
                <div className="dc-row__line1">
                  <span className="dc-row__type">{f.type}</span>
                  <span className="dc-row__amount">{f.amount}</span>
                </div>
                <div className="dc-row__line2">
                  <span className="dc-row__ids">{f.meta}</span>
                </div>
              </div>
            ))}
      </div>
      {/* Bottom line — the audit's TRUE total (sum of exactly these rows), not a
          cross-audit aggregate. Firebrick per the DESIGN.md loss rule. */}
      <div className="dc-ledger__total">
        <span className="dc-ledger__total-lbl">At risk · this audit</span>
        <span className="dc-ledger__total-amt">
          {loading ? (
            <span className="dc-skel dc-skel--md" aria-hidden />
          ) : (
            current!.totalAtRisk
          )}
        </span>
      </div>
    </aside>
  );
}
