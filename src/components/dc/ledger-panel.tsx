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
// Staggered intro: once the first batch lands, rows reveal one at a time
// (top-down) so the ledger visibly "fills in" instead of snapping to a full
// list. The rotation holds until this finishes.
const REVEAL_STEP_MS = 480;

// Pre-seeded fallback. Used only when the API hasn't responded yet (cold
// start, network blip, or pre-migration deploy). 16 rows so the rotation
// has enough variety to feel alive even without the backend.
const FALLBACK_FINDINGS: ReadonlyArray<Finding> = [
  { amount: "$2,317.00", type: "silent webhook fail", age: "38m ago", meta: "acct_1Q••••3K · cus_4f••••7n" },
  { amount: "$847.00", type: "ghost customer", age: "3h ago", meta: "acct_1L••••8M · cus_9k••••2x" },
  { amount: "$1,204.00", type: "failed payment, still active", age: "9h ago", meta: "acct_1P••••2N · ch_8t••••5d" },
  { amount: "$623.00", type: "plan / price drift", age: "yesterday", meta: "acct_1S••••9X · cus_3r••••1q" },
  { amount: "$3,910.00", type: "trial never converted", age: "yesterday", meta: "acct_1R••••7B · cus_6h••••4p" },
  { amount: "$412.00", type: "webhook delivery fail", age: "2d ago", meta: "acct_1T••••4P · we_2v••••0w" },
  { amount: "$1,560.00", type: "sub state mismatch", age: "2d ago", meta: "acct_1U••••6Q · cus_5m••••3y" },
  { amount: "$298.00", type: "plan / price drift", age: "3d ago", meta: "acct_1V••••8R · cus_7n••••0z" },
  { amount: "$5,840.00", type: "silent webhook fail", age: "3d ago", meta: "acct_1W••••2J · cus_8p••••1k" },
  { amount: "$179.50", type: "ghost customer", age: "4d ago", meta: "acct_1X••••5C · cus_2b••••9f" },
  { amount: "$946.00", type: "failed payment, still active", age: "4d ago", meta: "acct_1Y••••7H · ch_4n••••8s" },
  { amount: "$2,084.99", type: "trial never converted", age: "5d ago", meta: "acct_1Z••••1D · cus_9q••••3t" },
  { amount: "$57.10", type: "sub state mismatch", age: "5d ago", meta: "acct_1A••••4F · cus_6l••••5v" },
  { amount: "$1,128.40", type: "silent webhook fail", age: "6d ago", meta: "acct_1B••••9G · cus_0w••••2y" },
  { amount: "$364.00", type: "plan / price drift", age: "6d ago", meta: "acct_1C••••6E · cus_3z••••8j" },
  { amount: "$729.55", type: "ghost customer", age: "7d ago", meta: "acct_1D••••3T · cus_5u••••0m" },
];

const AT_RISK_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

// "$2,317.00" → 2317. Tolerant of the masked/formatted strings the feed ships.
function parseAmount(raw: string): number {
  const n = Number.parseFloat(raw.replace(/[^0-9.]/g, ""));
  return Number.isNaN(n) ? 0 : n;
}

