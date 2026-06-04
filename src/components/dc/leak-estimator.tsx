"use client";

// Landing hero leak estimator — styled as a line from a forensic audit
// statement (mono-caps header + right-aligned mono figures + a firebrick total).
// subscribers × avgPlan × 12 × BILLING_LEAK_RATE → 5% of ARR, counting up on
// change. The 5% is a CONSERVATIVE modeling assumption (see brand.ts), not a
// measured webhook rate; the source line cites the real billing-leak research.
// Never touches real data. The count-up is the only new motion on the landing
// and is gated on prefers-reduced-motion.

import { useEffect, useRef, useState } from "react";
import { BILLING_LEAK_RATE, LEAK_ESTIMATOR_DEFAULTS } from "@/lib/brand";

// Sane clamps so a fat-fingered input can't render an absurd figure.
const SUBS_MAX = 1_000_000;
const PLAN_MAX = 10_000;
const COUNT_UP_MS = 520;
const RATE_PCT = Math.round(BILLING_LEAK_RATE * 100);

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const COMPACT = new Intl.NumberFormat("en-US");

// Strip non-digits, parse, clamp. Empty → 0 so the field can be cleared while
// typing and the total gracefully reads $0.
function clampInt(raw: string, max: number): number {
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits === "") return 0;
  const n = Number.parseInt(digits, 10);
  return Number.isNaN(n) ? 0 : Math.min(n, max);
}

// 5% of annual revenue (subs × plan × 12). See BILLING_LEAK_RATE for sourcing.
function annualLeak(subscribers: number, avgPlanUsd: number): number {
  return Math.round(subscribers * avgPlanUsd * 12 * BILLING_LEAK_RATE);
}

// Size an editable value to its content so the dotted underline hugs the
// digits (and the dot-leader runs right up to a tight, right-aligned figure).
function chWidth(text: string): string {
  return `${Math.max(text.length, 2) + 0.15}ch`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function LeakEstimator(): React.ReactNode {
  // Annotated number, not the `as const` literal the defaults would infer.
  const [subscribers, setSubscribers] = useState<number>(
    LEAK_ESTIMATOR_DEFAULTS.subscribers,
  );
  const [avgPlanUsd, setAvgPlanUsd] = useState<number>(
    LEAK_ESTIMATOR_DEFAULTS.avgPlanUsd,
  );

  const subsStr = subscribers === 0 ? "" : COMPACT.format(subscribers);
  const planStr = avgPlanUsd === 0 ? "" : COMPACT.format(avgPlanUsd);
  const target = annualLeak(subscribers, avgPlanUsd);
  // `shown` is the animated display value; `target` is the settled truth that
  // SSR renders and the sr-only live region announces.
  const [shown, setShown] = useState(target);
  // Mirror `shown` into a ref so the count-up effect can read the currently
  // displayed value as its starting point without taking `shown` as a
  // dependency (which would restart the animation every frame). Synced in an
  // effect — never written during render.
  const shownRef = useRef(shown);
  useEffect(() => {
    shownRef.current = shown;
  });

  // Count `shown` toward `target` whenever the target changes (cubic ease-out,
  // ~520ms). First mount has shown === target (delta 0) so it renders the
  // figure statically — quiet on load, lively only when the reader edits.
  // Reduced motion uses a 0ms duration so the first frame snaps; either way the
  // only setState runs inside the rAF callback, never synchronously.
  useEffect(() => {
    const from = shownRef.current;
    const delta = target - from;
    if (delta === 0) return;
    const duration = prefersReducedMotion() ? 0 : COUNT_UP_MS;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number): void => {
      const t = duration === 0 ? 1 : Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(from + delta * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return (
    <div className="dc-stmt" role="group" aria-label="Estimate your annual leak">
      <p className="dc-stmt__head">Estimate your annual leak</p>

      {/* Editable inline equation — the figure reads as derived, not asserted
          (the inputs are visibly part of producing the total). */}
      <div className="dc-stmt__eq">
        <input
          className="dc-stmt__field"
          style={{ width: chWidth(subsStr) }}
          inputMode="numeric"
          autoComplete="off"
          value={subsStr}
          onChange={(e) => setSubscribers(clampInt(e.target.value, SUBS_MAX))}
          onFocus={(e) => e.target.select()}
          aria-label="Number of active subscribers"
        />
        <span className="dc-stmt__unit">subscribers</span>
        <span className="dc-stmt__op" aria-hidden>
          ×
        </span>
        <span className="dc-stmt__prefix" aria-hidden>
          $
        </span>
        <input
          className="dc-stmt__field"
          style={{ width: chWidth(planStr) }}
          inputMode="numeric"
          autoComplete="off"
          value={planStr}
          onChange={(e) => setAvgPlanUsd(clampInt(e.target.value, PLAN_MAX))}
          onFocus={(e) => e.target.select()}
          aria-label="Average plan price per month, in dollars"
        />
        <span className="dc-stmt__unit">/ mo</span>
        <span className="dc-stmt__op" aria-hidden>
          ×
        </span>
        <span className="dc-stmt__static">12</span>
        <span className="dc-stmt__op" aria-hidden>
          ×
        </span>
        <span className="dc-stmt__static">{RATE_PCT}%</span>
      </div>

      <p className="dc-stmt__total">
        <span className="dc-stmt__total-lbl">Likely leaking</span>
        <span className="dc-stmt__total-amt">
          <span aria-hidden>{USD.format(shown)}</span>
          <span className="dc-stmt__per" aria-hidden>
            {" "}
            / yr
          </span>
          <span className="dc-stmt__sr" aria-live="polite">
            Likely leaking {USD.format(target)} per year
          </span>
        </span>
      </p>

      <p className="dc-stmt__foot">
        {RATE_PCT}% = conservative share-of-revenue estimate, not a measured
        rate.
        <span className="dc-stmt__foot-src">
          Modeled on{" "}
          <a
            className="dc-stmt__src-link"
            href="https://stripe.com/blog/how-we-built-it-smart-retries"
            target="_blank"
            rel="noopener noreferrer"
          >
            Stripe
          </a>{" "}
          ·{" "}
          <a
            className="dc-stmt__src-link"
            href="https://baremetrics.com/blog/involuntary-churn"
            target="_blank"
            rel="noopener noreferrer"
          >
            Baremetrics
          </a>{" "}
          ·{" "}
          <a
            className="dc-stmt__src-link"
            href="https://www.paddle.com/resources/reduce-voluntary-and-involuntary-churn"
            target="_blank"
            rel="noopener noreferrer"
          >
            Paddle
          </a>
          .
        </span>
      </p>
    </div>
  );
}
