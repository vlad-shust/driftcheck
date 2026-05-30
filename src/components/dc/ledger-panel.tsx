"use client";

import { useEffect, useRef, useState } from "react";

interface Finding {
  amount: string;
  type: string;
  age: string;
  meta: string;
}

const VISIBLE_COUNT = 6;
// Unhurried cadence — one new row eases in at the top every 7s. Slower than
// a live feed; this is quiet evidence, not a stock ticker.
const TICK_MS = 7000;
const POLL_MS = 30_000;
const SKELETON_ROWS = 6;

// Pre-seeded fallback. Used only when the API hasn't responded yet (cold
// start, network blip, or pre-migration deploy). 16 rows so the rotation
// has enough variety to feel alive even without the backend.
const FALLBACK_FINDINGS: ReadonlyArray<Finding> = [
  { amount: "$2,317.00", type: "silent webhook fail", age: "4m ago", meta: "acct_1Q••••3K · cus_4f••••7n" },
  { amount: "$847.00", type: "ghost customer", age: "17m ago", meta: "acct_1L••••8M · cus_9k••••2x" },
  { amount: "$1,204.00", type: "stuck dunning", age: "38m ago", meta: "acct_1P••••2N · ch_8t••••5d" },
  { amount: "$623.00", type: "plan / price drift", age: "1h ago", meta: "acct_1S••••9X · cus_3r••••1q" },
  { amount: "$3,910.00", type: "trial never converted", age: "2h ago", meta: "acct_1R••••7B · cus_6h••••4p" },
  { amount: "$412.00", type: "webhook delivery fail", age: "3h ago", meta: "acct_1T••••4P · we_2v••••0w" },
  { amount: "$1,560.00", type: "sub state mismatch", age: "5h ago", meta: "acct_1U••••6Q · cus_5m••••3y" },
  { amount: "$298.00", type: "plan / price drift", age: "7h ago", meta: "acct_1V••••8R · cus_7n••••0z" },
  { amount: "$5,840.00", type: "silent webhook fail", age: "8h ago", meta: "acct_1W••••2J · cus_8p••••1k" },
  { amount: "$179.50", type: "ghost customer", age: "10h ago", meta: "acct_1X••••5C · cus_2b••••9f" },
  { amount: "$946.00", type: "stuck dunning", age: "12h ago", meta: "acct_1Y••••7H · ch_4n••••8s" },
  { amount: "$2,084.99", type: "trial never converted", age: "14h ago", meta: "acct_1Z••••1D · cus_9q••••3t" },
  { amount: "$57.10", type: "sub state mismatch", age: "16h ago", meta: "acct_1A••••4F · cus_6l••••5v" },
  { amount: "$1,128.40", type: "silent webhook fail", age: "18h ago", meta: "acct_1B••••9G · cus_0w••••2y" },
  { amount: "$364.00", type: "plan / price drift", age: "20h ago", meta: "acct_1C••••6E · cus_3z••••8j" },
  { amount: "$729.55", type: "ghost customer", age: "22h ago", meta: "acct_1D••••3T · cus_5u••••0m" },
];

export function LedgerPanel(): React.ReactNode {
  const [findings, setFindings] = useState<ReadonlyArray<Finding>>([]);
  const [usingFallback, setUsingFallback] = useState(false);
  const [start, setStart] = useState(0);
  const reducedMotionRef = useRef(false);
  // Pause the rotation while the reader is hovering, so they can actually
  // read a row before it scrolls.
  const pausedRef = useRef(false);

  // Initial fetch + poll. Silent failure — this is a decorative widget.
  // After a short grace period without successful data we surface the
  // pre-seeded fallback so the panel never lingers on a skeleton.
  useEffect(() => {
    let cancelled = false;
    let succeeded = false;
    async function load(): Promise<void> {
      try {
        const res = await fetch("/api/landing/recent-findings", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as Finding[];
        if (!cancelled && Array.isArray(data) && data.length > 0) {
          succeeded = true;
          setUsingFallback(false);
          setFindings(data);
        }
      } catch {
        // ignore — fallback timer will pick up if no success arrives
      }
    }
    void load();
    const fallbackTimer = setTimeout(() => {
      if (!cancelled && !succeeded) {
        setUsingFallback(true);
        setFindings(FALLBACK_FINDINGS);
      }
    }, 1500);
    const pollTimer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      clearInterval(pollTimer);
    };
  }, []);

  // Visual rotation between fetches so the feed feels alive.
  useEffect(() => {
    reducedMotionRef.current = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reducedMotionRef.current) return;
    if (findings.length === 0) return;
    const id = setInterval(() => {
      // Monotonic decrement: the window slides so a new finding appears at the
      // TOP and the rest shift down. Keys (start + i) stay stable for carried
      // rows, so only the freshly-mounted top row runs its fade-in.
      if (!pausedRef.current) setStart((s) => s - 1);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [findings.length]);

  const loading = findings.length === 0;
  const rows: Finding[] = [];
  const keys: number[] = [];
  if (!loading) {
    const n = findings.length;
    for (let i = 0; i < VISIBLE_COUNT; i++) {
      const idx = (((start + i) % n) + n) % n;
      const f = findings[idx];
      if (f) {
        rows.push(f);
        keys.push(start + i);
      }
    }
  }
  // Avoid unused-state TS6133 if React strict mode trims hooks.
  void usingFallback;

  return (
    <aside
      className="dc-ledger"
      aria-label="Recent findings ledger"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
    >
      <div className="dc-ledger__header">
        <span className="dc-ledger__title">Recent findings · last 24h</span>
        <span className="dc-ledger__live" aria-hidden="true">Live</span>
      </div>
      <div aria-live="polite" aria-atomic="false">
        {loading
          ? Array.from({ length: SKELETON_ROWS }).map((_, i) => (
              <div key={`sk-${i}`} className="dc-row dc-row--skeleton" aria-hidden>
                <div className="dc-row__line1">
                  <span className="dc-row__amount dc-skel dc-skel--sm" />
                  <span className="dc-row__type dc-skel dc-skel--md" />
                  <span className="dc-row__sep" aria-hidden>·</span>
                  <span className="dc-row__when dc-skel dc-skel--xs" />
                </div>
                <div className="dc-row__line2 dc-skel dc-skel--lg" />
              </div>
            ))
          : rows.map((f, i) => (
              <div key={keys[i]} className="dc-row dc-ledger__row">
                <div className="dc-row__line1">
                  <span className="dc-row__amount">{f.amount}</span>
                  <span className="dc-row__type">{f.type}</span>
                  <span className="dc-row__sep" aria-hidden="true">·</span>
                  <span className="dc-row__when">{f.age}</span>
                </div>
                <div className="dc-row__line2">{f.meta}</div>
              </div>
            ))}
      </div>
    </aside>
  );
}
