"use client";

// Landing-page audit modal. The intake form (Stripe key + optional CSV) lives
// in a dialog opened from the pricing cards — there is no inline intake
// section anymore. A pricing card dispatches a window event; this island,
// mounted once on the page, listens and opens the dialog at the chosen price
// tier ($12.99 key-only or $20 key+CSV).
//
// Decoupled via a CustomEvent (not React context) so the server-rendered
// pricing cards stay server components and only the thin <AuditTrigger>
// wrapper is a client island.

import { useCallback, useEffect, useRef, useState } from "react";
import { IntakeForm, type AuditTier, type IntakeMode } from "./intake-form";
import {
  MONITOR_TRIAL_CANCELED,
  MONITOR_TRIAL_HEADLINE,
  MONITOR_TRIAL_SUBHEAD,
} from "@/lib/brand";
import { useSessionEmail } from "@/components/dc/use-session-email";

const OPEN_EVENT = "dc:audit-open";

/** One-off notice surfaced at the top of the modal body. */
type ModalNotice = "payment_canceled" | "monitor_trial_canceled";

interface OpenDetail {
  tier: AuditTier;
  notice?: ModalNotice;
  email?: string;
  /** Intake funnel for this open. Defaults to the ordinary paid audit. */
  mode?: IntakeMode;
}

/** Open the audit modal at a given price tier from any client surface. */
export function openAuditModal(
  tier: AuditTier,
  notice?: ModalNotice,
  email?: string,
  mode?: IntakeMode,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenDetail>(OPEN_EVENT, {
      detail: {
        tier,
        ...(notice ? { notice } : {}),
        ...(email ? { email } : {}),
        ...(mode ? { mode } : {}),
      },
    }),
  );
}

/**
 * Clickable surface that opens the audit modal. Rendered as a `role="button"`
 * element rather than a native <button> so a pricing card's rich content
 * (headings, lists) stays valid markup — a <button> may not contain flow
 * content. Keyboard support (Enter / Space) is wired explicitly.
 */
export function AuditTrigger({
  tier,
  className,
  ariaLabel,
  notice,
  email,
  mode,
  href,
  children,
}: {
  tier: AuditTier;
  className?: string;
  ariaLabel?: string;
  /** One-off banner shown atop the modal body when opened from this surface. */
  notice?: ModalNotice;
  /** Prefill the intake email — e.g. the signed-in user launching from /account. */
  email?: string;
  /** Intake funnel to open in. Defaults to the ordinary paid audit. */
  mode?: IntakeMode;
  /** When set, the surface NAVIGATES here instead of opening the modal — used
   *  for the logged-out monitor card, which must sign the user in first. Kept a
   *  `role="button"` div (not an `<a>`) because the card body holds flow content
   *  (`<h3>`, `<ul>`) that isn't valid inside an anchor. */
  href?: string;
  children: React.ReactNode;
}): React.ReactNode {
  function activate(): void {
    if (href) {
      window.location.assign(href);
      return;
    }
    openAuditModal(tier, notice, email, mode);
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={className}
      aria-label={ariaLabel}
      aria-haspopup={href ? undefined : "dialog"}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      }}
    >
      {children}
    </div>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The dialog itself. Mount once near the page root. */
