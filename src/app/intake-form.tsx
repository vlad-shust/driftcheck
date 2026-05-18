"use client";

// Client island for the audit intake form. Two-phase flow:
//   1. POST /api/audit/presign with {email, stripeKey, source?, hasCsv}.
//   2. If CSV: client-side encrypt with sealed_box + PUT cipher direct to
//      the Supabase signed upload URL (bypasses Vercel's request body limit).
//   3. POST /api/audit with {intentToken}.
// Redirects to /audits/{auditRunId} on 202.

import { useRef, useState } from "react";
import { encryptBytesBrowser } from "@/lib/crypto/sealed-box-browser";
import { MAX_CSV_BYTES } from "@/lib/csv/parser";

interface ErrorPayload {
  code: string;
  detail?: string;
}

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; error: ErrorPayload; status: number };

interface SignedUpload {
  url: string;
  path: string;
  token: string | null;
  local: boolean;
}

interface PresignResponse {
  ok: true;
  intentToken: string;
  libsodiumPublicKey: string;
  signedUpload: SignedUpload | null;
  csvBlobRef: string | null;
}

export function IntakeForm(): React.ReactNode {
  const [state, setState] = useState<SubmitState>({ kind: "idle" });
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function clearFile(): void {
    if (fileInputRef.current) fileInputRef.current.value = "";
    setCsvFileName(null);
    setDropError(null);
  }

  function raiseDropError(code: string, detail: string): void {
    setDropError(detail);
    setCsvFileName(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    // Mirror to the global ErrorBanner so the failure is impossible to miss
    // even if the user is scrolled past the drop zone.
    setState({ kind: "error", status: 413, error: { code, detail } });
  }

  function acceptDroppedFile(file: File): void {
    const isCsv =
      file.type === "text/csv" ||
      file.type === "application/vnd.ms-excel" ||
      /\.csv$/i.test(file.name);
    if (!isCsv) {
      raiseDropError(
        "csv_malformed",
        `That looks like a ${file.type || "non-CSV"} file. Only .csv is accepted.`,
      );
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      raiseDropError(
        "csv_too_large",
        `CSV is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(MAX_CSV_BYTES / 1024 / 1024).toFixed(0)} MB. Trim rows or split the file and re-upload.`,
      );
      return;
    }
    // Mirror the dropped file into the hidden <input type="file"> so the
    // existing onSubmit flow (which reads from fileInputRef) picks it up.
    if (fileInputRef.current) {
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInputRef.current.files = dt.files;
    }
    setCsvFileName(file.name);
    setDropError(null);
    // Clear any previous global error since we now have a valid file.
    if (state.kind === "error") setState({ kind: "idle" });
  }

  function onAttachDragOver(e: React.DragEvent<HTMLDivElement>): void {
    if (state.kind === "submitting") return;
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!isDragging) setIsDragging(true);
  }
  function onAttachDragLeave(e: React.DragEvent<HTMLDivElement>): void {
    // Only clear when leaving the drop zone itself, not a child.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }
  function onAttachDrop(e: React.DragEvent<HTMLDivElement>): void {
    e.preventDefault();
    setIsDragging(false);
    if (state.kind === "submitting") return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    acceptDroppedFile(file);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const stripeKey = String(form.get("stripeKey") ?? "");
    const sourceField = form.get("source");
    const source =
      typeof sourceField === "string" && sourceField.trim() !== ""
        ? sourceField
        : undefined;
    const file = fileInputRef.current?.files?.[0] ?? null;

    if (file && file.size > MAX_CSV_BYTES) {
      setState({
        kind: "error",
        status: 413,
        error: {
          code: "csv_too_large",
          detail: `CSV is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(MAX_CSV_BYTES / 1024 / 1024).toFixed(0)} MB.`,
        },
      });
      return;
    }

    setState({ kind: "submitting" });

    let presignRes: Response;
    try {
      presignRes = await fetch("/api/audit/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          stripeKey,
          ...(source !== undefined ? { source } : {}),
          hasCsv: !!file,
        }),
      });
    } catch (err) {
      setState({
        kind: "error",
        status: 0,
        error: {
          code: "network",
          detail:
            err instanceof Error
              ? err.message
              : "Network error. Check your connection and try again.",
        },
      });
      return;
    }

    if (!presignRes.ok) {
      const body = (await presignRes.json().catch(() => null)) as
        | { error?: ErrorPayload }
        | null;
      setState({
        kind: "error",
        status: presignRes.status,
        error: body?.error ?? {
          code: "unknown",
          detail: `HTTP ${presignRes.status}`,
        },
      });
      return;
    }
    const presign = (await presignRes.json()) as PresignResponse;

    if (file && presign.signedUpload) {
      try {
        const plaintext = new Uint8Array(await file.arrayBuffer());
        const cipher = await encryptBytesBrowser(
          plaintext,
          presign.libsodiumPublicKey,
        );
        const blob = new Blob([new Uint8Array(cipher)], {
          type: "application/octet-stream",
        });
        const putRes = await fetch(presign.signedUpload.url, {
          method: presign.signedUpload.local ? "POST" : "PUT",
          body: blob,
        });
        if (!putRes.ok) {
          setState({
            kind: "error",
            status: putRes.status,
            error: {
              code: putRes.status === 413 ? "csv_too_large" : "network",
              detail:
                putRes.status === 413
                  ? "CSV upload was rejected as too large."
                  : `Upload failed (HTTP ${putRes.status}).`,
            },
          });
          return;
        }
      } catch (err) {
        setState({
          kind: "error",
          status: 0,
          error: {
            code: "network",
            detail:
              err instanceof Error
                ? err.message
                : "Failed to encrypt/upload the CSV.",
          },
        });
        return;
      }
    }

    let finalizeRes: Response;
    try {
      finalizeRes = await fetch("/api/audit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intentToken: presign.intentToken }),
      });
    } catch (err) {
      setState({
        kind: "error",
        status: 0,
        error: {
          code: "network",
          detail:
            err instanceof Error
              ? err.message
              : "Network error. Check your connection and try again.",
        },
      });
      return;
    }

    if (finalizeRes.status === 202) {
      const body = (await finalizeRes.json().catch(() => null)) as
        | { auditRunId?: string }
        | null;
      if (body?.auditRunId) {
        window.location.assign(`/audits/${body.auditRunId}`);
        return;
      }
      setState({
        kind: "error",
        status: 202,
        error: {
          code: "accepted_no_id",
          detail:
            "Audit accepted but the link is unavailable. Check your inbox in a few minutes — your PDF will arrive there.",
        },
      });
      return;
    }

    const body = (await finalizeRes.json().catch(() => null)) as
      | { error?: ErrorPayload }
      | null;
    setState({
      kind: "error",
      status: finalizeRes.status,
      error: body?.error ?? {
        code: "unknown",
        detail: `HTTP ${finalizeRes.status}`,
      },
    });
  }

  const submitting = state.kind === "submitting";

  return (
    <form onSubmit={onSubmit} className="dc-form" autoComplete="off" noValidate aria-label="Audit intake">
      {state.kind === "error" ? <ErrorBanner state={state} /> : null}

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="email">Email</label>
        <input
          className="dc-input"
          id="email"
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          inputMode="email"
          spellCheck={false}
          placeholder="founder@yourcompany.com"
          disabled={submitting}
        />
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="stripeKey">
          Stripe restricted key (read-only scopes)
        </label>
        <input
          className="dc-input"
          id="stripeKey"
          name="stripeKey"
          type="password"
          required
          maxLength={256}
          pattern="^rk_(live|test)_.+"
          placeholder="rk_live_•••"
          autoComplete="off"
          spellCheck={false}
          disabled={submitting}
        />
        <p className="dc-help">
          Required scopes (all read): customers, subscriptions, invoices,
          charges, events, webhook_endpoints, prices, products. We reject any
          key that includes a write scope.
        </p>
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="csv">
          Add your app database — optional, unlocks 5 more checks
        </label>
        <p className="dc-help dc-help--lead">
          Leave this blank and the audit still runs on D1 + D2 (stuck-event
          silent failures and webhook delivery health). Attach a CSV to also
          check ghost customers, subscription state, plan / price, dunning,
          and trial / period drift against your own DB.
        </p>
        {/*
          The hidden <input ref={fileInputRef}> stays mounted across empty
          and chosen states. If you nest it inside one branch of the
          conditional below, switching states unmounts the input, clears
          the ref, and the form submits with hasCsv=false even when the
          user just dropped a file. Both clickable surfaces use
          htmlFor="csv" to open the same input.
        */}
        <input
          ref={fileInputRef}
          className="dc-file__input"
          id="csv"
          name="csv"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) {
              setCsvFileName(null);
              setDropError(null);
              return;
            }
            acceptDroppedFile(f);
          }}
          disabled={submitting}
        />
        <div
          className={`dc-dropzone${csvFileName ? " dc-dropzone--chosen" : ""}${
            isDragging ? " dc-dropzone--dragging" : ""
          }${dropError ? " dc-dropzone--error" : ""}`}
          onDragEnter={onAttachDragOver}
          onDragOver={onAttachDragOver}
          onDragLeave={onAttachDragLeave}
          onDrop={onAttachDrop}
        >
          {csvFileName ? (
            <div className="dc-dropzone__chosen">
              <span className="dc-dropzone__check" aria-hidden>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 8.5l3.5 3.5L13 5" />
                </svg>
              </span>
              <span className="dc-dropzone__name" title={csvFileName}>{csvFileName}</span>
              <span className="dc-dropzone__actions">
                <label className="dc-dropzone__action" htmlFor="csv">
                  change
                </label>
                <span className="dc-dropzone__sep" aria-hidden>·</span>
                <button
                  type="button"
                  className="dc-dropzone__action"
                  onClick={clearFile}
                  disabled={submitting}
                >
                  remove
                </button>
              </span>
            </div>
          ) : (
            <label className="dc-dropzone__empty" htmlFor="csv">
              <span className="dc-dropzone__icon" aria-hidden>
                <svg viewBox="0 0 32 24" width="32" height="24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 18a5 5 0 0 0 1-9.9A7 7 0 0 0 9 9.5 4.5 4.5 0 0 0 9.5 18" />
                  <path d="M16 10v9" />
                  <path d="M12.5 13.5L16 10l3.5 3.5" />
                </svg>
              </span>
              <span className="dc-dropzone__heading">
                {isDragging ? "Drop to attach" : "Drop a CSV here"}
              </span>
              <span className="dc-dropzone__sub">
                {isDragging ? "Release to upload" : "or click to browse · 10 MB max"}
              </span>
            </label>
          )}
          {dropError ? (
            <div className="dc-dropzone__alert" role="alert" aria-live="assertive">
              <span className="dc-dropzone__alert-icon" aria-hidden>!</span>
              <span>{dropError}</span>
            </div>
          ) : null}
        </div>
        <details className="dc-help dc-help--details">
          <summary>What columns should the CSV have?</summary>
          <p>
            We expect these headers exactly:{" "}
            <code>
              external_customer_id, email, plan_code, status,
              current_period_end, created_at
            </code>
            . If your DB uses different names (<code>user_id</code>,{" "}
            <code>tier</code>, <code>subscribed</code>, …) rename the columns
            in your export, or skip the upload — the audit still runs on the
            Stripe-only detectors.
          </p>
        </details>
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="source">How did you find us? (optional)</label>
        <input
          className="dc-input dc-input--text"
          id="source"
          name="source"
          type="text"
          maxLength={200}
          placeholder="e.g. r/stripe, Hacker News, a friend"
          disabled={submitting}
        />
      </div>

      <button
        type="submit"
        className="dc-btn dc-btn--block"
        disabled={submitting}
      >
        {submitting ? (
          <>
            <span aria-hidden className="dc-spinner dc-spinner--on-accent" />
            <span>Queueing your audit…</span>
          </>
        ) : (
          "Run my free Stripe Leak Audit →"
        )}
      </button>
      <p className="dc-form-foot">
        We never see card data. The key never leaves our worker unencrypted.
        You can delete the workspace from your dashboard at any time (7-day
        hard purge).
      </p>
    </form>
  );
}