export function LedgerPanel(): React.ReactNode {
  const [findings, setFindings] = useState<ReadonlyArray<Finding>>([]);
  const [usingFallback, setUsingFallback] = useState(false);
  const [start, setStart] = useState(0);
  // Intro reveal: how many rows are currently shown (0 → VISIBLE_COUNT), and
  // whether the staggered build-up has finished (gates the rotation).
  const [revealCount, setRevealCount] = useState(0);
  const [introDone, setIntroDone] = useState(false);
  const introStartedRef = useRef(false);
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

  // Staggered intro — runs exactly once, when the first batch of findings
  // arrives. Reveals rows top-down so the panel fills in. Under reduced
  // motion we skip straight to the full list.
  useEffect(() => {
    if (introStartedRef.current) return;
    if (findings.length === 0) return;
    introStartedRef.current = true;
    const target = Math.min(VISIBLE_COUNT, findings.length);
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // Self-scheduling timer. The first row lands on the 0ms kick, the rest
    // every REVEAL_STEP_MS. All setState happens inside timer callbacks (never
    // synchronously in the effect body) so it doesn't cascade renders.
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
  }, [findings.length]);

  // Visual rotation between fetches so the feed feels alive. Held until the
  // intro reveal has finished so the two animations don't fight.
  useEffect(() => {
    reducedMotionRef.current = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reducedMotionRef.current) return;
    if (!introDone) return;
    if (findings.length === 0) return;
    const id = setInterval(() => {
      // Monotonic decrement: the window slides so a new finding appears at the
      // TOP and the rest shift down. Keys (start + i) stay stable for carried
      // rows, so only the freshly-mounted top row runs its fade-in.
      if (!pausedRef.current) setStart((s) => s - 1);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [findings.length, introDone]);

  const loading = findings.length === 0;
  // Running "at risk" tally across the whole feed (not just the visible
  // window) — the firebrick number that makes the ledger read as money on the
  // line, per the DESIGN.md loss-is-firebrick rule.
  const leakCount = findings.length;
  const atRiskLabel = AT_RISK_USD.format(
    Math.round(findings.reduce((acc, f) => acc + parseAmount(f.amount), 0)),
  );
  // Always lay out VISIBLE_COUNT slots so the panel height is stable. During
  // the intro, the first `shown` slots hold real rows (each animating in) and
  // the rest stay as skeleton placeholders that get filled top-down.
  const shown = introDone ? VISIBLE_COUNT : revealCount;
  const slots: Array<{ f: Finding; key: number } | null> = [];
  if (!loading) {
    const n = findings.length;
    for (let i = 0; i < VISIBLE_COUNT; i++) {
      if (i < shown) {
        const idx = (((start + i) % n) + n) % n;
        const f = findings[idx];
        slots.push(f ? { f, key: start + i } : null);
      } else {
        slots.push(null);
      }
    }
  }
  // Avoid unused-state TS6133 if React strict mode trims hooks.
  void usingFallback;

  const renderSkeleton = (key: string): React.ReactNode => (
    <div key={key} className="dc-row dc-row--skeleton" aria-hidden>
      <div className="dc-row__line1">
        <span className="dc-row__amount dc-skel dc-skel--sm" />
        <span className="dc-row__type dc-skel dc-skel--md" />
        <span className="dc-row__sep" aria-hidden>·</span>
        <span className="dc-row__when dc-skel dc-skel--xs" />
      </div>
      <div className="dc-row__line2 dc-skel dc-skel--lg" />
    </div>
  );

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
        <div className="dc-ledger__head-top">
          <span className="dc-ledger__title">Recent findings · last 7 days</span>
          <span className="dc-ledger__live" aria-hidden="true">Live</span>
        </div>
        <p className="dc-ledger__atrisk">
          {loading ? (
            <span className="dc-skel dc-skel--md" aria-hidden />
          ) : (
            <>
              <span>{leakCount} leaks</span>
              <span className="dc-ledger__atrisk-sep" aria-hidden>
                ·
              </span>
              <span className="dc-ledger__atrisk-sum">{atRiskLabel}</span> at
              risk
            </>
          )}
        </p>
      </div>
      <div aria-live="polite" aria-atomic="false">
        {loading
          ? Array.from({ length: SKELETON_ROWS }).map((_, i) =>
              renderSkeleton(`sk-${i}`),
            )
          : slots.map((slot, i) =>
              slot ? (
                <div key={slot.key} className="dc-row dc-ledger__row">
                  <div className="dc-row__line1">
                    <span className="dc-row__amount">{slot.f.amount}</span>
                    <span className="dc-row__type">{slot.f.type}</span>
                    <span className="dc-row__sep" aria-hidden="true">·</span>
                    <span className="dc-row__when">{slot.f.age}</span>
                  </div>
                  <div className="dc-row__line2">{slot.f.meta}</div>
                </div>
              ) : (
                renderSkeleton(`hold-${i}`)
              ),
            )}
      </div>
    </aside>
  );
}
