"use client";

// Client island that polls /api/audit-runs/:id every 5s per spec §7.8 and
// renders the audit lifecycle: an elite staged loading screen while it runs,
// then a dashboard report (severity donut + KPIs + detector bars + top
// findings). Identifiers are masked on-page; the full detail is in the PDF.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatDollars } from "@/lib/util/format-dollars";
import { DETECTOR_COUNT, MONITOR_PRICE_USD, MONITOR_TRIAL_DAYS } from "@/lib/brand";

const POLL_INTERVAL_MS = 5000;

type RunStatus = "pending" | "running" | "completed" | "failed";
type Severity = "critical" | "high" | "medium" | "low";
type Category =
  | "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D8" | "D9";

interface ReportBlock {
  severityCounts: Record<Severity, number>;
  perDetector: Array<{
    category: Category;
    name: string;
    count: number;
    cents: number;
  }>;
  topFindings: Array<{
    name: string;
    category: Category;
    severity: Severity;
    cents: number;
    summary: string;
  }>;
  csvProvided: boolean;
  detectorsFired: number;
  detectorsPossible: number;
  endpointsObserved: number;
  avgSuccessRatio: number | null;
}

export interface RunSnapshot {
  status: RunStatus;
  findingsCount: number;
  totalLeakageCents: number;
  hasPdf: boolean;
  pdfDownloadUrl: string | null;
  /** Whether the $12.99 re-run checkout is configured on this environment. */
  rerunAvailable: boolean;
  emailedToUserAt: string | null;
  report: ReportBlock | null;
  partialErrors: string[] | null;
  errorMessage: string | null;
  createdAt: string;
}

type FetchState =
  | { kind: "loading" }
  | { kind: "ok"; snapshot: RunSnapshot }
  | { kind: "not_found" }
  | { kind: "error"; message: string };

const SEVERITY_ORDER: readonly Severity[] = [
  "critical",
  "high",
  "medium",
  "low",
];
const SEVERITY_COLOR: Record<Severity, string> = {
  critical: "var(--dc-critical)",
  high: "var(--dc-accent)",
  medium: "var(--dc-muted)",
  low: "color-mix(in srgb, var(--dc-muted) 55%, transparent)",
};
const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function AuditStatus({
  runId,
  rerunNotice,
}: {
  runId: string;
  /** Set when the user was bounced back from a Stripe Checkout: re-run errors
   *  ("no_key", "checkout_failed", "billing_unconfigured", "invalid_email",
   *  "canceled"), or a paid entry audit ("paid_canceled" = abandoned, nothing
   *  charged; "paid_pending" = paid, pipeline firing). Rendered as a banner. */
  rerunNotice?: string | undefined;
}): React.ReactNode {
  const [state, setState] = useState<FetchState>({ kind: "loading" });
  const [dismissed, setDismissed] = useState(false);
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    let cancelled = false;

    async function tick(): Promise<void> {
      try {
        const res = await fetch(`/api/audit-runs/${runId}`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (res.status === 404) {
          setState({ kind: "not_found" });
          return;
        }
        if (!res.ok) {
          setState({
            kind: "error",
            message: `Status check failed (${res.status}). Retrying…`,
          });
          return;
        }
        const snapshot = (await res.json()) as RunSnapshot;
        if (cancelled) return;
        setState({ kind: "ok", snapshot });
      } catch (err) {
        if (cancelled) return;
        setState({
          kind: "error",
          message: `Network error: ${err instanceof Error ? err.message : String(err)}. Retrying…`,
        });
      }
    }

    void tick();
    const handle = setInterval(() => {
      const current = stateRef.current;
      if (current.kind === "not_found") {
        clearInterval(handle);
        return;
      }
      if (current.kind === "ok") {
        const s = current.snapshot;
        if (s.status === "failed") {
          clearInterval(handle);
          return;
        }
        if (s.status === "completed" && s.hasPdf && s.pdfDownloadUrl) {
          clearInterval(handle);
          return;
        }
      }
      void tick();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(handle);
    };
  }, [runId]);

  return (
    <>
      {rerunNotice && !dismissed ? (
        <RerunNotice
          code={rerunNotice}
          onDismiss={() => setDismissed(true)}
        />
      ) : null}
      <StatusView state={state} runId={runId} />
    </>
  );
}

const RERUN_NOTICE_COPY: Record<
  string,
  { tone: "info" | "alert"; text: string }
