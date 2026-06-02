"use client";

// Client island for the audit intake form. Two-phase flow:
//   1. POST /api/audit/presign with {email, stripeKey, source?, hasCsv}.
//   2. If CSV: client-side encrypt with sealed_box + PUT cipher direct to
//      the Supabase signed upload URL (bypasses Vercel's request body limit).
//   3. POST /api/audit with {intentToken}.
// Redirects to /audits/{auditRunId} on 202.

import { useRef, useState } from "react";
import {
  KEY_WALKTHROUGH_VIDEO_URL,
  KEY_WALKTHROUGH_POSTER_URL,
  KEY_WALKTHROUGH_CAPTION,
} from "@/lib/brand";
import { encryptBytesBrowser } from "@/lib/crypto/sealed-box-browser";
import { MAX_CSV_BYTES } from "@/lib/csv/parser";
import { probeCsvFile } from "@/lib/csv/probe";
import { scrubSamples } from "@/lib/csv/scrub-samples";
import {
  REQUIRED_CANONICAL_FIELDS,
  type ColumnMapping,
} from "@/lib/csv/canonical-fields";
import type { CsvProbe } from "@/lib/csv/probe.types";
import type { MappingSuggestion } from "@/lib/csv/suggest-mapping";
import {
  IntakeMappingTable,
  deriveInitialMapping,
  missingRequiredFields,
} from "./intake-mapping-table";

interface ErrorPayload {
  code: string;
  detail?: string;
}

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; error: ErrorPayload; status: number };

