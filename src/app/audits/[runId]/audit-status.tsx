"use client";

// Client island that polls /api/audit-runs/:id every 5s per spec §7.8 and
// renders pending / running / completed / failed state.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatDollars } from "@/lib/util/format-dollars";

const POLL_INTERVAL_MS = 5000;

type RunStatus = "pending" | "running" | "completed" | "failed";

interface RunSnapshot {
  status: RunStatus;
  findingsCount: number;
  totalLeakageCents: number;
  hasPdf: boolean;
  /** Short-lived signed URL minted per poll. May be null in dev (no Supabase). */
  pdfDownloadUrl: string | null;
  /** ISO timestamp when the audit-ready email was delivered to Resend; null until then. */
  emailedToUserAt: string | null;
  partialErrors: string[] | null;
  errorMessage: string | null;
  createdAt: string;
}

type FetchState =
  | { kind: "loading" }
  | { kind: "ok"; snapshot: RunSnapshot }
  | { kind: "not_found" }
  | { kind: "error"; message: string };

export function AuditStatus({ runId }: { runId: string }): React.ReactNode {
  const [state, setState] = useState<FetchState>({ kind: "loading" });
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
        // Failed runs are terminal — stop polling.
        if (s.status === "failed") {
          clearInterval(handle);
          return;
        }
        // Completed but PDF is still rendering (later Inngest step) — keep
        // polling so the "Download PDF" CTA shows up when the blob lands.
        // Stop once the PDF has been minted AND a signed URL came back.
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

  return <StatusView state={state} runId={runId} />;
}

function shortRunId(runId: string): string {
  // 'run_8c4f2e9a-8d3e-4f...' → 'run_8c4f2e9a' for editorial display.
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
    return (
      <section className="dc-statement" aria-busy="true">
        <p className="dc-statement__eyebrow dc-statement__eyebrow--neutral">
          <span><Spinner /> Loading audit status</span>
          <span>{shortRunId(runId)}</span>
        </p>
        <p className="dc-statement__lede">Fetching the latest snapshot from the worker.</p>
      </section>
    );
  }

  if (state.kind === "not_found") {
    return (
      <section className="dc-statement">
        <p className="dc-statement__eyebrow dc-statement__eyebrow--critical">
          <span>Not found</span>
          <span>{shortRunId(runId)}</span>
        </p>
        <h1 className="dc-statement__h1">Audit not found.</h1>
        <p className="dc-statement__lede">
          We couldn&rsquo;t find an audit with that id. If you just submitted
          one, the link in your email is the most reliable. Otherwise{" "}
          <Link href="/" className="dc-nav__link" style={{ color: "var(--dc-accent)" }}>
            run a new audit
          </Link>
          .
        </p>
      </section>
    );
  }

  if (state.kind === "error") {
    return (
      <section className="dc-statement" aria-busy="true">
        <p className="dc-statement__eyebrow dc-statement__eyebrow--neutral">
          <span><Spinner /> Retrying</span>
          <span>{shortRunId(runId)}</span>
        </p>
        <p className="dc-statement__lede">{state.message}</p>
      </section>
    );
  }

  const { snapshot } = state;

  if (snapshot.status === "pending" || snapshot.status === "running") {
    return (
      <section className="dc-statement" aria-busy="true">
        <p className="dc-statement__eyebrow">
          <span>{snapshot.status === "pending" ? "Queued" : "Scanning"}</span>
          <span>{shortRunId(runId)}</span>
          <span>{formatRelative(snapshot.createdAt)}</span>
        </p>
        <h1 className="dc-statement__h1">
          <Spinner /> Your Stripe Leak Audit is running.
        </h1>
        <p className="dc-statement__lede">
          Typical scan finishes in under 10 minutes. You can leave this tab
          open or close it &mdash; the PDF lands either way.
        </p>
        <p className="dc-statement__meta">
          We&rsquo;ll email a link to the branded PDF when the scan finishes.
        </p>
      </section>
    );
  }

  if (snapshot.status === "failed") {
    return (
      <section className="dc-statement">
        <p className="dc-statement__eyebrow dc-statement__eyebrow--critical">
          <span>Failed</span>
          <span>{shortRunId(runId)}</span>
          <span>{formatRelative(snapshot.createdAt)}</span>
        </p>
        <h1 className="dc-statement__h1">The scan didn&rsquo;t complete.</h1>
        <p className="dc-statement__lede">
          {snapshot.errorMessage ??
            "An unexpected error stopped the audit. We were notified."}
        </p>
        <div className="dc-statement__cta-row">
          <Link href="/" className="dc-btn">Try again →</Link>
          <span className="dc-statement__cta-meta">No charge. Free audit.</span>
        </div>
      </section>
    );
  }

  // Completed.
  const dollars = formatDollars(snapshot.totalLeakageCents);
  const findingsLabel =
    snapshot.findingsCount === 1 ? "finding" : "findings";

  return (
    <section className="dc-statement">
      <p className="dc-statement__eyebrow">
        <span>Complete</span>
        <span>{shortRunId(runId)}</span>
        <span>{formatRelative(snapshot.createdAt)}</span>
        <span>90&nbsp;day window</span>
      </p>

      <h1 className="dc-statement__h1">
        We found {snapshot.findingsCount} {findingsLabel}.
      </h1>

      <p className="dc-statement__stat">
        Estimated leakage{" "}
        <span className="dc-amount">{dollars}</span>
      </p>

      <p className="dc-statement__lede">
        Directional, severity-weighted. Methodology and the per-finding deep
        dives are in the PDF.
      </p>

      <div className="dc-statement__cta-row">
        {snapshot.hasPdf && snapshot.pdfDownloadUrl ? (
          <>
            <a
              href={snapshot.pdfDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dc-btn"
            >
              Download PDF →
            </a>
            {snapshot.emailedToUserAt !== null ? (
              <span className="dc-statement__cta-meta">
                Also sent to your inbox
              </span>
            ) : null}
          </>
        ) : snapshot.hasPdf ? (
          <span className="dc-statement__cta-meta">
            Your PDF is ready but the download link couldn&rsquo;t be minted
            this tick &mdash; refresh in a moment.
          </span>
        ) : (
          <span className="dc-statement__cta-meta">
            <Spinner /> Rendering PDF. We&rsquo;ll email the link when it&rsquo;s ready.
          </span>
        )}
      </div>

      {snapshot.partialErrors && snapshot.partialErrors.length > 0 ? (
        <details className="dc-statement__warn">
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

function Spinner(): React.ReactNode {
  return <span aria-hidden className="dc-spinner" />;
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return "just now";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
}
