"use client";

// Client island for the audit intake form. Lives inside <AuditModal>; the
// surrounding pricing card picks the price tier, which this form reflects via
// a segmented toggle:
//   · "key"  → $12.99, Stripe key only (5 detectors). CSV field is hidden.
//   · "data" → $20, key + a CSV of your own data (all 10 detectors). CSV is
//              required; submit is blocked until one is attached, with a
//              one-click switch down to the cheaper key-only tier.
//
// Submit flow (unchanged):
//   1. POST /api/audit/presign with {email, stripeKey, hasCsv}.
//   2. If CSV: client-side encrypt with sealed_box + PUT cipher direct to
//      the Supabase signed upload URL (bypasses Vercel's request body limit).
//   3. POST /api/audit with {intentToken}.
// Redirects to /audits/{auditRunId} (or Stripe Checkout) on 202.

import { useRef, useState } from "react";
import { encryptBytesBrowser } from "@/lib/crypto/sealed-box-browser";
import {
  AUDIT_PRICE_USD,
  AUDIT_CSV_PRICE_USD,
  DETECTOR_COUNT,
  MONITOR_TRIAL_CTA,
} from "@/lib/brand";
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
import { FaqAccordion, type FaqItem } from "@/components/dc/faq-accordion";

// Fine-print Q&A rendered as a collapsed accordion at the FOOT of the modal, so
// the key-safety reassurance and the read-only-key how-to no longer wedge in
// between the inputs. Static content → module scope. Key-safety copy leads with
// "read-only is Stripe-enforced, not us" and never claims we detect write
// scopes (Stripe's API can't expose them).
const KEY_FAQ: ReadonlyArray<FaqItem> = [
  {
    q: "Is the Stripe key safe?",
    a: (
      <p>
        Read-only is enforced by Stripe, <strong>not by us</strong>. A
        restricted key with read scopes can’t create charges, issue refunds, or
        delete anything, and you can revoke it in Stripe at any time, which
        kills access instantly.
      </p>
    ),
  },
  {
    q: "How do I create a read-only key? (30 sec)",
    a: (
      <ol className="dc-keyhelp__steps">
        <li>
          Open{" "}
          <a
            className="dc-keyhelp__link"
            href="https://dashboard.stripe.com/apikeys/create?name=Driftcheck%20Audit"
            target="_blank"
            rel="noopener noreferrer"
          >
            the Stripe restricted-key page
          </a>{" "}
          (pick Test or Live mode at the top).
        </li>
        <li>
          Set these to <strong>Read</strong>, everything else None: Customers,
          Subscriptions, Invoices, Charges, Events, Webhook endpoints, Prices,
          Products.
        </li>
        <li>
          Create the key, copy the <code>rk_…</code> value, and paste it above.
        </li>
      </ol>
    ),
  },
  {
    q: "What happens to my data?",
    a: (
      <p>
        Your Stripe key is encrypted before it reaches our worker. Delete the
        workspace anytime; everything is hard-purged within 7 days.
      </p>
    ),
  },
];

// CSV-tier only: how the uploaded customer list is used, including the AI
// column-mapping step. Appended to the FAQ when the $20 / monitor tier is
// active (key-only audits never touch a CSV). The "encrypted + purged" line is
// intentionally omitted here — "What happens to my data?" already covers it.
const CSV_FAQ_ITEM: FaqItem = {
  q: "How is my CSV used?",
  a: (
    <>
      <p>
        We match each row to Stripe by customer ID (or email) and compare what
        your records say against what Stripe is actually billing. That unlocks
        the five data-gated checks: ghost customers, plan and price drift,
        subscription-state and trial mismatches, and uncollected charges.
      </p>
      <p>
        If your column headers aren’t standard, we send just the headers and a
        small, PII-scrubbed sample of values to an AI model to suggest how they
        map to our fields. You review and confirm that mapping
        before the audit runs — nothing runs on a guess.
      </p>
    </>
  ),
};

