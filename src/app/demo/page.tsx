// src/app/demo/page.tsx — public sample audit (no signup).
//
// The category bar: let a cold visitor see a populated leak report before
// handing over a Stripe key. Reuses the exact completed-report UI from
// /audits/[runId] with seeded, anonymized data and a single "run it on your
// own Stripe" CTA. Indexable (unlike the real /audits pages), so it carries a
// real h1, explanatory prose, and FAQPage structured data around the report.

import Link from "next/link";
import { CompletedReport } from "@/app/audits/[runId]/audit-status";
import { demoSnapshot } from "./demo-data";
import { AUDIT_PRICE_USD, BRAND_NAME, BRAND_DOMAIN, DETECTOR_COUNT } from "@/lib/brand";
import { faqPageJsonLd } from "@/lib/seo/faq-jsonld";
import type { FaqItem } from "@/lib/seo/faq.types";
import { pageMetadata } from "@/lib/seo/page-metadata";

export const metadata = pageMetadata({
  title: `Sample audit - ${BRAND_NAME}`,
  description: `See exactly what a ${BRAND_NAME} Stripe leak audit surfaces: a sample report with anonymized, representative findings, each traced to the Stripe object behind it. No signup.`,
  path: "/demo",
});

// The sample is static, but re-rendered every 10 minutes so the report's
// "X minutes ago" timestamp stays fresh.
export const revalidate = 600;

const DEMO_FAQS = [
  {
    q: "Is this real customer data?",
    a: "No. The sample is fully anonymized and representative. It shows the kinds of findings a real audit surfaces and the format they arrive in, not any real account’s data.",
  },
  {
    q: "How do I get a report for my own Stripe?",
    a: `Run an audit with a read-only Stripe key. Driftcheck reads your live data, runs ${DETECTOR_COUNT} deterministic detectors, and emails a ranked PDF of every leak it finds, each one traced to the exact Stripe object behind it. You can optionally upload a CSV export of your database to unlock the checks that compare the two sides.`,
  },
  {
    q: "Is my Stripe key safe?",
    a: "Driftcheck only ever uses a read-only key, and read-only is enforced by Stripe itself, not by us. The audit never writes to your account: it cannot retry a charge, change a subscription, or message a customer.",
  },
  {
    q: "What does an audit cost?",
    a: `Audits start at $${AUDIT_PRICE_USD.toFixed(2)} as a one-time read-only-key scan, with a CSV-backed scan and an ongoing monitor available too. The sample on this page is free to view.`,
  },
] satisfies ReadonlyArray<FaqItem>;

export default function DemoPage(): React.ReactNode {
  const snapshot = demoSnapshot();
  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: faqPageJsonLd(DEMO_FAQS) }}
      />

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link dc-nav__link--section" href="/#pricing">
              Pricing
            </Link>
            <Link className="dc-nav__signin" href="/#pricing">
              Run your audit
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="dc-block" aria-labelledby="demo-h1">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">Sample report</p>
              <h1 id="demo-h1" className="dc-block__h2">
                What a Driftcheck Stripe leak audit looks like
              </h1>
              <p className="dc-block__sub">
                This is a complete, populated audit report, the same view you get
                after running Driftcheck on your own account, built from
                anonymized but representative data. Read the ranked findings
                below to see how each silent leak is surfaced, quantified in
                dollars, and traced back to the exact Stripe object behind it.
              </p>
            </div>

            <div role="status" className="dc-notice" style={{ marginBottom: 24 }}>
              <strong>This is a sample.</strong> Anonymized, representative
              findings; your own audit runs against your live Stripe with a
              read-only key (read-only is enforced by Stripe, not us).
            </div>

            <CompletedReport snapshot={snapshot} runId="demo-sample" demo />
          </div>
        </section>

        <section className="dc-block" aria-labelledby="demo-shows-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="demo-shows-h2" className="dc-block__h2">
                What the sample report shows
              </h2>
              <p className="dc-block__sub">
                A real audit runs{" "}
                <Link className="dc-inline-link" href="/detectors">
                  {DETECTOR_COUNT} deterministic detectors
                </Link>{" "}
                across the boundary between Stripe and your own database. The
                kinds of leak this sample surfaces:
              </p>
            </div>
            <ul className="dc-prose-list">
              <li>
                <strong>Ghost customers:</strong> someone paying in Stripe with
                no matching active account in your app, or the reverse.
              </li>
              <li>
                <strong>Subscription-state mismatches:</strong> your database
                says canceled while Stripe still bills, or the opposite.
              </li>
              <li>
                <strong>Plan and price drift:</strong> a customer on a price your
                app and Stripe no longer agree on.
              </li>
              <li>
                <strong>Dunning and uncollected subscriptions:</strong> past-due
                and unpaid subscriptions Stripe still counts toward MRR but is
                not actually collecting.
              </li>
              <li>
                <strong>Expiring cards:</strong> active subscriptions whose card
                will start failing this month or next.
              </li>
              <li>
                <strong>Expired coupons still applied:</strong> discounts that
                should have ended but keep reducing every invoice.
              </li>
            </ul>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="demo-faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="demo-faq-h2" className="dc-block__h2">
                Questions
              </h2>
            </div>
            <div className="dc-faq-static">
              {DEMO_FAQS.map((f) => (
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
              <p className="dc-detector-cta__eyebrow">From sample to your numbers</p>
              <h2 className="dc-detector-cta__h2">
                Run it on your own Stripe.
              </h2>
              <p className="dc-block__sub">
                Replace this sample with your real report. Driftcheck reads your
                Stripe with a read-only key and emails a ranked PDF of every leak
                it finds, each one traced to the exact Stripe object behind it.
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
              <Link href="/detectors">All {DETECTOR_COUNT} detectors</Link>
              <Link href="/tools/stripe-revenue-leak-calculator">
                Revenue-leak calculator
              </Link>
              <Link href="/compare">How Driftcheck compares</Link>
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