function ErrorBanner({
  state,
}: {
  state: { kind: "error"; error: ErrorPayload; status: number };
}): React.ReactNode {
  const { headline, body } = mapError(state.error, state.status);
  return (
    <div role="alert" className="dc-error">
      <p className="dc-error__h">{headline}</p>
      <p>{body}</p>
    </div>
  );
}

function mapError(
  error: ErrorPayload,
  status: number,
): { headline: string; body: string } {
  // Empty-string detail is treated as missing — the API uses "" to mean
  // "no extra context" on probe failures, and falling through to it
  // produces an empty paragraph in the banner.
  const detail =
    typeof error.detail === "string" && error.detail.trim() !== ""
      ? error.detail
      : undefined;

  switch (error.code) {
    case "rate_limit":
      return {
        headline: "Slow down a moment.",
        body:
          detail ??
          "Too many submissions from this IP or email. Try again in an hour.",
      };
    case "csv_too_large":
      return {
        headline: "CSV is too large.",
        body:
          detail ??
          "We accept up to 10 MB. Larger datasets are part of our deeper-audit upsell — contact us.",
      };
    case "csv_malformed":
      return {
        headline: "CSV had errors.",
        body:
          detail ??
          "More than 5% of rows failed validation. Check the column list and try again.",
      };
    case "validation":
      return {
        headline: "Please check the form.",
        body: detail ?? "Email and Stripe key are required.",
      };
    case "write_scope":
    case "write_scope_detected":
      return {
        headline: "That key has write scopes.",
        body: "We only accept read-only restricted keys. Create a new key in your Stripe dashboard with read-only scopes for customers, subscriptions, invoices, charges, events, webhook_endpoints, prices, and products.",
      };
    case "auth_failed":
    case "invalid_key":
    case "unauthorized":
      return {
        headline: "Stripe rejected the key.",
        body:
          detail ??
          "Stripe didn't accept that key. Double-check it (or create a fresh restricted key with read-only scopes).",
      };
    case "stripe_error":
      return {
        headline: "Stripe didn't respond.",
        body: "Try again in a minute. If it keeps happening, ping us.",
      };
    case "not_configured":
      return {
        headline: "Service not configured.",
        body:
          detail ??
          "Our setup isn't complete on this environment. Reach out and we'll fix it.",
      };
    case "bad_form":
      return {
        headline: "Form submission was malformed.",
        body: "Refresh the page and try again.",
      };
    case "network":
      return {
        headline: "Network error.",
        body: detail ?? "Check your connection and try again.",
      };
    case "accepted_no_id":
      return {
        headline: "Audit accepted — link unavailable.",
        body:
          detail ??
          "Your audit is queued, but we couldn't return a tracking link. The PDF will still arrive in your inbox.",
      };
    default:
      return {
        headline: status >= 500 ? "Something went wrong on our side." : "Couldn't process that submission.",
        body: detail ?? "Try again, or contact us if it keeps happening.",
      };
  }
}