export function AuditModal(): React.ReactNode {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState<AuditTier>("key");
  // Bumped on each open so the form remounts fresh (clears a prior session's
  // typed key/email and resets to the just-clicked tier).
  const [openSeq, setOpenSeq] = useState(0);
  const [notice, setNotice] = useState<ModalNotice | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [mode, setMode] = useState<IntakeMode>("audit");
  // Signed-in email, fetched client-side so the page can stay statically
  // rendered. `undefined` while loading, `null` logged out, else the email.
  const sessionEmail = useSessionEmail();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  // Listen for open requests dispatched by <AuditTrigger>.
  useEffect(() => {
    function onOpen(e: Event): void {
      const detail = (e as CustomEvent<OpenDetail>).detail;
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setTier(detail?.tier === "data" ? "data" : "key");
      setNotice(detail?.notice ?? null);
      setEmail(detail?.email ?? null);
      setMode(detail?.mode === "monitor_trial" ? "monitor_trial" : "audit");
      setOpenSeq((n) => n + 1);
      setOpen(true);
    }
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  // Returning signed-in from /signin?next=/?start=monitor (or bouncing off a
  // canceled trial checkout, /?monitor_trial_canceled=1): once the session
  // resolves, strip the param (so a refresh / Back can't reopen or loop) and,
  // if signed in, open the monitor-trial modal with the email prefilled.
  // Mirrors the payment_canceled effect below. Waits for sessionEmail to
  // resolve (undefined = still loading) so a statically rendered page, which
  // has no server-known user, still opens the modal after sign-in.
  useEffect(() => {
    if (sessionEmail === undefined) return;
    const params = new URLSearchParams(window.location.search);
    const startMonitor = params.get("start") === "monitor";
    const trialCanceled = params.get("monitor_trial_canceled") === "1";
    if (!startMonitor && !trialCanceled) return;
    // Always strip the params first so a refresh / Back can't reopen or loop.
    params.delete("start");
    params.delete("monitor_trial_canceled");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
    // No session email → nothing to bind, and the trial form locks the email
    // field read-only (so an empty one can never be filled → dead modal). This
    // covers BOTH ?start=monitor (hand-typed while logged out) and a
    // ?monitor_trial_canceled bounce after the session expired mid-checkout.
    // Land cleanly on the page instead; a re-auth via the card gets them back.
    if (!sessionEmail) return;
    window.dispatchEvent(
      new CustomEvent<OpenDetail>(OPEN_EVENT, {
        detail: {
          tier: "data",
          mode: "monitor_trial",
          ...(trialCanceled ? { notice: "monitor_trial_canceled" } : {}),
          email: sessionEmail,
        },
      }),
    );
  }, [sessionEmail]);

  // Returning from a CANCELED paid-audit checkout: Stripe's cancel_url sends the
  // user to `/?audit_canceled=1&tier=…`. Strip the params (so a refresh / Back
  // doesn't reopen) and dispatch the normal open event — the listener above
  // reopens the modal on that tier with the canceled notice. Dispatching rather
  // than calling setState here keeps state updates out of this effect's
  // synchronous body (and reuses the single open path).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("audit_canceled") !== "1") return;
    const tier: AuditTier = params.get("tier") === "data" ? "data" : "key";
    params.delete("audit_canceled");
    params.delete("tier");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
    window.dispatchEvent(
      new CustomEvent<OpenDetail>(OPEN_EVENT, {
        detail: { tier, notice: "payment_canceled" },
      }),
    );
  }, []);

  // While open: lock body scroll, trap focus, and wire Escape — all at the
  // document level so they hold even when the focused element unmounts mid-
  // interaction (e.g. the "switch tier" button), which would otherwise drop
  // focus to <body> and strand keyboard users.
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();

    function focusables(panel: HTMLElement): HTMLElement[] {
      return Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null && el.tabIndex !== -1);
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = focusables(panel);
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && panel.contains(active);
      if (e.shiftKey && (!inside || active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    }
    // If focus escapes the panel (a stray programmatic focus, or Tab leaking
    // past the trap), pull it back in.
    function onFocusIn(e: FocusEvent): void {
      const panel = panelRef.current;
      if (panel && e.target instanceof Node && !panel.contains(e.target)) {
        panel.focus();
      }
    }
    // Removing the focused element (e.g. the "switch tier" button) drops focus
    // to <body> WITHOUT firing focusin, so re-check next frame and reclaim it.
    function onFocusOut(): void {
      requestAnimationFrame(() => {
        const panel = panelRef.current;
        if (!panel) return;
        const active = document.activeElement;
        if (!(active instanceof Node) || !panel.contains(active)) {
          panel.focus();
        }
      });
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      restoreFocusRef.current?.focus?.();
    };
  }, [open, close]);

  if (!open) return null;

  return (
    <div
      className="dc-modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={panelRef}
        className="dc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dc-modal-title"
        tabIndex={-1}
      >
        {/* Inner wrapper is the scroll content: min-height:100% fills the
            fixed-height panel (so the panel never resizes when tiers toggle),
            yet grows past it when a tall tier overflows — the whole panel
            scrolls as one unit, header included, rather than pinning the
            header. */}
        <div className="dc-modal__inner">
          <div className="dc-modal__head">
            <p className="dc-modal__eyebrow">
              {mode === "monitor_trial" ? "Start monitoring" : "Run your audit"}
            </p>
            <h2 id="dc-modal-title" className="dc-modal__title">
              {mode === "monitor_trial"
                ? "Your first scan, free."
                : "Every dollar your Stripe is silently losing."}
            </h2>
            <button
              type="button"
              className="dc-modal__close"
              aria-label="Close"
              onClick={close}
            >
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M3 3l10 10M13 3L3 13" />
              </svg>
            </button>
          </div>
          <div className="dc-modal__body">
            {notice === "payment_canceled" ? (
              <div className="dc-modal__notice" role="alert">
                <p className="dc-modal__notice-h">
                  Payment canceled — nothing was charged.
                </p>
                <p>
                  Your audit hasn’t run yet. Check your details and submit
                  again when you’re ready.
                </p>
              </div>
            ) : null}
            {notice === "monitor_trial_canceled" ? (
              <div className="dc-modal__notice" role="alert">
                <p className="dc-modal__notice-h">{MONITOR_TRIAL_CANCELED}</p>
                <p>
                  Re-enter your key and CSV below, then add a card to start —
                  your first scan runs the moment it’s on file.
                </p>
              </div>
            ) : null}
            {mode === "monitor_trial" ? (
              <div className="dc-modal__notice" role="status">
                <p className="dc-modal__notice-h">{MONITOR_TRIAL_HEADLINE}</p>
                <p>{MONITOR_TRIAL_SUBHEAD}</p>
              </div>
            ) : null}
            <IntakeForm
              key={openSeq}
              initialTier={tier}
              initialEmail={email ?? ""}
              mode={mode}
              bare
            />
          </div>
        </div>
      </div>
    </div>
  );
}