// Column-mapping flow, driven by the attached CSV. "none" covers both no
// file and a file whose headers are already canonical (no mapping needed).
type MappingFlow =
  | { kind: "none" }
  | { kind: "analyzing" }
  | {
      kind: "active";
      probe: CsvProbe;
      suggestions: MappingSuggestion[] | null;
      aiNote: string | null;
      map: ColumnMapping;
    };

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
  const [mapping, setMapping] = useState<MappingFlow>({ kind: "none" });
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Generation counter — a stale runMappingFlow (slow fetch from a file the
  // user has since replaced/removed) checks this before committing state.
  const mappingRunRef = useRef(0);

  function clearFile(): void {
    if (fileInputRef.current) fileInputRef.current.value = "";
    setCsvFileName(null);
    setDropError(null);
    mappingRunRef.current++;
    setMapping({ kind: "none" });
  }

  /**
   * Probe the attached CSV; if its headers aren't already canonical, ask the
   * AI for a column mapping and surface the confirmation table. Best-effort —
   * any failure degrades to manual mapping rather than blocking intake.
   */
  async function runMappingFlow(file: File): Promise<void> {
    const runId = ++mappingRunRef.current;
    setMapping({ kind: "analyzing" });

    let probe: CsvProbe;
    try {
      probe = await probeCsvFile(file);
    } catch {
      if (mappingRunRef.current === runId) setMapping({ kind: "none" });
      return;
    }
    if (mappingRunRef.current !== runId) return;

    const lowered = probe.headers.map((h) => h.toLowerCase());
    const alreadyCanonical = REQUIRED_CANONICAL_FIELDS.every((f) =>
      lowered.includes(f),
    );
    if (alreadyCanonical) {
      setMapping({ kind: "none" });
      return;
    }

    let suggestions: MappingSuggestion[] | null = null;
    let aiNote: string | null = null;
    try {
      const res = await fetch("/api/intake/suggest-mapping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          headers: probe.headers,
          samples: scrubSamples(probe.samples),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          suggestions: MappingSuggestion[];
        };
        suggestions = data.suggestions;
      } else if (res.status === 503) {
        aiNote =
          "Automatic mapping is unavailable right now — map your columns manually below.";
      } else {
        aiNote =
          "We couldn't suggest a mapping automatically — map your columns manually below.";
      }
    } catch {
      aiNote =
        "We couldn't reach the mapping service — map your columns manually below.";
    }
    if (mappingRunRef.current !== runId) return;

    setMapping({
      kind: "active",
      probe,
      suggestions,
      aiNote,
      map: suggestions ? deriveInitialMapping(suggestions) : {},
    });
  }

  function raiseDropError(code: string, detail: string): void {
    setDropError(detail);
    setCsvFileName(null);
    mappingRunRef.current++;
    setMapping({ kind: "none" });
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
    void runMappingFlow(file);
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
    // Defensive: the submit button is already disabled in these states, but
    // guard here too in case of an Enter-key submit path.
    if (mapping.kind === "analyzing") return;
    if (
      mapping.kind === "active" &&
      missingRequiredFields(mapping.map).length > 0
    ) {
      return;
    }
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const stripeKey = String(form.get("stripeKey") ?? "");
    const file = fileInputRef.current?.files?.[0] ?? null;

    // Email is required (the PDF + any later re-run receipt go here). The input
    // has `required`, but guard the Enter-key submit path too.
    if (email.trim() === "") {
      setState({
        kind: "error",
        status: 422,
        error: {
          code: "email_required",
          detail: "Enter your email so we can send you the PDF report.",
        },
      });
      return;
    }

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
        | { error?: ErrorPayload; priorAuditRunId?: string }
        | null;
      // Free-audit gate: this Stripe account already has a completed live
      // audit. Not a retryable error — route the founder to their existing
      // report, where the paid re-run / monitor CTAs live, rather than
      // dead-ending on a generic error banner.
      if (
        presignRes.status === 409 &&
        body?.error?.code === "free_audit_used" &&
        body.priorAuditRunId
      ) {
        window.location.assign(`/audits/${body.priorAuditRunId}?free_used=1`);
        return;
      }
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
        body: JSON.stringify({
          intentToken: presign.intentToken,
          ...(mapping.kind === "active" ? { mapping: mapping.map } : {}),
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
  const mappingBusy = mapping.kind === "analyzing";
  const mappingIncomplete =
    mapping.kind === "active" &&
    missingRequiredFields(mapping.map).length > 0;
  const submitDisabled = submitting || mappingBusy || mappingIncomplete;

  return (
    <form onSubmit={onSubmit} className="dc-form" autoComplete="off" noValidate aria-label="Audit intake">
      {state.kind === "error" ? <ErrorBanner state={state} /> : null}

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="email">
          Email <span className="dc-field__opt dc-field__opt--req">required</span>
        </label>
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
        <p className="dc-help">
          We&rsquo;ll email you the PDF report — and the receipt if you re-run
          later. Your results also appear right here on the page.
        </p>
      </div>

      <div className="dc-field">
        {/* Safety panel — the trust moment, right at the point of paste. The
            guarantee is Stripe's, not ours: a read-only scope can't write. */}
        <div className="dc-keytrust">
          <p className="dc-keytrust__eyebrow">
            Access · read-only, enforced by Stripe
          </p>
          <p className="dc-keytrust__lede">
            Stripe blocks every write at the API level — <strong>not us</strong>.
            A read-only key can’t move a cent.
          </p>
          <ul className="dc-keytrust__list">
            <li>
              <span className="dc-keytrust__k">Can’t write</span>
              <span className="dc-keytrust__v">No charges, refunds, or deletes.</span>
            </li>
            <li>
              <span className="dc-keytrust__k">Encrypted</span>
              <span className="dc-keytrust__v">Sealed on arrival; only our worker opens it.</span>
            </li>
            <li>
              <span className="dc-keytrust__k">Revocable</span>
              <span className="dc-keytrust__v">Roll it in Stripe anytime — access dies instantly.</span>
            </li>
            <li>
              <span className="dc-keytrust__k">Purged</span>
              <span className="dc-keytrust__v">Delete the workspace anytime; 7-day hard purge.</span>
            </li>
          </ul>
        </div>

        <label className="dc-field__lbl" htmlFor="stripeKey">
          Stripe restricted key (read-only scopes) <span className="dc-field__opt dc-field__opt--req">required</span>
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
          Set these eight scopes to <strong>Read</strong>, everything else None:
          Customers, Subscriptions, Invoices, Charges, Events, Webhook
          endpoints, Prices, Products.
        </p>

        <details className="dc-keyhelp">
          <summary className="dc-keyhelp__summary">
            How to create a read-only key — about 30 seconds
          </summary>
          {KEY_WALKTHROUGH_VIDEO_URL ? (
            <figure className="dc-keyhelp__video">
              <video
                controls
                preload="metadata"
                playsInline
                {...(KEY_WALKTHROUGH_POSTER_URL
                  ? { poster: KEY_WALKTHROUGH_POSTER_URL }
                  : {})}
              >
                <source src={KEY_WALKTHROUGH_VIDEO_URL} type="video/mp4" />
              </video>
              <figcaption className="dc-keyhelp__video-cap">
                {KEY_WALKTHROUGH_CAPTION}
              </figcaption>
            </figure>
          ) : null}
          <ol className="dc-keyhelp__steps">
            <li>
              Open{" "}
              <a
                className="dc-keyhelp__link"
                href="https://dashboard.stripe.com/apikeys/create?name=Driftcheck%20Audit"
                target="_blank"
                rel="noopener noreferrer"
              >
                Stripe → Create restricted key ↗
              </a>{" "}
              (pick Test or Live mode at the top).
            </li>
            <li>
              Set the scopes above to <strong>Read</strong>.
            </li>
            <li>
              Create the key, copy the <code>rk_…</code> value, and paste it
              above.
            </li>
          </ol>
        </details>
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="csv">
          Add your customer list — <span className="dc-field__hl">optional</span>, unlocks 5 more checks
        </label>
        <p className="dc-help dc-help--lead">
          Leave this blank and we still check your Stripe account on its own.
          Add a simple export of your customer list (a CSV) and we can also
          spot customers you&rsquo;re still paying for in Stripe but no longer
          have, wrong or missing charges, and plans that don&rsquo;t match what
          they should — by comparing the two sides.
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
        {mapping.kind === "analyzing" ? (
          <p className="dc-mapping__pending">
            <span aria-hidden className="dc-spinner" />
            <span>Analyzing your file…</span>
          </p>
        ) : null}
        {mapping.kind === "active" ? (
          <IntakeMappingTable
            probe={mapping.probe}
            suggestions={mapping.suggestions}
            aiNote={mapping.aiNote}
            mapping={mapping.map}
            disabled={submitting}
            onChange={(map) =>
              setMapping((prev) =>
                prev.kind === "active" ? { ...prev, map } : prev,
              )
            }
          />
        ) : null}
        <details className="dc-help dc-help--details">
          <summary>What columns should the CSV have?</summary>
          <p>
            Whatever you&apos;ve got — AI maps your headers automatically for
            you to confirm, so there&apos;s no renaming. Our ideal set is{" "}
            <code>
              external_customer_id, email, plan_code, status,
              current_period_end, created_at
            </code>
            , but names like <code>user_id</code> or <code>tier</code> work
            just as well. Or skip the CSV entirely — the audit still runs on the
            Stripe-only detectors.
          </p>
        </details>
      </div>

      <button
        type="submit"
        className="dc-btn dc-btn--block"
        disabled={submitDisabled}
      >
        {submitting ? (
          <>
            <span aria-hidden className="dc-spinner dc-spinner--on-accent" />
            <span>Queueing your audit…</span>
          </>
        ) : (
          <>
            Run my Stripe Leak Audit
            <span className="dc-btn__arrow" aria-hidden>
              →
            </span>
          </>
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
    case "forbidden":
    case "write_scope":
    case "write_scope_detected":
      return {
        headline: "That key is missing a read scope.",
        body: "Driftcheck only reads. Open the key in your Stripe dashboard and switch these to Read: Customers, Subscriptions, Invoices, Charges, Events, Webhook endpoints, Prices, and Products.",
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
    case "free_audit_used":
      // Fallback only — the success path redirects to the prior report (which
      // carries the paid re-run / monitor CTAs). This banner shows only if the
      // server omitted priorAuditRunId.
      return {
        headline: "You've already run your free live audit.",
        body: "Open your existing report to re-run it ($12.99) or start continuous monitoring.",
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
