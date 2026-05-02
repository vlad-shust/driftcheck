"use client";

// Client island that polls /api/audit-runs/:id every 5s per spec §7.8 and
// renders pending / running / completed / failed state.

import { useEffect, useRef, useState } from "react";

const BRAND_COLOR = "#1E3A8A";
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
  // Refs so the interval callback always reads the latest values without
  // re-creating the interval on every render.
  const stateRef = useRef(state);
  stateRef.current = state;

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
      // Stop polling on terminal status — saves API calls on a tab the user
      // leaves open after completion.
      if (
        current.kind === "ok" &&
        (current.snapshot.status === "completed" ||
          current.snapshot.status === "failed")
      ) {
        clearInterval(handle);
        return;
      }
      if (current.kind === "not_found") {
        clearInterval(handle);
        return;
      }
      void tick();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(handle);
    };
  }, [runId]);

  return <StatusView state={state} />;
}

function StatusView({ state }: { state: FetchState }): React.ReactNode {
  if (state.kind === "loading") {
    return <Card><Spinner /> Loading audit status…</Card>;
  }
  if (state.kind === "not_found") {
    return (
      <Card>
        <h1 className="text-2xl font-semibold tracking-tight">
          Audit not found
        </h1>
        <p className="mt-3 text-slate-600">
          We couldn&rsquo;t find an audit with that id. If you just submitted
          one, the link in your email is the most reliable.{" "}
          <a href="/" className="text-slate-900 underline">
            Run a new audit.
          </a>
        </p>
      </Card>
    );
  }
  if (state.kind === "error") {
    return <Card><Spinner /> {state.message}</Card>;
  }

  const { snapshot } = state;
  if (snapshot.status === "pending" || snapshot.status === "running") {
    return (
      <Card>
        <p
          className="mb-2 text-xs font-semibold uppercase tracking-widest"
          style={{ color: BRAND_COLOR }}
        >
          {snapshot.status === "pending" ? "Queued" : "Scanning"}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          <Spinner /> Your Stripe Leak Audit is running.
        </h1>
        <p className="mt-4 text-slate-600">
          Typical scan finishes in under 10 minutes. You can leave this tab
          open or close it — the PDF lands either way.
        </p>
        <p className="mt-2 text-xs text-slate-500">
          Started {formatRelative(snapshot.createdAt)}.
        </p>
      </Card>
    );
  }

  if (snapshot.status === "failed") {
    return (
      <Card>
        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-rose-700">
          Failed
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          The scan didn&rsquo;t complete.
        </h1>
        <p className="mt-4 text-slate-600">
          {snapshot.errorMessage ??
            "An unexpected error stopped the audit. We were notified."}
        </p>
        <p className="mt-6">
          <a
            href="/"
            className="rounded-md px-4 py-2 text-sm font-medium text-white"
            style={{ backgroundColor: BRAND_COLOR }}
          >
            Try again
          </a>
        </p>
      </Card>
    );
  }

  // Completed.
  const dollars = (snapshot.totalLeakageCents / 100).toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

  return (
    <Card>
      <p
        className="mb-2 text-xs font-semibold uppercase tracking-widest"
        style={{ color: BRAND_COLOR }}
      >
        Complete
      </p>
      <h1 className="text-3xl font-semibold tracking-tight">
        We found {snapshot.findingsCount}{" "}
        {snapshot.findingsCount === 1 ? "finding" : "findings"}.
      </h1>
      <p className="mt-4 text-lg text-slate-700">
        Estimated leakage:{" "}
        <strong style={{ color: BRAND_COLOR }}>{dollars}</strong>{" "}
        <span className="text-sm text-slate-500">
          (directional, severity-weighted; methodology in PDF)
        </span>
      </p>

      <div className="mt-6 rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        {snapshot.hasPdf && snapshot.pdfDownloadUrl ? (
          <>
            <p className="flex flex-wrap items-center gap-3">
              <span>Your branded PDF is ready.</span>
              <a
                href={snapshot.pdfDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md px-3 py-1.5 text-sm font-medium text-white"
                style={{ backgroundColor: BRAND_COLOR }}
              >
                Download PDF
              </a>
            </p>
            {snapshot.emailedToUserAt !== null ? (
              <p className="mt-2 text-xs text-slate-500">
                Also sent to your inbox.
              </p>
            ) : null}
          </>
        ) : snapshot.hasPdf ? (
          <p>
            Your PDF is ready but the download link couldn&rsquo;t be minted
            this tick — refresh in a moment.
          </p>
        ) : (
          <p>
            Your PDF is being rendered and will arrive in your email shortly.
          </p>
        )}
      </div>

      {snapshot.partialErrors && snapshot.partialErrors.length > 0 ? (
        <details className="mt-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <summary className="cursor-pointer font-medium">
            Some inputs were unavailable during this scan ({" "}
            {snapshot.partialErrors.length})
          </summary>
          <ul className="mt-3 space-y-1">
            {snapshot.partialErrors.map((err, i) => (
              <li key={i} className="font-mono text-xs">
                {err}
              </li>
            ))}
          </ul>
          <p className="mt-3">
            Webhook delivery findings still ran; CSV-dependent detectors may
            have skipped.
          </p>
        </details>
      ) : null}
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }): React.ReactNode {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
      {children}
    </div>
  );
}

function Spinner(): React.ReactNode {
  return (
    <span
      aria-hidden
      className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700 align-middle"
    />
  );
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return "just now";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
}
