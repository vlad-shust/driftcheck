// src/app/compare/page.tsx — hub for the comparison cluster. Frames the three
// categories teams weigh Driftcheck against (analytics, recovery/dunning,
// Stripe-native), links every /compare/* page (so none is orphaned) plus the
// calculator + detectors + sample, and emits FAQPage structured data.

import type { Metadata } from "next";
import Link from "next/link";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { AUDIT_PRICE_USD, BRAND_DOMAIN, BRAND_NAME, DETECTOR_COUNT } from "@/lib/brand";
import { faqPageJsonLd } from "@/lib/seo/faq-jsonld";
import type { FaqItem } from "@/lib/seo/faq.types";
import { COMPARISON_LIST } from "./_lib/data";

export const metadata: Metadata = {
  title: `How Driftcheck compares — ${BRAND_NAME}`,
  description:
    "How Driftcheck, a read-only, detection-only Stripe drift detector, compares to subscription analytics (Baremetrics), recovery and dunning tools (Churnkey, Stunning), and Stripe’s own built-in billing features.",
  alternates: { canonical: "/compare" },
};

const COMPARE_FAQS = [
  {
    q: "Is Driftcheck an alternative to Baremetrics, Churnkey, or Stripe Billing?",
    a: "Not really, because it solves a different problem. Analytics tools report your Stripe numbers, recovery tools act on failed payments, and Stripe’s own tooling runs and monitors billing inside Stripe. Driftcheck does none of that: it compares Stripe against your own application database and reports only where the two silently disagree. It sits alongside those tools rather than replacing them.",
  },
  {
    q: "Does Driftcheck replace my analytics or dunning tool?",
    a: "No. Driftcheck is detection-only, so it never retries a payment, sends a dunning email, or predicts churn. Most teams keep their analytics and recovery tools and add Driftcheck as the read-only reconciliation check underneath, so they catch the leaks those tools structurally cannot see.",
  },
  {
    q: "What does Driftcheck catch that these tools miss?",
    a: "Cross-system drift: a ghost customer paying in Stripe with no matching account in your app, a subscription your app cancelled that Stripe still bills, a plan your app shows as Pro while Stripe charges Starter, a webhook your app returned 200 for and then silently failed to process. None of these are payment failures, so dunning never fires, and none live inside Stripe alone, so analytics and Stripe-native tools never surface them.",
  },
] satisfies ReadonlyArray<FaqItem>;

export default function ComparePage(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: faqPageJsonLd(COMPARE_FAQS) }}
      />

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
                Driftcheck is a read-only, detection-only drift detector. It
                compares Stripe against your own database and reports where they
                disagree; it never retries a payment, runs dunning, or predicts
                churn. That narrow job is easy to confuse with three other kinds
                of tool, so here is exactly how it differs from each.
              </p>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="compare-what-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="compare-what-h2" className="dc-block__h2">
                What Driftcheck is, and what it is not
              </h2>
            </div>
            <div className="dc-cols">
              <div>
                <p className="dc-cols__label">What it is</p>
                <p className="dc-cols__body">
                  A read-only reconciliation layer. Driftcheck reads your Stripe
                  with a read-only key (read-only is enforced by Stripe, not by
                  us), compares it against your application database or a CSV
                  export, and emails a ranked PDF of every place the two
                  disagree. Each finding traces to the exact Stripe object and,
                  where a CSV is involved, the cell that disagrees. It runs{" "}
                  <Link className="dc-inline-link" href="/detectors">
                    {DETECTOR_COUNT} deterministic detectors
                  </Link>{" "}
                  and invents no numbers.
                </p>
              </div>
              <div>
                <p className="dc-cols__label">What it is not</p>
                <p className="dc-cols__body">
                  It is not an analytics dashboard, a payment-recovery engine, or
                  a churn predictor. It will not retry a failed charge, send a
                  dunning sequence, deflect a cancellation, or forecast revenue.
                  Those are deliberate omissions: detection is the wedge.
                  Driftcheck tells you precisely what is wrong, with evidence,
                  and leaves the decision about what to do to you.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="compare-list-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="compare-list-h2" className="dc-block__h2">
                The tools teams weigh us against
              </h2>
              <p className="dc-block__sub">
                Three categories come up most: subscription analytics,
                failed-payment recovery, and Stripe’s own native tooling.
                Driftcheck is
                complementary to all three. Here is the key difference in each
                case, with a full side-by-side comparison behind every link.
              </p>
            </div>
            <ul className="dc-prose-list">
              {COMPARISON_LIST.map((c) => (
                <li key={c.slug}>
                  <strong>{c.competitorLabel}:</strong> {c.keyDifference}{" "}
                  <Link className="dc-inline-link" href={`/compare/${c.slug}`}>
                    Read the full {c.competitorLabel} comparison
                  </Link>
                  .
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="compare-faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="compare-faq-h2" className="dc-block__h2">
                Questions
              </h2>
            </div>
            <div className="dc-faq-static">
              {COMPARE_FAQS.map((f) => (
                <div key={f.q}>
                  <p className="dc-faq-static__q">{f.q}</p>
                  <p className="dc-faq-static__a">{f.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="dc-block" aria-label="Run an audit">
          <div className="dc-container">
            <div className="dc-detector-cta">
              <p className="dc-detector-cta__eyebrow">See it on your own Stripe</p>
              <h2 className="dc-detector-cta__h2">
                Find out where you are actually leaking.
              </h2>
              <p className="dc-block__sub">
                Driftcheck reads your Stripe with a read-only key and emails a
                ranked PDF of every silent leak, each one traced to the exact
                Stripe object behind it.
              </p>
              <div className="dc-detector-cta__row">
                <Link href="/#pricing" className="dc-btn">
                  Run my audit
                </Link>
                <span className="dc-detector-cta__meta">
                  Read-only key · from ${AUDIT_PRICE_USD.toFixed(2)}
                </span>
              </div>
            </div>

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
                Back to {BRAND_DOMAIN}
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
