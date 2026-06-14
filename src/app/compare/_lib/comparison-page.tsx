// src/app/compare/_lib/comparison-page.tsx — shared renderer for every
// /compare/* page. Server component. Emits FAQPage JSON-LD from the same data
// it renders, so the structured data always matches the visible Q&A.

import Link from "next/link";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { AUDIT_PRICE_USD, BRAND_DOMAIN, BRAND_NAME, DETECTOR_COUNT } from "@/lib/brand";
import { COMPARISON_LIST } from "./data";
import type { ComparisonData } from "./types";

function faqJsonLd(data: ComparisonData): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: data.faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  });
}

export function ComparisonPage({ data }: { data: ComparisonData }): React.ReactNode {
  const related = COMPARISON_LIST.filter((c) => c.slug !== data.slug);

  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: faqJsonLd(data) }}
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
        <section className="dc-block" aria-labelledby="cmp-h1">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">{data.eyebrow}</p>
              <h1 id="cmp-h1" className="dc-block__h2">
                {data.h1}
              </h1>
              {data.intro.map((p) => (
                <p key={p.slice(0, 32)} className="dc-block__sub">
                  {p}
                </p>
              ))}
            </div>

            <div className="dc-cols">
              <div>
                <p className="dc-cols__label">{data.whatTheyDoLabel}</p>
                <p className="dc-cols__body">{data.whatTheyDo}</p>
              </div>
              <div>
                <p className="dc-cols__label">The key difference</p>
                <p className="dc-cols__body">{data.keyDifference}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="cmp-table-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="cmp-table-h2" className="dc-block__h2">
                Side by side
              </h2>
            </div>
            <div className="dc-cmp-wrap">
              <table className="dc-cmp">
                <thead>
                  <tr>
                    <th scope="col" />
                    <th scope="col" className="dc-cmp__dc-head">
                      {BRAND_NAME}
                    </th>
                    <th scope="col">{data.competitorLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.dimension}>
                      <th scope="row">{r.dimension}</th>
                      <td className="dc-cmp__dc">{r.driftcheck}</td>
                      <td className="dc-cmp__them">{r.competitor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-label="When to use which">
          <div className="dc-container">
            <div className="dc-cols">
              <div>
                <p className="dc-cols__label">{data.whenCompetitorHeading}</p>
                <p className="dc-cols__body">{data.whenCompetitor}</p>
              </div>
              <div>
                <p className="dc-cols__label">{data.whenDriftcheckHeading}</p>
                <p className="dc-cols__body">{data.whenDriftcheck}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="dc-block" aria-labelledby="cmp-faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <h2 id="cmp-faq-h2" className="dc-block__h2">
                Questions
              </h2>
            </div>
            <div className="dc-faq-static">
              {data.faqs.map((f) => (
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
                Find out where you’re actually leaking.
              </h2>
              <p className="dc-block__sub">
                Driftcheck reads your Stripe with a read-only key and emails a
                ranked PDF of every silent leak — each one traced to the exact
                Stripe object behind it.
              </p>
              <div className="dc-detector-cta__row">
                <Link href="/#pricing" className="dc-btn">
                  Run my audit
                  <span className="dc-btn__arrow" aria-hidden>
                    →
                  </span>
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
              {related.map((c) => (
                <Link key={c.slug} href={`/compare/${c.slug}`}>
                  vs {c.competitorLabel}
                </Link>
              ))}
            </div>

            {data.sources.length > 0 ? (
              <p className="dc-sources">
                Sources:{" "}
                {data.sources.map((s, i) => (
                  <span key={s.url}>
                    {i > 0 ? " · " : ""}
                    <a href={s.url} target="_blank" rel="nofollow noopener noreferrer">
                      {s.label}
                    </a>
                  </span>
                ))}
              </p>
            ) : null}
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
