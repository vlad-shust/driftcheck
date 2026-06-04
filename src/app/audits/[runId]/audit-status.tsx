"use client";

// Client island that polls /api/audit-runs/:id every 5s per spec §7.8 and
// renders the audit lifecycle: an elite staged loading screen while it runs,
// then a dashboard report (severity donut + KPIs + detector bars + top
// findings). Identifiers are masked on-page; the full detail is in the PDF.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatDollars } from "@/lib/util/format-dollars";
import {
  AUDIT_PRICE_USD,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
} from "@/lib/brand";
import { createRerunCheckoutAction } from "@/app/upgrade/actions";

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

interface RunSnapshot {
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
  /** Set when the user was bounced back from the $12.99 re-run checkout
   *  ("no_key", "checkout_failed", "billing_unconfigured", "invalid_email",
   *  or "canceled"), or routed here from the intake form's free-audit gate
   *  ("free_used"). Rendered as a banner above the report. */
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

  // Free-audit gate: this Stripe account already used its one free live audit.
  // Don't re-display the prior (paid-value) report — show a paywall with the
  // two paid paths instead, so a second free scan is never implied.
  if (rerunNotice === "free_used") {
    return <FreeUsedGate runId={runId} />;
  }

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

// Paywall shown when a returning founder re-submits the free audit for an
// account that already used its free live run. Deliberately renders NO findings
// and NO PDF download — those are the value the paid re-run regenerates.
function FreeUsedGate({ runId }: { runId: string }): React.ReactNode {
  return (
    <div className="dc-rpt">
      <p className="dc-rpt__eyebrow">Free audit already used</p>
      <h1 className="dc-rpt__headline">
        You&rsquo;ve already run your one free live audit.
      </h1>
      <p className="dc-rpt__lede">
        We keep one free live audit per Stripe account. To see a fresh 90-day
        scan, re-run this report for ${AUDIT_PRICE_USD.toFixed(2)} — or start
        continuous monitoring and we&rsquo;ll re-check automatically and ping you
        the moment something drifts.
      </p>
      <div className="dc-rpt__cta">
        <div className="dc-rpt__cta-actions">
          <form action={createRerunCheckoutAction} className="dc-rpt__cta-form">
            <input type="hidden" name="auditRunId" value={runId} />
            <button type="submit" className="dc-btn">
              Re-run this audit — ${AUDIT_PRICE_USD.toFixed(2)}
              <span className="dc-btn__arrow" aria-hidden>
                →
              </span>
            </button>
          </form>
          <Link
            href={`/upgrade?audit_run=${runId}`}
            className="dc-btn dc-btn--ghost"
          >
            Start nightly monitoring — ${MONITOR_PRICE_USD}/mo
            <span className="dc-btn__arrow" aria-hidden>
              →
            </span>
          </Link>
        </div>
        <p className="dc-rpt__cta-foot">
          Monitoring includes a {MONITOR_TRIAL_DAYS}-day free trial — cancel
          anytime.
        </p>
      </div>
    </div>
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
  free_used: {
    tone: "info",
    text: "This Stripe account already used its one free live audit. Re-run this report for $12.99, or start continuous monitoring — both below.",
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
              <span className="dc-btn__arrow" aria-hidden>
                →
              </span>
            </Link>
          </div>
          <p className="dc-rpt__cta-foot">No charge. Free audit.</p>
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

function CompletedReport({
  snapshot,
  runId,
}: {
  snapshot: RunSnapshot;
  runId: string;
}): React.ReactNode {
  const animatedCents = useCountUp(snapshot.totalLeakageCents);
  const report = snapshot.report;
  const findingsLabel = snapshot.findingsCount === 1 ? "finding" : "findings";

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
          We scanned 90 days of your Stripe data and every webhook, customer,
          and subscription we checked lined up. Keep it that way &mdash; the
          monitor re-checks automatically and pings you the moment something
          drifts.
        </p>
        <ReportCtaRow snapshot={snapshot} runId={runId} />
      </section>
    );
  }

  return (
    <section className="dc-rpt">
      <p className="dc-rpt__eyebrow">
        <span>Complete</span>
        <span className="dc-dot" aria-hidden />
        <span>{shortRunId(runId)}</span>
        <span className="dc-dot" aria-hidden />
        <span>{formatRelative(snapshot.createdAt)}</span>
        <span className="dc-dot" aria-hidden />
        <span>90&nbsp;day window</span>
      </p>

      {/* Hero — leakage number + severity donut */}
      <div className="dc-rpt__hero">
        <div className="dc-rpt__hero-figure">
          <p className="dc-rpt__hero-label">Estimated revenue leaking</p>
          <p className="dc-rpt__hero-amount">{formatDollars(animatedCents)}</p>
          <p className="dc-rpt__hero-sub">
            across{" "}
            <strong>
              {snapshot.findingsCount} {findingsLabel}
            </strong>{" "}
            in the last 90 days &middot; directional, severity-weighted
          </p>
        </div>
        <SeverityDonut
          counts={report.severityCounts}
          total={snapshot.findingsCount}
        />
      </div>

      <KpiStrip snapshot={snapshot} report={report} />

      {report.perDetector.length > 0 ? (
        <div className="dc-rpt__panel">
          <p className="dc-rpt__panel-h">Where it&rsquo;s leaking</p>
          <DetectorBars detectors={report.perDetector} />
        </div>
      ) : null}

      {report.topFindings.length > 0 ? (
        <div className="dc-rpt__panel">
          <p className="dc-rpt__panel-h">
            Top findings{" "}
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

      <ReportCtaRow snapshot={snapshot} runId={runId} />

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

// ── Severity donut (hand-rolled SVG) ────────────────────────────────────────

function SeverityDonut({
  counts,
  total,
}: {
  counts: Record<Severity, number>;
  total: number;
}): React.ReactNode {
  const present = SEVERITY_ORDER.filter((s) => counts[s] > 0);
  const sum = present.reduce((n, s) => n + counts[s], 0) || 1;
  const draw = useDrawIn();

  const R = 52;
  const C = 2 * Math.PI * R;
  const GAP = present.length > 1 ? 0.012 : 0; // small gap between segments

  const segments = present.map((s, i) => {
    const frac = counts[s] / sum;
    // Exclusive prefix sum of the preceding fractions → this segment's start
    // angle. Computed inline (no render-scope mutation) so the React Compiler
    // immutability rule is satisfied; present.length ≤ 4, so O(n²) is moot.
    const offsetFrac = present
      .slice(0, i)
      .reduce((n, p) => n + counts[p] / sum, 0);
    return {
      sev: s,
      // dash: visible arc length minus a gap
      len: Math.max(0, frac - GAP) * C,
      gapLen: C - Math.max(0, frac - GAP) * C,
      rotation: offsetFrac * 360,
    };
  });

  return (
    <div className="dc-rpt__donut">
      <svg viewBox="0 0 128 128" className="dc-rpt__donut-svg" role="img" aria-label="Findings by severity">
        {/* track */}
        <circle
          cx="64"
          cy="64"
          r={R}
          fill="none"
          stroke="var(--dc-hairline)"
          strokeWidth="12"
          opacity="0.5"
        />
        {segments.map((seg) => (
          <circle
            key={seg.sev}
            cx="64"
            cy="64"
            r={R}
            fill="none"
            stroke={SEVERITY_COLOR[seg.sev]}
            strokeWidth="12"
            strokeDasharray={`${seg.len} ${seg.gapLen}`}
            strokeDashoffset={draw ? 0 : C}
            transform={`rotate(${seg.rotation - 90} 64 64)`}
            style={{
              transition: "stroke-dashoffset 900ms cubic-bezier(0.22,1,0.36,1)",
            }}
          />
        ))}
        <text x="64" y="60" className="dc-rpt__donut-num">
          {total}
        </text>
        <text x="64" y="78" className="dc-rpt__donut-cap">
          findings
        </text>
      </svg>
      <ul className="dc-rpt__legend">
        {present.map((s) => (
          <li key={s} className="dc-rpt__legend-row">
            <span
              className="dc-rpt__legend-dot"
              style={{ background: SEVERITY_COLOR[s] }}
            />
            <span className="dc-rpt__legend-label">{SEVERITY_LABEL[s]}</span>
            <span className="dc-rpt__legend-val">{counts[s]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── KPI strip ───────────────────────────────────────────────────────────────

function KpiStrip({
  snapshot,
  report,
}: {
  snapshot: RunSnapshot;
  report: ReportBlock;
}): React.ReactNode {
  const cells: Array<{ value: string; label: string }> = [
    { value: String(snapshot.findingsCount), label: "Findings" },
    { value: String(report.severityCounts.critical), label: "Critical" },
    {
      value: `${report.detectorsFired}/${report.detectorsPossible}`,
      label: "Detectors fired",
    },
  ];
  if (report.endpointsObserved > 0) {
    cells.push({
      value:
        report.avgSuccessRatio != null
          ? `${Math.round(report.avgSuccessRatio * 100)}%`
          : "—",
      label: "Webhook delivery",
    });
  }
  cells.push({ value: report.csvProvided ? "Yes" : "No", label: "CSV joined" });

  return (
    <ul className="dc-rpt__kpis">
      {cells.map((c, i) => (
        <li key={i} className="dc-rpt__kpi">
          <span className="dc-rpt__kpi-val">{c.value}</span>
          <span className="dc-rpt__kpi-label">{c.label}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Detector bars (full-width, count-proportional) ──────────────────────────

function DetectorBars({
  detectors,
}: {
  detectors: ReportBlock["perDetector"];
}): React.ReactNode {
  const maxCount = Math.max(...detectors.map((d) => d.count), 1);
  const draw = useDrawIn();
  return (
    <ul className="dc-rpt__bars">
      {detectors.map((d) => {
        const pct = Math.round((d.count / maxCount) * 100);
        const hasDollars = d.cents > 0;
        return (
          <li key={d.category} className="dc-rpt__bar">
            <div className="dc-rpt__bar-head">
              <span className="dc-rpt__bar-name">{d.name}</span>
              <span className="dc-rpt__bar-meta">
                <span className="dc-rpt__bar-count">{d.count}×</span>
                <span className="dc-rpt__bar-amount">
                  {hasDollars ? formatDollars(d.cents) : "—"}
                </span>
              </span>
            </div>
            <span className="dc-rpt__bar-track">
              <span
                className="dc-rpt__bar-fill"
                style={{
                  width: draw ? `${pct}%` : "0%",
                  background: hasDollars
                    ? "var(--dc-critical)"
                    : "var(--dc-accent)",
                }}
              />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ReportCtaRow({
  snapshot,
  runId,
}: {
  snapshot: RunSnapshot;
  runId: string;
}): React.ReactNode {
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
            <span className="dc-btn__arrow" aria-hidden>
              →
            </span>
          </a>
        ) : (
          <span className="dc-rpt__cta-meta">
            <span aria-hidden className="dc-spinner" /> Rendering your PDF…
          </span>
        )}
        {snapshot.status === "completed" && snapshot.rerunAvailable ? (
          <form action={createRerunCheckoutAction} className="dc-rpt__cta-form">
            <input type="hidden" name="auditRunId" value={runId} />
            <button type="submit" className="dc-btn dc-btn--ghost">
              Re-run this audit — ${AUDIT_PRICE_USD.toFixed(2)}
              <span className="dc-btn__arrow" aria-hidden>
                →
              </span>
            </button>
          </form>
        ) : null}
        <Link
          href={`/upgrade?audit_run=${runId}`}
          className="dc-btn dc-btn--ghost"
        >
          Start nightly monitoring — ${MONITOR_PRICE_USD}/mo
          <span className="dc-btn__arrow" aria-hidden>
            →
          </span>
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
  "Running the 10 detectors",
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

  // Overall progress feel: each completed stage is a full step; the active
  // stage counts as half-done. Caps below 100% until the report actually
  // arrives (which unmounts this screen), so it never sits full while waiting.
  const pct =
    phase === "compiling"
      ? 95
      : phase === "pending"
        ? 4
        : Math.min(
            92,
            Math.round(((activeStage + 0.5) / STAGES.length) * 100),
          );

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

      <div className="dc-scan__meter" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span className="dc-scan__meter-fill" style={{ width: `${pct}%` }} />
      </div>
      <p className="dc-scan__pct"><b>{pct}%</b> complete</p>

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

/** Flip false→true after mount so CSS/SVG transitions animate in once. */
function useDrawIn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return on;
}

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