const KEY_CSV_FAQ: ReadonlyArray<FaqItem> = [...KEY_FAQ, CSV_FAQ_ITEM];

/** Which paid audit the user is buying. Drives CSV visibility + price. */
export type AuditTier = "key" | "data";

/** Intake funnel. `"monitor_trial"` is the signed-in onboarding: key + CSV
 *  required, no tier toggle, email locked to the session, and submit defers the
 *  FREE first scan behind a card-required trial subscription instead of a
 *  one-time charge. */
export type IntakeMode = "audit" | "monitor_trial";

interface ErrorPayload {
  code: string;
  detail?: string;
}

// Staged loader labels track the real async steps so the button narrates what
// it's doing rather than spinning. Key-only audits skip straight to "queueing"
// (no CSV to encrypt/upload).
type SubmitPhase = "encrypting" | "uploading" | "queueing";

const SUBMIT_PHASE_LABEL: Record<SubmitPhase, string> = {
  encrypting: "Encrypting your CSV…",
  uploading: "Uploading securely…",
  queueing: "Queueing your audit…",
};

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting"; phase: SubmitPhase }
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

export function IntakeForm({
  initialTier = "key",
  bare = false,
  initialEmail = "",
  mode = "audit",
}: {
  /** Price tier the form opens on (the clicked pricing card). */
  initialTier?: AuditTier;
  /** Drop the form's own card chrome when the modal panel already supplies it. */
  bare?: boolean;
  /** Prefill the email field — e.g. the signed-in user's address when the
   *  audit is launched from /account. */
  initialEmail?: string;
  /** Intake funnel. `"monitor_trial"` locks the form to key+CSV, hides the tier
   *  toggle, locks the email to the signed-in session, and submits the
   *  card-required free-first-scan trial flow. */
  mode?: IntakeMode;
} = {}): React.ReactNode {
  const monitorTrial = mode === "monitor_trial";
  // Monitor-trial is always the full key+CSV baseline; ignore any passed tier.
  const [tier, setTier] = useState<AuditTier>(
    monitorTrial ? "data" : initialTier,
  );
  const [state, setState] = useState<SubmitState>({ kind: "idle" });
  // Live validity of the two always-required inputs, so the submit button is
  // disabled-by-default until they're filled — consistently across BOTH tiers
  // (the $20 tier additionally gates on the CSV below). Email seeds valid when
  // prefilled so the button isn't disabled on a launched-with-email audit.
  const [emailValid, setEmailValid] = useState(() =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(initialEmail),
  );
  const [keyValid, setKeyValid] = useState(false);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  // Drives the submit-button price label: rk_live_ pays before the scan runs,
  // rk_test_ is free, anything else (incl. empty) is neutral until they type.
  const [keyMode, setKeyMode] = useState<"unknown" | "test" | "live">(
    "unknown",
  );
  const [isDragging, setIsDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<MappingFlow>({ kind: "none" });
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Generation counter — a stale runMappingFlow (slow fetch from a file the
  // user has since replaced/removed) checks this before committing state.
  const mappingRunRef = useRef(0);

  const csvActive = tier === "data";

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
    // CSV gating only applies on the $20 (data) tier. The $12.99 tier ignores
    // any file still lingering in the input from a tier flip. The submit
    // button is already disabled in these states, but guard the Enter-key
    // submit path too.
    if (csvActive) {
      if (csvFileName === null) return;
      if (mapping.kind === "analyzing") return;
      if (
        mapping.kind === "active" &&
        missingRequiredFields(mapping.map).length > 0
      ) {
        return;
      }
    }
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const stripeKey = String(form.get("stripeKey") ?? "");
    const file = csvActive ? (fileInputRef.current?.files?.[0] ?? null) : null;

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

    setState({ kind: "submitting", phase: file ? "encrypting" : "queueing" });

    let presignRes: Response;
    try {
      presignRes = await fetch("/api/audit/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          stripeKey,
          hasCsv: !!file,
          ...(monitorTrial ? { flow: "monitor_trial" } : {}),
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
        setState({ kind: "submitting", phase: "uploading" });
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

    setState({ kind: "submitting", phase: "queueing" });

    let finalizeRes: Response;
    try {
      finalizeRes = await fetch("/api/audit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          intentToken: presign.intentToken,
          ...(csvActive && mapping.kind === "active"
            ? { mapping: mapping.map }
            : {}),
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
        | {
            auditRunId?: string;
            checkoutUrl?: string | null;
            redirectUrl?: string | null;
          }
        | null;
      // Already-subscribed monitor-trial intake: the server refused to mint a
      // second subscription and sent us to /account instead.
      if (body?.redirectUrl) {
        window.location.assign(body.redirectUrl);
        return;
      }
      // Live key (paid): finalize created the run but deferred the scan behind
      // payment — go straight to Stripe Checkout. Test-mode / allowlisted runs
      // fire immediately and land on the results page.
      if (body?.checkoutUrl) {
        window.location.assign(body.checkoutUrl);
        return;
      }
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
  const submitPhase: SubmitPhase =
    state.kind === "submitting" ? state.phase : "queueing";
  // $20 tier requires a CSV; until one is attached we block submit and offer a
  // one-click switch down to the $12.99 key-only audit.
  const csvMissing = csvActive && csvFileName === null;
  const mappingBusy = csvActive && mapping.kind === "analyzing";
  const mappingIncomplete =
    csvActive &&
    mapping.kind === "active" &&
    missingRequiredFields(mapping.map).length > 0;
  // Email + Stripe key are required in every tier, so the button starts
  // disabled and stays so until both are valid — same rule the $20 tier already
  // applied to its CSV, now applied uniformly.
  const requiredMissing = !emailValid || !keyValid;
  const submitDisabled =
    submitting ||
    requiredMissing ||
    csvMissing ||
    mappingBusy ||
    mappingIncomplete;

  // A live audit is paid: $20 for key + CSV (all 10 detectors), $12.99 from
  // the key alone. The price tracks the selected tier, not whether a file is
  // yet attached. Test-mode runs are free; before a key is typed, stay neutral.
  const submitLabel = monitorTrial
    ? MONITOR_TRIAL_CTA
    : keyMode === "live"
      ? csvActive
        ? `Pay $${AUDIT_CSV_PRICE_USD} & run my audit`
        : `Pay $${AUDIT_PRICE_USD.toFixed(2)} & run my audit`
      : keyMode === "test"
        ? "Run my free test audit"
        : "Run my Stripe audit";

  return (
    <form
      onSubmit={onSubmit}
      className={`dc-form${bare ? " dc-form--bare" : ""}`}
      autoComplete="off"
      noValidate
      aria-label="Audit intake"
    >
      {/* Price tier — which audit they're buying. Flipping to "key" hides the
          CSV field; "data" shows it and makes it required. Hidden in the
          monitor-trial flow, which is always the full key+CSV baseline. */}
      {monitorTrial ? null : (
        <div className="dc-tierseg" role="radiogroup" aria-label="Audit type">
          <button
            type="button"
            role="radio"
            aria-checked={tier === "key"}
            className={`dc-tierseg__opt${tier === "key" ? " is-active" : ""}`}
            onClick={() => setTier("key")}
            disabled={submitting}
          >
            <span className="dc-tierseg__dot" aria-hidden />
            <span className="dc-tierseg__main">
              <span className="dc-tierseg__price">
                ${AUDIT_PRICE_USD.toFixed(2)}
              </span>
              <span className="dc-tierseg__desc">Key only · 5 detectors</span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={tier === "data"}
            className={`dc-tierseg__opt${tier === "data" ? " is-active" : ""}`}
            onClick={() => setTier("data")}
            disabled={submitting}
          >
            <span className="dc-tierseg__dot" aria-hidden />
            <span className="dc-tierseg__main">
              <span className="dc-tierseg__price">${AUDIT_CSV_PRICE_USD}</span>
              <span className="dc-tierseg__desc">Key + CSV · {DETECTOR_COUNT} detectors</span>
            </span>
          </button>
        </div>
      )}

      {state.kind === "error" ? <ErrorBanner state={state} /> : null}

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="email">
          Email <span className="dc-field__opt dc-field__opt--req">required</span>
        </label>
        <div className="dc-field__row">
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
            defaultValue={initialEmail}
            readOnly={monitorTrial}
            disabled={submitting}
            onChange={(e) => setEmailValid(e.currentTarget.validity.valid)}
          />
          <FieldCheck on={emailValid} />
        </div>
        {monitorTrial ? (
          <p className="dc-help">
            Your signed-in account. Reports and nightly alerts go here.
          </p>
        ) : null}
      </div>

      <div className="dc-field">
        <label className="dc-field__lbl" htmlFor="stripeKey">
          Stripe restricted key (read-only scopes) <span className="dc-field__opt dc-field__opt--req">required</span>
        </label>
        <div className="dc-field__row">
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
            onChange={(e) => {
              const v = e.target.value;
              setKeyMode(
                v.startsWith("rk_live_")
                  ? "live"
                  : v.startsWith("rk_test_")
                    ? "test"
                    : "unknown",
              );
              setKeyValid(e.currentTarget.validity.valid);
            }}
          />
          <FieldCheck on={keyValid} />
        </div>
      </div>

      {/*
        The hidden <input ref={fileInputRef}> stays mounted in EVERY tier so
        the ref never goes stale. If you nest it inside the data-tier branch
        below, flipping tiers (or chosen→empty) unmounts the input, clears the
        ref, and the form submits with hasCsv=false even when a file was
        dropped. Both clickable surfaces use htmlFor="csv" to open it. On the
        key tier it's pulled out of the tab order and a11y tree.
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
        tabIndex={csvActive ? undefined : -1}
        aria-hidden={csvActive ? undefined : true}
      />

      {csvActive ? (
        <div className="dc-field">
          <label className="dc-field__lbl" htmlFor="csv">
            Your customer list{" "}
            <span className="dc-field__opt dc-field__opt--req">required</span>
          </label>
          <p className="dc-help dc-help--lead">
            Cross-checked against Stripe to unlock all {DETECTOR_COUNT}{" "}
            detectors.
          </p>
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
        </div>
      ) : null}

      <button
        type="submit"
        className={`dc-btn dc-btn--block dc-btn--submit${
          submitting ? " dc-btn--loading" : ""
        }${!submitDisabled ? " dc-btn--ready" : ""}`}
        disabled={submitDisabled}
      >
        {submitting ? (
          <span className="dc-btn__label">
            {SUBMIT_PHASE_LABEL[submitPhase]}
          </span>
        ) : (
          <>
            <span className="dc-btn__label">{submitLabel}</span>
          </>
        )}
        {/* Sweeping beam loader (reuses the results-page scan motif); only
            animates while submitting, replaces the generic spinner. */}
        <span className="dc-btn__beam" aria-hidden />
      </button>

      {/* Fine print moved out of the inputs and down here as a quiet, collapsed
          FAQ so the form stays clean. */}
      <div className="dc-form-faq">
        <p className="dc-form-faq__title">Good to know</p>
        <FaqAccordion
          items={csvActive ? KEY_CSV_FAQ : KEY_FAQ}
          initialOpen={[]}
        />
      </div>
    </form>
  );
}

/** Green "acknowledged" check that strokes in once a field validates. Green
 *  lives at the field level (per DESIGN.md it's an acknowledged-state color,
 *  never a CTA color). Mirrors the CSV dropzone's existing check. */
function FieldCheck({ on }: { on: boolean }): React.ReactNode {
  return (
    <span className={`dc-field__check${on ? " is-on" : ""}`} aria-hidden>
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 8.5l3.5 3.5L13 5" />
      </svg>
    </span>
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
