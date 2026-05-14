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

  function acceptDroppedFile(file: File): void {
    const isCsv =
      file.type === "text/csv" ||
      file.type === "application/vnd.ms-excel" ||
      /\.csv$/i.test(file.name);
    if (!isCsv) {
      setDropError("Only .csv files are accepted.");
      setCsvFileName(null);
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setDropError(
        `CSV is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(MAX_CSV_BYTES / 1024 / 1024).toFixed(0)} MB.`,
      );
      setCsvFileName(null);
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
          autoComplete="email"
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
          pattern="^rk_(live|test)_.+"
          placeholder="rk_live_•••"
          disabled={submitting}
        />
        <p className="dc-help">
          Required scopes (all read): customers, subscriptions, invoices,
          charges, events, webhook_endpoints, prices, products. We reject any
          key that includes a write scope.
        </p>
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="csv">App-DB CSV (optional)</label>
        <div
          className={`dc-attach${csvFileName ? " dc-attach--chosen" : ""}${
            isDragging ? " dc-attach--dragging" : ""
          }`}
          onDragEnter={onAttachDragOver}
          onDragOver={onAttachDragOver}
          onDragLeave={onAttachDragLeave}
          onDrop={onAttachDrop}
        >
          <label className="dc-attach__btn">
            {csvFileName ? (
              <>
                <span className="dc-attach__check" aria-hidden>✓</span>
                <span className="dc-attach__name">{csvFileName}</span>
              </>
            ) : (
              <>
                <span className="dc-attach__plus" aria-hidden>+</span>
                <span>{isDragging ? "Drop to attach" : "Attach or drop CSV"}</span>
              </>
            )}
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
          </label>
          {csvFileName ? (
            <div className="dc-attach__actions">
              <label className="dc-attach__action">
                change
                <input
                  className="dc-file__input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) acceptDroppedFile(f);
                  }}
                  disabled={submitting}
                />
              </label>
              <span className="dc-attach__sep" aria-hidden>·</span>
              <button
                type="button"
                className="dc-attach__action"
                onClick={clearFile}
                disabled={submitting}
              >
                remove
              </button>
            </div>
          ) : dropError ? (
            <p className="dc-attach__hint dc-attach__hint--err">{dropError}</p>
          ) : (
            <p className="dc-attach__hint">
              Drop a .csv here, or browse. Webhook + silent-fail still run without it.
            </p>
          )}
        </div>
        <p className="dc-help">
          Columns:{" "}
          <code>
            external_customer_id, email, plan_code, status, current_period_end,
            created_at
          </code>
          . Without it we still surface webhook delivery and silent-fail
          findings.
        </p>
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="source">How did you find us? (optional)</label>
        <input
          className="dc-input dc-input--text"
          id="source"
          name="source"
          type="text"
          placeholder="e.g. r/stripe, Hacker News, a friend"
          disabled={submitting}
        />
      </div>

      <button
        type="submit"
        className="dc-btn dc-btn--block"
        disabled={submitting}
      >
        {submitting
          ? "Queueing your audit…"
          : "Run my free Stripe Leak Audit →"}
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