> = {
  no_key: {
    tone: "alert",
    text: "We no longer have a Stripe key on file for this audit, so it can't be re-run. Start a fresh audit from the homepage.",
  },
  billing_unconfigured: {
    tone: "alert",
    text: "Re-run billing isn't configured on this environment yet. Email support@driftcheck.io and we'll sort it out.",
  },
  checkout_failed: {
    tone: "alert",
    text: "We couldn't reach Stripe to start the re-run. Try again, or email support@driftcheck.io if it keeps happening.",
  },
  invalid_email: {
    tone: "alert",
    text: "The email on this audit looks malformed, so we can't start the re-run. Email support@driftcheck.io and we'll fix it.",
  },
  canceled: {
    tone: "info",
    text: "Re-run checkout canceled — nothing was charged.",
  },
  paid_canceled: {
    tone: "info",
    text: "Payment canceled — nothing was charged. Your audit hasn't run yet; submit it again from the homepage when you're ready.",
  },
  paid_pending: {
    tone: "info",
    text: "Payment received — your audit is running now. Results appear here and land in your inbox shortly.",
  },
};

function RerunNotice({
  code,
  onDismiss,
}: {
  code: string;
  onDismiss: () => void;
}): React.ReactNode {
  const copy = RERUN_NOTICE_COPY[code];
  if (!copy) return null;
  return (
    <div
      role={copy.tone === "alert" ? "alert" : "status"}
      className={`dc-rpt__notice${copy.tone === "alert" ? " dc-rpt__notice--alert" : ""}`}
    >
      <span>{copy.text}</span>
      <button
        type="button"
        className="dc-rpt__notice__close"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

function shortRunId(runId: string): string {
  if (runId.length <= 12) return runId;
  return runId.slice(0, 12);
}

function StatusView({
  state,
  runId,
}: {
  state: FetchState;
  runId: string;
}): React.ReactNode {
  if (state.kind === "loading") {
    return <ScanProgress phase="pending" runId={runId} createdAt={null} />;
  }

  if (state.kind === "not_found") {
    return (
      <section className="dc-rpt">
        <p className="dc-rpt__eyebrow dc-rpt__eyebrow--critical">
          <span>Not found</span>
          <span>{shortRunId(runId)}</span>
        </p>
        <h1 className="dc-rpt__h1">Audit not found.</h1>
        <p className="dc-rpt__lede">
          We couldn&rsquo;t find an audit with that id. If you just submitted
          one, the link in your email is the most reliable. Otherwise{" "}
          <Link href="/" className="dc-rpt__inline-link">
            run a new audit
          </Link>
          .
        </p>
      </section>
    );
  }

  if (state.kind === "error") {
    return (
      <ScanProgress phase="pending" runId={runId} createdAt={null} note={state.message} />
    );
  }

  const { snapshot } = state;

  if (snapshot.status === "pending" || snapshot.status === "running") {
    return (
      <ScanProgress
        phase={snapshot.status}
        runId={runId}
        createdAt={snapshot.createdAt}
      />
    );
  }

  if (snapshot.status === "failed") {
    return (
      <section className="dc-rpt">
        <p className="dc-rpt__eyebrow dc-rpt__eyebrow--critical">
          <span>Failed</span>
          <span>{shortRunId(runId)}</span>
          <span>{formatRelative(snapshot.createdAt)}</span>
        </p>
        <h1 className="dc-rpt__h1">The scan didn&rsquo;t complete.</h1>
        <p className="dc-rpt__lede">
          {snapshot.errorMessage ??
            "An unexpected error stopped the audit. We were notified."}
        </p>
        <div className="dc-rpt__cta">
          <div className="dc-rpt__cta-actions">
            <Link href="/" className="dc-btn">
              Try again
            </Link>
          </div>
          <p className="dc-rpt__cta-foot">
            If the scan keeps failing, email support@driftcheck.io.
          </p>
        </div>
      </section>
    );
  }

  // Completed but the PDF (and report) may still be a tick behind — keep the
  // loader's "Compiling report" stage until the report block arrives.
  if (snapshot.report === null) {
    return (
      <ScanProgress
        phase="compiling"
        runId={runId}
        createdAt={snapshot.createdAt}
      />
    );
  }

  return <CompletedReport snapshot={snapshot} runId={runId} />;
}

// ── Completed dashboard ─────────────────────────────────────────────────────

export function CompletedReport({
  snapshot,
  runId,
  demo = false,
}: {
  snapshot: RunSnapshot;
  runId: string;
  /** Public /demo mode: swap the PDF/monitor CTAs for a single
   *  "run this on your own Stripe" call-to-action. */
  demo?: boolean;
}): React.ReactNode {
  const animatedCents = useCountUp(snapshot.totalLeakageCents);
  const report = snapshot.report;

  if (snapshot.findingsCount === 0 || report === null) {
    return (
      <section className="dc-rpt">
        <p className="dc-rpt__eyebrow">
          <span>Complete</span>
          <span>{shortRunId(runId)}</span>
          <span>90&nbsp;day window</span>
        </p>
        <h1 className="dc-rpt__h1">No silent leaks found.</h1>
        <p className="dc-rpt__lede">
          We scanned the last 90 days of your Stripe activity plus every active
          subscription, and everything we checked — webhooks, customers,
          subscriptions — lined up. Keep it that way &mdash; the
          monitor re-checks automatically and pings you the moment something
          drifts.
        </p>
        <ReportCtaRow snapshot={snapshot} runId={runId} demo={demo} />
      </section>
    );
  }

  const ranked = [...report.perDetector].sort((a, b) => b.cents - a.cents);
  const infoFindings = report.perDetector
    .filter((d) => d.cents === 0)
    .reduce((sum, d) => sum + d.count, 0);
  const quantifiedFindings = snapshot.findingsCount - infoFindings;

  return (
    <section className="dc-rpt dc-rpt--stmt">
      <p className="dc-rpt__eyebrow">
        <span>Complete</span>
        <span className="dc-dot" aria-hidden />
        <span>{shortRunId(runId)}</span>
        <span className="dc-dot" aria-hidden />
        <span>{formatRelative(snapshot.createdAt)}</span>
        <span className="dc-dot" aria-hidden />
        <span>90&nbsp;day window</span>
      </p>

      {/* Statement of revenue at risk — the report reads as an itemized
          statement the founder is unknowingly paying: a line item per detector
          builds to a TOTAL AT RISK. Per-customer / per-object detail is in the
          PDF. */}
      <header className="dc-rpt__stmt-head">
        <div>
          <p className="dc-rpt__stmt-kicker">Stripe revenue leak audit</p>
          <h1 className="dc-rpt__stmt-title">Statement of revenue at risk</h1>
        </div>
        <dl className="dc-rpt__stmt-meta">
          <div>
            <dt>Statement date</dt>
            <dd>{formatStatementDate(snapshot.createdAt)}</dd>
          </div>
          <div>
            <dt>Detectors fired</dt>
            <dd>
              {report.detectorsFired} / {report.detectorsPossible}
            </dd>
          </div>
        </dl>
      </header>

      <div className="dc-rpt__stmt-plate">
        <table className="dc-rpt__stmt-table">
          <thead>
            <tr>
              <th>Detector / leak</th>
              <th className="num">Findings</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((d) => {
              const dollars = d.cents > 0;
              return (
                <tr key={d.category} className={dollars ? "" : "is-info"}>
                  <td className="lk">
                    <span className="code">{d.category}</span>
                    {d.name}
                  </td>
                  <td className="num qty">{d.count}</td>
                  <td className={`num amt ${dollars ? "loss" : "info"}`}>
                    {dollars ? formatDollars(d.cents) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="dc-rpt__stmt-foot">
        <div className="dc-rpt__stmt-foot-l">
          <p className="dc-rpt__stmt-sevlabel">Severity</p>
          <ul className="dc-rpt__stmt-sev">
            {SEVERITY_ORDER.filter((s) => report.severityCounts[s] > 0).map(
              (s) => (
                <li key={s}>
                  <span className="n">{report.severityCounts[s]}</span>
                  <span className={`k k--${s}`}>{SEVERITY_LABEL[s]}</span>
                </li>
              ),
            )}
          </ul>
          <p className="dc-rpt__stmt-note">
            {report.csvProvided ? "CSV joined · " : "Key-only scan · "}
            {report.endpointsObserved > 0
              ? `${report.endpointsObserved} endpoint${report.endpointsObserved === 1 ? "" : "s"} observed · `
              : ""}
            {report.avgSuccessRatio != null
              ? `webhook delivery ${Math.round(report.avgSuccessRatio * 100)}% · `
              : ""}
            severity-weighted estimate across 90 days of Stripe activity and
            every active subscription.
          </p>
        </div>

        <div className="dc-rpt__stmt-foot-r">
          <div className="dc-rpt__stmt-dbl" aria-hidden />
          <div className="dc-rpt__stmt-total">
            <span>Total at risk</span>
            <span className="v">{formatDollars(animatedCents)}</span>
          </div>
          <div className="dc-rpt__stmt-dbl" aria-hidden />
          <p className="dc-rpt__stmt-permo">
            {infoFindings > 0
              ? `${quantifiedFindings} of ${snapshot.findingsCount} findings priced · `
              : ""}
            per 90 days · directional
          </p>
        </div>
      </div>

      {report.topFindings.length > 0 ? (
        <div className="dc-rpt__panel">
          <p className="dc-rpt__panel-h">
            Notable findings{" "}
            <span className="dc-rpt__panel-note">
              identifiers masked &middot; full detail in the PDF
            </span>
          </p>
          <ul className="dc-rpt__cards">
            {report.topFindings.map((f, i) => (
              <li key={i} className="dc-rpt__card">
                <div className="dc-rpt__card-head">
                  <span
                    className="dc-rpt__sev"
                    style={{
                      color: SEVERITY_COLOR[f.severity],
                      borderColor: SEVERITY_COLOR[f.severity],
                    }}
                  >
                    {f.severity}
                  </span>
                  <span className="dc-rpt__card-name">{f.name}</span>
                  {f.cents > 0 ? (
                    <span className="dc-rpt__card-amount">
                      {formatDollars(f.cents)}
                    </span>
                  ) : null}
                </div>
                <p className="dc-rpt__card-summary">{f.summary}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ReportCtaRow snapshot={snapshot} runId={runId} demo={demo} />

      {snapshot.partialErrors && snapshot.partialErrors.length > 0 ? (
        <details className="dc-rpt__warn">
          <summary>
            Some inputs were unavailable during this scan ·{" "}
            {snapshot.partialErrors.length}
          </summary>
          <ul>
            {snapshot.partialErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
          <p>
            Webhook delivery findings still ran; CSV-dependent detectors may
            have skipped.
          </p>
        </details>
      ) : null}
    </section>
  );
}

function ReportCtaRow({
  snapshot,
  runId,
  demo = false,
}: {
  snapshot: RunSnapshot;
  runId: string;
  demo?: boolean;
}): React.ReactNode {
  if (demo) {
    return (
      <div className="dc-rpt__cta">
        <div className="dc-rpt__cta-actions">
          <Link href="/#pricing" className="dc-btn">
            Run this on your own Stripe
          </Link>
        </div>
        <p className="dc-rpt__cta-foot">
          Sample report — anonymized, representative data. Your own audit runs
          in a couple of minutes against a read-only Stripe key.
        </p>
      </div>
    );
  }
  return (
    <div className="dc-rpt__cta">
      <div className="dc-rpt__cta-actions">
        {snapshot.hasPdf ? (
          // Link to the redirect route, not a pre-minted signed URL: it
          // re-mints on every click, so the download never expires even if
          // this page has been open a while.
          <a
            href={`/api/audit-runs/${runId}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="dc-btn"
          >
            Download the full PDF
          </a>
        ) : (
          <span className="dc-rpt__cta-meta">
            <span aria-hidden className="dc-spinner" /> Rendering your PDF…
          </span>
        )}
        <Link
          href={`/upgrade?audit_run=${runId}`}
          className="dc-btn dc-btn--ghost"
        >
          Start nightly monitoring — ${MONITOR_PRICE_USD}/mo
        </Link>
      </div>
      <p className="dc-rpt__cta-foot">
        {snapshot.emailedToUserAt !== null
          ? "Also sent to your inbox. "
          : ""}
        Monitoring includes a {MONITOR_TRIAL_DAYS}-day free trial — cancel
        anytime.
      </p>
    </div>
  );
}

// ── Elite staged loading screen ─────────────────────────────────────────────

type LoadPhase = "pending" | "running" | "compiling";

const STAGES: readonly string[] = [
  "Connecting to Stripe",
  "Pulling 90 days of events",
  "Reconciling against your data",
  `Running the ${DETECTOR_COUNT} detectors`,
  "Compiling your report",
];

// Mock object ticker — purely cosmetic "work happening" feedback. Never real
// customer data; deterministic so SSR/CSR agree until the interval advances.
const TICKER_SEED: readonly string[] = [
  "cus_••••4f7n · sub_••••Q2x9",
  "evt_••••8aL0 · in_••••71Kd",
  "cus_••••0bxF · sub_••••Ls6w",
  "whk_••••3Kd2 · evt_••••9pV2",
  "in_••••iRdB · cus_••••ST5v",
  "sub_••••NfX9 · evt_••••hPV2",
  "cus_••••7m1a · in_••••44Zc",
  "evt_••••2cQ7 · whk_••••5xRf",
];

function ScanProgress({
  phase,
  runId,
  createdAt,
  note,
}: {
  phase: LoadPhase;
  runId: string;
  createdAt: string | null;
  note?: string;
}): React.ReactNode {
  const activeStage = useStageProgress(phase, createdAt);
  const ticker = useTicker(phase !== "pending");

  const heading =
    phase === "compiling"
      ? "Compiling your report…"
      : phase === "running"
        ? "Scanning your Stripe account…"
        : "Your audit is queued…";

  return (
    <section className="dc-scan" aria-busy="true">
      <p className="dc-rpt__eyebrow">
        <span>{phase === "pending" ? "Queued" : "Scanning"}</span>
        <span>{shortRunId(runId)}</span>
        {createdAt ? <span>{formatRelative(createdAt)}</span> : null}
      </p>

      <h1 className="dc-scan__h1">{heading}</h1>
      <p className="dc-scan__lede">
        Typical scan finishes in under 5 minutes. Your results appear right
        here &mdash; leave this tab open or close it, either way.
      </p>

      <ol className="dc-scan__stages">
        {STAGES.map((label, i) => {
          const status =
            i < activeStage ? "done" : i === activeStage ? "active" : "idle";
          return (
            <li key={label} className={`dc-scan__stage dc-scan__stage--${status}`}>
              <span className="dc-scan__marker" aria-hidden />
              <span className="dc-scan__stage-label">{label}</span>
              {status === "active" ? (
                <span className="dc-scan__beam" aria-hidden />
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="dc-scan__ticker" aria-hidden>
        <span className="dc-scan__ticker-h">
          <span className="dc-scan__live" /> Inspecting
        </span>
        {ticker.map((line, i) => (
          <span key={`${line}-${i}`} className="dc-scan__ticker-row">
            {line}
          </span>
        ))}
      </div>

      {note ? <p className="dc-scan__note">{note}</p> : null}
    </section>
  );
}

// Advance the active stage from elapsed time while running; pin to the last
// stage when compiling. ~7s per stage is a calm, believable cadence.
function useStageProgress(phase: LoadPhase, createdAt: string | null): number {
  const [stage, setStage] = useState(phase === "pending" ? 0 : 1);

  useEffect(() => {
    if (phase === "compiling") {
      // Intentional: pin the stage to its phase-derived value. Not cascading —
      // the effect re-runs only when `phase` changes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStage(STAGES.length - 1);
      return;
    }
    if (phase === "pending") {
      setStage(0);
      return;
    }
    // running: advance over elapsed time, capped before the final stage.
    const startMs = createdAt ? new Date(createdAt).getTime() : Date.now();
    const cap = STAGES.length - 2; // hold before "Compiling"
    const compute = (): number => {
      const elapsed = (Date.now() - startMs) / 1000;
      return Math.min(cap, 1 + Math.floor(elapsed / 7));
    };
    setStage(compute());
    const id = setInterval(() => setStage(compute()), 1000);
    return () => clearInterval(id);
  }, [phase, createdAt]);

  return stage;
}

// Rotating cosmetic ticker of masked ids. Static under reduced motion.
function useTicker(active: boolean): string[] {
  const ROWS = 4;
  const [start, setStart] = useState(0);

  useEffect(() => {
    if (!active) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const id = setInterval(
      () => setStart((s) => (s + 1) % TICKER_SEED.length),
      720,
    );
    return () => clearInterval(id);
  }, [active]);

  return Array.from(
    { length: ROWS },
    (_, i) => TICKER_SEED[(start + i) % TICKER_SEED.length]!,
  );
}

// ── small hooks ─────────────────────────────────────────────────────────────

/** Animate 0 → target (eased) when target changes. Respects reduced motion. */
function useCountUp(target: number, durationMs = 900): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || target <= 0) {
      // Intentional: snap straight to the target (no animation) for reduced
      // motion or non-positive targets. Single set, not a cascade.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setVal(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number): void => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return val;
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return "just now";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
}

/** Statement date — ISO calendar date (UTC), e.g. "2026-06-15". */
function formatStatementDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
