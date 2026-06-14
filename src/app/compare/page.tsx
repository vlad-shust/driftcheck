// src/app/compare/page.tsx — hub for the comparison cluster. Links every
// /compare/* page (so none is orphaned) plus the calculator + detectors.

import type { Metadata } from "next";
import Link from "next/link";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { BRAND_DOMAIN, BRAND_NAME, DETECTOR_COUNT } from "@/lib/brand";
import { COMPARISON_LIST } from "./_lib/data";

export const metadata: Metadata = {
  title: `How Driftcheck compares — ${BRAND_NAME}`,
  description:
    "How Driftcheck — a read-only, detection-only Stripe drift detector — compares to subscription analytics, dunning/recovery tools, and Stripe's own built-in billing features.",
  alternates: { canonical: "/compare" },
};

export default function ComparePage(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/#pricing">Start your audit</Link>
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main>
        <section className="dc-block" aria-labelledby="compare-h1">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">Compare</p>
              <h1 id="compare-h1" className="dc-block__h2">
                How Driftcheck compares
              </h1>
              <p className="dc-block__sub">
                Driftcheck is a read-only, detection-only drift detector: it
                compares Stripe against your own database and reports where they
                disagree — it never retries a payment, runs dunning, or predicts
                churn. Here’s how that differs from the tools it’s most often
                weighed against.
              </p>
            </div>

            <ul className="dc-prose-list">
              {COMPARISON_LIST.map((c) => (
                <li key={c.slug}>
                  <Link className="dc-inline-link" href={`/compare/${c.slug}`}>
                    {c.h1}
                  </Link>{" "}
                  — {c.keyDifference}
                </li>
              ))}
            </ul>

            <div className="dc-related">
              <Link href="/tools/stripe-revenue-leak-calculator">
                Revenue-leak calculator
              </Link>
              <Link href="/detectors">All {DETECTOR_COUNT} detectors</Link>
              <Link href="/demo">Sample report</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="dc-foot">
        <div className="dc-container">
          <div className="dc-foot__row">
            <div className="dc-foot__col">
              <Link href="/" className="dc-foot__link">
                ← Back to {BRAND_DOMAIN}
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
