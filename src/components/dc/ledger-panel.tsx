"use client";

import { useEffect, useRef, useState } from "react";

// The landing route ships findings grouped per real audit; we flatten that back
// into ONE continuous tape (see `buildFeed`) so the panel reads as a slow live
// stream of findings rather than a paginated "audit 1 of 12" carousel.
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

const VISIBLE_COUNT = 6;
// One finding eases in at the top every ~7s — unhurried. Quiet evidence, not a
// stock ticker.
const TICK_MS = 7000;
const POLL_MS = 60_000;
const SKELETON_ROWS = 6;
// Staggered first paint: rows reveal top-down so the tape "fills in" instead of
// snapping to a full list. The rotation holds until this finishes.
const REVEAL_STEP_MS = 460;
// Cap the running tape so one mount doesn't hold every audit we've ever run;
// the stream just cycles through this many distinct findings.
const FEED_CAP = 42;

// Flatten every audit into one tape, then round-robin by leak TYPE so the rows
// alternate kind (ghost / past-due / trial / …) instead of stacking six "ghost
// customer" rows, and so the amounts vary down the column instead of repeating
// one account's $29 subscription line — the two "looks templated" tells.
// Pulling across accounts is what gives the amount spread.
function buildFeed(audits: ReadonlyArray<LedgerAudit>): LedgerRow[] {
  const byType = new Map<string, LedgerRow[]>();
  for (const audit of audits) {
    for (const row of audit.findings) {
      const lane = byType.get(row.type);
      if (lane) lane.push(row);
      else byType.set(row.type, [row]);
    }
  }
  const lanes = [...byType.values()];
  const depth = lanes.reduce((m, l) => Math.max(m, l.length), 0);
  const out: LedgerRow[] = [];
  for (let i = 0; i < depth && out.length < FEED_CAP; i++) {
    for (const lane of lanes) {
      if (out.length >= FEED_CAP) break;
      const row = lane[i];
      if (row) out.push(row);
    }
  }
  return out;
}

export function LedgerPanel(): React.ReactNode {
  const [audits, setAudits] = useState<ReadonlyArray<LedgerAudit>>([]);
  const [start, setStart] = useState(0);
  // Intro reveal: how many rows are shown (0 → VISIBLE_COUNT) and whether the
  // staggered build-up has finished (gates the rotation).
  const [revealCount, setRevealCount] = useState(0);
  const [introDone, setIntroDone] = useState(false);
  const introStartedRef = useRef(false);
  // Pause rotation while hovered so a reader can finish a row before it scrolls.
  const pausedRef = useRef(false);

  // Initial fetch + poll. Silent failure — this is a decorative widget, and we
  // NEVER fall back to seeded/sample rows: the ledger shows real audit findings
  // or nothing at all. A failed fetch just leaves the skeleton up; the next
  // poll retries.
  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      try {
        const res = await fetch("/api/landing/recent-findings", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data: unknown = await res.json();
        // Shallow guard only — the route owns the shape; this is decorative.
        if (!cancelled && Array.isArray(data) && data.length > 0) {
          setAudits(data as LedgerAudit[]);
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

  const feed = buildFeed(audits);

  // Staggered intro — runs exactly once, when the first feed arrives. Reveals
  // rows top-down so the panel fills in. Under reduced motion we skip to full.
  useEffect(() => {
    if (introStartedRef.current) return;
    if (feed.length === 0) return;
    introStartedRef.current = true;
    const target = Math.min(VISIBLE_COUNT, feed.length);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let timer: ReturnType<typeof setTimeout>;
    let n = 0;
    const step = (): void => {
      n += 1;
      setRevealCount(reduce ? target : n);
      if (reduce || n >= target) {
        setIntroDone(true);
        return;
      }
      timer = setTimeout(step, REVEAL_STEP_MS);
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [feed.length]);

  // Slow top-insert rotation so the tape feels alive. Off under reduced motion;
  // held until the intro reveal has finished so the two animations don't fight.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !introDone || feed.length === 0) return;
    const id = setInterval(() => {
      // Monotonic decrement: the window slides so a new finding appears at the
      // TOP and the rest shift down. Carried rows keep their key, so only the
      // freshly-mounted top row runs its fade-in.
      if (!pausedRef.current) setStart((s) => s - 1);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [introDone, feed.length]);

  const loading = feed.length === 0;

  // Always lay out VISIBLE_COUNT slots so the panel height is stable. During the
  // intro, the first `shown` slots hold real rows and the rest stay skeleton.
  const shown = introDone ? VISIBLE_COUNT : revealCount;
  const slots: Array<{ row: LedgerRow; key: number } | null> = [];
  if (!loading) {
    const n = feed.length;
    for (let i = 0; i < VISIBLE_COUNT; i++) {
      if (i < shown) {
        const idx = (((start + i) % n) + n) % n;
        const row = feed[idx];
        slots.push(row ? { row, key: start + i } : null);
      } else {
        slots.push(null);
      }
    }
  }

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
      aria-label="Recent findings from live customer audits"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
    >
      <div className="dc-ledger__header">
        <span className="dc-ledger__title">Recent findings</span>
        <span className="dc-ledger__live">Live</span>
      </div>
      {/* The tape — a fixed VISIBLE_COUNT window. Not an aria-live region: a
          decorative widget that auto-rotates shouldn't re-announce itself. */}
      <div className="dc-ledger__feed">
        {loading
          ? Array.from({ length: SKELETON_ROWS }).map((_, i) =>
              renderSkeleton(`sk-${i}`),
            )
          : slots.map((slot, i) =>
              slot ? (
                <div key={slot.key} className="dc-row dc-ledger__row">
                  <div className="dc-row__line1">
                    <span className="dc-row__type">{slot.row.type}</span>
                    <span className="dc-row__amount">{slot.row.amount}</span>
                  </div>
                  <div className="dc-row__line2">
                    <span className="dc-row__ids">{slot.row.meta}</span>
                  </div>
                </div>
              ) : (
                renderSkeleton(`hold-${i}`)
              ),
            )}
      </div>
    </aside>
  );
}
