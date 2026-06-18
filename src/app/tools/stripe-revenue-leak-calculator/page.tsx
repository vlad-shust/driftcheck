// src/app/tools/stripe-revenue-leak-calculator/page.tsx
//
// Free, indexable lead-magnet page. Reuses the homepage <LeakEstimator/> (a
// conservative industry-range model, NOT a measured rate — see brand.ts) and
// routes the reader to the real audit for their actual figure. Targets
// "stripe revenue leak / MRR leak calculator" long-tail intent.

import Link from "next/link";
import { LeakEstimator } from "@/components/dc/leak-estimator";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { AUDIT_PRICE_USD, BRAND_NAME, BRAND_DOMAIN, DETECTOR_COUNT } from "@/lib/brand";
import { faqPageJsonLd } from "@/lib/seo/faq-jsonld";
import type { FaqItem } from "@/lib/seo/faq.types";
import { pageMetadata } from "@/lib/seo/page-metadata";

export const metadata = pageMetadata({
  title: `Stripe revenue-leak calculator - ${BRAND_NAME}`,
  description:
    "Free calculator: estimate how much revenue your SaaS quietly leaks each year through failed payments and billing drift, then run the audit for your real number.",
  path: "/tools/stripe-revenue-leak-calculator",
});

const CALC_FAQS = [
  {
    q: "How much revenue do SaaS companies lose to billing leaks?",
    a: "It varies widely by business, but the floor is rarely zero. Failed payments alone are a large share: Stripe reports that roughly a quarter of subscription cancellations trace to payment failures rather than deliberate churn. On top of that sit quieter leaks (plan and price drift, ghost customers, expired coupons still applied) that never show up as a declined charge at all. This calculator models a conservative industry range; your real figure depends on your billing setup.",
  },
  {
    q: "What causes Stripe revenue leakage?",
    a: `It is rarely one thing. The common sources are failed and uncollected payments, cards expiring without an update, plan and price drift between your app and Stripe, webhooks your app accepted but silently failed to process, ghost customers paying with no matching account, and expired coupons that keep discounting every invoice. Driftcheck runs ${DETECTOR_COUNT} deterministic detectors that each target one of these.`,
  },
  {
    q: "How accurate is this calculator?",
    a: "It is an estimate, not a measurement. The model applies a conservative industry range to the two numbers you enter; it cannot see your actual Stripe data, so it cannot know your real exposure. Treat the result as an order-of-magnitude prompt, then run the audit to replace it with your true figure.",
  },
  {
    q: "How do I find my actual Stripe revenue leak?",
    a: `Run a Driftcheck audit with a read-only Stripe key. It reads your live account, runs the ${DETECTOR_COUNT} detectors, and emails a ranked PDF of every leak it finds, each one traced to the exact Stripe object behind it. Read-only is enforced by Stripe, not by us, so the audit never writes to your account.`,
  },
] satisfies ReadonlyArray<FaqItem>;

export default function CalculatorPage(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: faqPageJsonLd(CALC_FAQS) }}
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
        <section className="dc-block" aria-labelledby="calc-h1">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">Free tool · Estimator</p>
              <h1 id="calc-h1" className="dc-block__h2">
                How much is your Stripe quietly leaking?
              </h1>
              <p className="dc-block__sub">
                Most SaaS businesses lose a slice of revenue they never see —
                failed payments, expired cards, plan and price drift, dead
                webhooks, ghost customers. None of it shows up in your MRR. Move
                the two numbers below for a rough annual estimate, then run the
                audit to replace the estimate with your real figure.
              </p>
            </div>

            <div className="dc-calc">
              <LeakEstimator />
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="calc-where-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="calc-where-h2" className="dc-block__h2">
                Where the leak actually comes from
              </h2>
              <p className="dc-block__sub">
                “Revenue leak” isn’t one thing. Driftcheck runs{" "}
                <Link className="dc-inline-link" href="/detectors">
                  10 deterministic detectors
                </Link>{" "}
                across the boundary between Stripe and your own database. The
                silent leaks it most often surfaces:
              </p>
            </div>
            <ul className="dc-prose-list">
              <li>
                <strong>Failed &amp; uncollected payments</strong> — past-due and
                unpaid subscriptions Stripe still counts toward MRR but isn’t
                actually collecting.
              </li>
              <li>
                <strong>Expiring cards</strong> — charges that will quietly start
                failing this month or next.
              </li>
              <li>
                <strong>Plan &amp; price drift</strong> — a customer on a price
                your app and Stripe no longer agree on.
              </li>
              <li>
                <strong>Dead webhooks</strong> — Stripe events your app silently
                failed to process, so your database and Stripe disagree.
              </li>
              <li>
                <strong>Ghost customers</strong> — someone paying in Stripe with no
                matching active account in your app, or the reverse.
              </li>
              <li>
                <strong>Expired coupons still applied</strong> — discounts that
                should have ended but keep reducing every invoice.
              </li>
            </ul>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="calc-how-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="calc-how-h2" className="dc-block__h2">
                How the estimate works
              </h2>
              <p className="dc-block__sub">
                The calculator applies a conservative industry range to the two
                numbers you enter, your monthly recurring revenue and a rough
                leak rate, to project an annual figure. It is intentionally a
                range, not a measurement: it cannot see your Stripe account, so
                it cannot know your real exposure. Think of it as a rough sense
                of scale. The only way to turn the estimate into a real number
                is to read your actual Stripe data, which is what the audit
                does.
              </p>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="calc-faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="calc-faq-h2" className="dc-block__h2">
                Questions
              </h2>
            </div>
            <div className="dc-faq-static">
              {CALC_FAQS.map((f) => (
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
              <p className="dc-detector-cta__eyebrow">Estimate to evidence</p>
              <h2 className="dc-detector-cta__h2">
                Replace the estimate with your real number.
              </h2>
              <p className="dc-block__sub">
                The calculator models an industry range. The audit reads your
                actual Stripe with a read-only key and emails a ranked PDF of
                every leak it finds, each one traced to the exact Stripe object
                behind it.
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
              <Link href="/compare">How Driftcheck compares</Link>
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
