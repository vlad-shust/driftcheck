"use client";

// src/app/audits/[runId]/error.tsx
//
// Next 16 error-boundary convention. Catches render-time errors from
// `page.tsx` or the client `AuditStatus` polling island so the customer
// gets a recoverable page instead of a frozen blank one.
//
// Triggers in practice:
//   - Polling endpoint returns malformed JSON (5xx + HTML body)
//   - AuditStatus component throws on a snapshot shape mismatch
//   - Unhandled promise rejection during the poll cycle
//
// Reset behavior: `reset()` is provided by Next; calling it re-mounts
// the segment, which re-runs the loading + first poll cycle. Most
// transient issues recover on a single retry.

import { useEffect } from "react";
import Link from "next/link";
import { BRAND_NAME, BRAND_DOMAIN, SUPPORT_EMAIL } from "@/lib/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AuditErrorBoundary({
  error,
  reset,
}: ErrorBoundaryProps): React.ReactNode {
  useEffect(() => {
    console.warn(
      "[audit-status] render error caught by boundary",
      loggerSafe({
        message: scrubString(error.message),
        digest: error.digest,
      }),
    );
  }, [error]);

  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME} &middot; {BRAND_DOMAIN}
        </span>
        <span>Audit interrupted</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link
            className="dc-wordmark"
            href="/"
            aria-label={`${BRAND_NAME} home`}
          >
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">
              Run another audit
            </Link>
          </nav>
        </div>
      </header>

      <main
        className="dc-container"
        style={{ paddingTop: 64, paddingBottom: 96 }}
      >
        <section className="dc-statement">
          <p className="dc-statement__eyebrow dc-statement__eyebrow--neutral">
            <span>Interrupted</span>
            <span>Recoverable</span>
          </p>
          <h1 className="dc-statement__h1">Something interrupted this audit.</h1>
          <p className="dc-statement__lede">
            The status page hit an unexpected error. Most of the time this
            clears on a refresh — your audit is still running in the background.
          </p>
          <p className="dc-statement__lede">
            If it keeps failing, reply to your audit email or write to{" "}
            <a
              className="underline"
              style={{ color: "var(--dc-text)" }}
              href={`mailto:${SUPPORT_EMAIL}`}
            >
              {SUPPORT_EMAIL}
            </a>{" "}
            and we&rsquo;ll look at it together.
          </p>
          <div className="dc-statement__cta-row">
            <button
              type="button"
              className="dc-btn"
              onClick={() => reset()}
            >
              Try again
              <span className="dc-btn__arrow" aria-hidden>
                →
              </span>
            </button>
            <span className="dc-statement__cta-meta">
              Refreshes the polling page.
            </span>
          </div>
        </section>
      </main>
    </div>
  );
}
