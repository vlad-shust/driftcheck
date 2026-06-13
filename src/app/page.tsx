// src/app/page.tsx — editorial-statement landing per DESIGN.md.
//
// Brand: Driftcheck (driftcheck.io). Memorable thing: silent revenue leak,
// quiet evidence, Stripe-adjacent calm. The page IS the proof.
//
// Server Component: chrome + copy + grid render on the server. Client islands:
// <ThemeToggle/>, <LedgerPanel/> (4s tick), and <AuditModal/> — the intake form
// (POST to /api/audit) now lives in a dialog opened from the pricing cards
// (<AuditTrigger/>), not an inline section.

import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { AuditModal, AuditTrigger } from "./audit-modal";
import { LedgerPanel } from "@/components/dc/ledger-panel";
import { LeakEstimator } from "@/components/dc/leak-estimator";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { DetectorCards } from "@/components/dc/detector-cards";
import { FaqAccordion } from "@/components/dc/faq-accordion";
import { getCurrentUser } from "@/lib/auth/identity";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  BRAND_DESCRIPTION,
  CANONICAL_URL,
  AUDIT_PRICE_USD,
  AUDIT_CSV_PRICE_USD,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
  KEY_WALKTHROUGH_VIDEO_URL,
  KEY_WALKTHROUGH_POSTER_URL,
  KEY_WALKTHROUGH_CAPTION,
  STEP_FIND_VIDEO_URL,
  STEP_FIND_POSTER_URL,
  STEP_FIND_CAPTION,
  STEP_REPORT_VIDEO_URL,
  STEP_REPORT_POSTER_URL,
  STEP_REPORT_CAPTION,
} from "@/lib/brand";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

// Structured data: Organization + WebSite + the SoftwareApplication with its
// price offers. Rendered once on the homepage (the canonical entity page).
const ORG_ID = `${CANONICAL_URL}/#organization`;
const HOMEPAGE_JSONLD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORG_ID,
      name: BRAND_NAME,
      url: CANONICAL_URL,
      logo: `${CANONICAL_URL}/icons/icon-512.png`,
      description: BRAND_DESCRIPTION,
    },
    {
      "@type": "WebSite",
      "@id": `${CANONICAL_URL}/#website`,
      url: CANONICAL_URL,
      name: BRAND_NAME,
      inLanguage: "en-US",
      publisher: { "@id": ORG_ID },
    },
    {
      "@type": "SoftwareApplication",
      name: BRAND_NAME,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: CANONICAL_URL,
      description: BRAND_DESCRIPTION,
      publisher: { "@id": ORG_ID },
      offers: [
        {
          "@type": "Offer",
          name: "One-time audit — Stripe key only",
          price: AUDIT_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "One-time audit — Stripe key + CSV",
          price: AUDIT_CSV_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "Monitor — monthly subscription",
          price: MONITOR_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
        },
      ],
    },
  ],
};

const ANCHORS: ReadonlyArray<{
  num: string;
  qual?: string;
  label: string;
  href?: string;
  hrefLabel?: string;
}> = [
  {
    num: "25%",
    label:
      "of lapsed subscriptions are pure payment failures — not customers choosing to leave.",
    href: "https://stripe.com/blog/how-we-built-it-smart-retries",
    hrefLabel: "Source: Stripe",
  },
  {
    num: "10 detectors",
    label:
      "Webhook fails, ghost customers, plan drift, dunning, uncollected subs. Five run from your key alone.",
    href: "/detectors",
    hrefLabel: "See how each one works",
  },
  {
    num: "Read-only",
    label:
      "A restricted key that can’t charge, refund, or edit. Stripe blocks writes, not us.",
  },
];

// How-it-works steps. Each may carry an optional walkthrough video (env-gated
// via brand.ts); a step with no videoUrl renders text-only. `body` is a
// ReactNode so step 02 keeps its inline /detectors link.
const STEPS: ReadonlyArray<{
  num: string;
  title: string;
  body: React.ReactNode;
  videoUrl?: string | null;
  posterUrl?: string | null;
  caption?: string;
}> = [
  {
    num: "01",
    title: "Connect your Stripe",
    body: (
      <>
        Use a read-only key. We can’t change anything, and you can revoke it
        anytime.
      </>
    ),
    videoUrl: KEY_WALKTHROUGH_VIDEO_URL,
    posterUrl: KEY_WALKTHROUGH_POSTER_URL,
    caption: KEY_WALKTHROUGH_CAPTION,
  },
  {
    num: "02",
    title: "We find the lost revenue",
    body: (
      <>
        We scan the last 90 days of your Stripe activity and every active
        subscription for silent billing problems —{" "}
        <Link className="dc-inline-link" href="/detectors">
          across all 10 detectors
        </Link>
        .
      </>
    ),
    videoUrl: STEP_FIND_VIDEO_URL,
    posterUrl: STEP_FIND_POSTER_URL,
    caption: STEP_FIND_CAPTION,
  },
  {
    num: "03",
    title: "Get your report",
    body: (
      <>
        You’ll receive a clear PDF showing every dollar you’re losing, ranked
        by impact.
      </>
    ),
    videoUrl: STEP_REPORT_VIDEO_URL,
    posterUrl: STEP_REPORT_POSTER_URL,
    caption: STEP_REPORT_CAPTION,
  },
];

const FAQ: ReadonlyArray<{ q: string; a: React.ReactNode }> = [
  {
    q: "Is the Stripe key safe?",
    a: (
      <>
        Yes — and not because we promise it. You give us a <strong>read-only</strong> restricted key, which physically can’t create a charge, issue a refund, change a subscription, or delete anything; Stripe blocks every write at the API level, so even a compromised Driftcheck couldn’t move a cent. We encrypt the key the moment it arrives, never touch card data, and you can revoke it in one click. Want to verify first? Paste a test-mode key and watch exactly what we do.
      </>
    ),
  },
  {
    q: "Do I have to upload a CSV?",
    a: (
      <>
        No. The ${AUDIT_PRICE_USD.toFixed(2)} audit runs on your Stripe key
        alone (5 detectors). Add a CSV of your own customer data — the $
        {AUDIT_CSV_PRICE_USD}{" "}Audit&nbsp;+&nbsp;Data — and we cross-check it to
        unlock all 10 detectors: ghost customers, plan and price drift, and
        charges that never landed.
      </>
    ),
  },
  {
    q: "How long does it take?",
    a: (
      <>
        Usually under 5 minutes. Your results appear right here on the page,
        and we email you the PDF too.
      </>
    ),
  },
  {
    q: "What do I get?",
    a: (
      <>
        A clear report of the money you’re silently losing across the last 90 days of your Stripe activity and every active subscription, ranked by estimated impact — delivered as a PDF and shown right here on the page.
      </>
    ),
  },
  {
    q: "Can I try it on test data first?",
    a: (
      <>
        Yes. Flip Stripe to Test mode and paste a <code>rk_test_…</code> key —
        you’ll see exactly what we do against sandbox data before paying for a
        live run. <strong>Test-mode audits are free and unlimited</strong>, so
        run as many as you like.
      </>
    ),
  },
  {
    q: "What does the Monitor actually do?",
    a: (
      <>
        It re-checks your data on a schedule and emails you the moment you start losing money again, so you don’t have to keep running manual audits.
      </>
    ),
  },
];

type SearchParams = Promise<{
  from?: string;
  reason?: string;
}>;

// Reads `searchParams` to render the upgrade-gate bounce banner.
// Force-dynamic keeps the banner state correct when /upgrade redirects.
export const dynamic = "force-dynamic";

const BANNER_COPY: Record<string, string> = {
  invalid_audit:
    "We couldn't match that audit. Run a fresh one below and we'll take it from there.",
};

/** Stripe's "S" mark — a third-party logo reproduced in Stripe's own brand
 *  color for instant "this is about Stripe" recognition (Marc Lou feedback,
 *  2026-06-10). Logos keep their native shape and color, so the rounded square
 *  + #635BFF are exempt from the radius/palette rules (logged in DESIGN.md).
 *  Decorative where the adjacent text already says "Stripe". */
function StripeMark({ size = 18 }: { size?: number }): React.ReactNode {
  return (
    <svg
      className="dc-stripe-mark"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <rect width="24" height="24" rx="5" fill="#635BFF" />
      <path
        d="M13.479 9.883c-1.626-.604-2.512-1.067-2.512-1.803 0-.622.511-.977 1.423-.977 1.667 0 3.379.642 4.558 1.22l.666-4.111c-.935-.446-2.847-1.177-5.49-1.177-1.87 0-3.425.489-4.536 1.401-1.155.954-1.757 2.334-1.757 4 0 3.023 1.847 4.312 4.847 5.403 1.936.688 2.579 1.178 2.579 1.934 0 .732-.629 1.155-1.762 1.155-1.403 0-3.716-.689-5.231-1.578l-.674 4.157c1.304.732 3.705 1.488 6.197 1.488 1.976 0 3.624-.467 4.734-1.356 1.245-.977 1.888-2.422 1.888-4.289-.001-3.09-1.891-4.378-4.93-4.467z"
        fill="#FFFFFF"
        transform="translate(4.56 4.56) scale(0.62)"
      />
    </svg>
  );
}

// Stripe-dashboard exhibit (Marc Lou feedback, 2026-06-10): a recreated
// Billing → Subscriptions view so a visitor instantly recognizes the surface
// this product reads. A labeled depiction, not a screenshot — the system-ui
// font and Stripe's own badge colors inside `.dc-shot` are quoting Stripe's
// UI, not our type system (sanctioned exception, see DESIGN.md). The past-due
// row is the wedge: Stripe still counts it toward MRR while collecting $0.
const EXHIBIT_ROWS: ReadonlyArray<{
  customer: string;
  status: "active" | "past_due" | "trialing";
  plan: string;
  started: string;
}> = [
  {
    customer: "mia@solstice.app",
    status: "active",
    plan: "Pro · $99/mo",
    started: "Mar 14, 2026",
  },
  {
    customer: "dev@northwind.io",
    status: "past_due",
    plan: "Pro · $99/mo",
    started: "Sep 2, 2025",
  },
  {
    customer: "billing@archway.co",
    status: "active",
    plan: "Starter · $39/mo",
    started: "Jan 8, 2026",
  },
  {
    customer: "ana@lumen.dev",
    status: "trialing",
    plan: "Pro · $99/mo",
    started: "Jun 3, 2026",
  },
  {
    customer: "team@quill.so",
    status: "active",
    plan: "Pro · $99/mo",
    started: "May 2, 2026",
  },
];

const EXHIBIT_STATUS_LABEL = {
  active: "Active",
  past_due: "Past due",
  trialing: "Trialing",
} as const satisfies Record<(typeof EXHIBIT_ROWS)[number]["status"], string>;

/** "Requires sign-in" meta line under the Monitor CTA only — the one-time audit
 *  cards need no account, so they get an empty height-matched spacer instead
 *  (see `dc-pricing__cta-spacer`) to keep all three CTAs bottom-aligned. */
function SignInMeta(): React.ReactNode {
  return (
    <p className="dc-pricing__cta-meta">
      <svg
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
      </svg>
      Requires sign-in · email or Google
    </p>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;
  const bannerCopy =
    sp.from === "upgrade" ? BANNER_COPY[(sp.reason ?? "").toString()] : undefined;
  // Auth-aware nav: a returning signed-in user gets a one-click path to their
  // account instead of a "Sign In" link that bounces them through the form.
  // The page is already force-dynamic, so reading the session cookie is safe.
  const user = await getCurrentUser();

  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(HOMEPAGE_JSONLD),
        }}
      />
      {/* Nav */}
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <a className="dc-nav__link dc-nav__link--section" href="#pricing">Pricing</a>
            <Link className="dc-nav__link dc-nav__link--section" href="/demo">Sample</Link>
            {user ? (
              <Link className="dc-nav__signin" href="/account">Account</Link>
            ) : (
              <Link className="dc-nav__signin" href="/signin">Sign In</Link>
            )}
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="dc-hero" aria-labelledby="hero-headline">
          <div className="dc-container">
            {/* Shared masthead — frames both hero columns as one audit
                document (eyebrow left, live status right) so the headline +
                estimator and the ledger read as two exhibits of one
                deliverable, not two unrelated widgets. */}
            <div className="dc-hero__masthead">
              <p className="dc-eyebrow dc-eyebrow--stripe">
                <StripeMark size={18} />
                Deep Stripe audit
              </p>
              <span className="dc-hero__live" aria-hidden="true">
                Live
              </span>
            </div>
            <div className="dc-hero__grid">
              <div>
                <h1 id="hero-headline" className="dc-display">
                  {/* ONE sentence (Marc Lou feedback, 2026-06-10): the upright
                      states the loss, the italic signature completes it. nbsp
                      binds "losing money" so "money" can't orphan; rag settles
                      to "Your Stripe is / losing money" at every width. */}
                  {"Your Stripe is losing money"}
                  <span className="dc-display__accent">you just can’t see.</span>
                </h1>
                <p className="dc-lede">
                  Failed payments, expired cards, plan drift, dead webhooks,
                  stale coupons. Each one is revenue you earned but never
                  collected. None of it shows up in your MRR.{" "}
                  <strong>We surface it all.</strong>
                </p>
                <LeakEstimator />
                <div className="dc-cta-row">
                  <a href="#pricing" className="dc-btn dc-btn--hero">
                    Find my real number
                    <span className="dc-btn__arrow" aria-hidden>
                      →
                    </span>
                  </a>
                </div>
                <p className="dc-cta-meta dc-cta-meta--hero">
                  Read-only Stripe key
                  <span className="dc-cta-meta__sep" aria-hidden />
                  ~90 seconds
                </p>
              </div>

              <LedgerPanel />
            </div>
          </div>
        </section>

        {/* Proof bar */}
        <section className="dc-proof" aria-label="Why this matters">
          <div className="dc-proof__grid">
            {ANCHORS.map((a) => (
              <div key={a.num} className="dc-proof__cell">
                <div className="dc-proof__num">
                  {a.num}
                  {a.qual ? <span className="dc-qual">{a.qual}</span> : null}
                </div>
                <p className="dc-proof__label">{a.label}</p>
                {a.href ? (
                  a.href.startsWith("http") ? (
                    <a
                      className="dc-inline-link dc-proof__link"
                      href={a.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {a.hrefLabel ?? "Learn more"} →
                    </a>
                  ) : (
                    <Link className="dc-inline-link dc-proof__link" href={a.href}>
                      {a.hrefLabel ?? "Learn more"} →
                    </Link>
                  )
                ) : null}
              </div>
            ))}
          </div>
        </section>

        {/* Stripe-dashboard exhibit — where the lost money hides in a screen
            that looks healthy. See EXHIBIT_ROWS for the depiction rules. */}
        <section className="dc-exhibit" aria-labelledby="exhibit-h2">
          <div className="dc-container">
            <div className="dc-exhibit__grid">
              <div className="dc-exhibit__copy">
                <p className="dc-exhibit__eyebrow">Where it hides</p>
                <h2 id="exhibit-h2" className="dc-exhibit__h2">
                  Your dashboard says everything is fine.
                </h2>
                <p className="dc-exhibit__body">
                  Stripe reports statuses, not what they cost you. The
                  past-due subscription below has collected nothing for three
                  months, yet Stripe still counts every cent of it in your
                  MRR — and a webhook your app missed never appears on this
                  screen at all.
                </p>
                <p className="dc-exhibit__body">
                  That gap is what the audit reads: your Stripe account
                  against your own records, line by line.
                </p>
              </div>

              <figure className="dc-exhibit__fig">
                <figcaption className="dc-exhibit__cap">
                  Exhibit · Stripe Dashboard → Subscriptions
                </figcaption>
                {/* role="img" prunes the subtree for assistive tech — the
                    aria-label IS the exhibit's accessible content. */}
                <div
                  className="dc-shot"
                  role="img"
                  aria-label="Recreation of the Stripe dashboard subscriptions page in a browser window. Five subscriptions; one reads Past due. A Driftcheck annotation marks it: $297.00 uncollected over 3 months, still counted in MRR."
                >
                  {/* Browser title bar — the strongest "this is a screenshot"
                      cue: traffic lights + the dashboard.stripe.com URL. */}
                  <div className="dc-shot__titlebar">
                    <span className="dc-shot__dots">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="dc-shot__url">
                      <svg
                        viewBox="0 0 10 12"
                        width="9"
                        height="11"
                        aria-hidden="true"
                      >
                        <rect
                          x="0.5"
                          y="5"
                          width="9"
                          height="6.5"
                          rx="1.2"
                          fill="currentColor"
                        />
                        <path
                          d="M2.5 5V3.5a2.5 2.5 0 0 1 5 0V5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.3"
                        />
                      </svg>
                      dashboard.stripe.com/subscriptions
                    </span>
                  </div>
                  {/* Stripe page chrome: title + actions, then filter tabs.
                      "Past due 1" sits quietly in the tab row — the dashboard
                      knows, it just doesn't say what it costs. */}
                  <div className="dc-shot__head">
                    <span className="dc-shot__head-brand">
                      <StripeMark size={18} />
                      <span className="dc-shot__head-title">Subscriptions</span>
                    </span>
                    <span className="dc-shot__head-actions">
                      <span className="dc-shot__btn">Export</span>
                      <span className="dc-shot__btn dc-shot__btn--primary">
                        + New
                      </span>
                    </span>
                  </div>
                  <div className="dc-shot__tabs">
                    <span className="dc-shot__tab dc-shot__tab--on">
                      All <em>128</em>
                    </span>
                    <span className="dc-shot__tab">
                      Active <em>124</em>
                    </span>
                    <span className="dc-shot__tab">
                      Past due <em>1</em>
                    </span>
                    <span className="dc-shot__tab">
                      Trialing <em>3</em>
                    </span>
                  </div>
                  <table className="dc-shot__table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Status</th>
                        <th>Plan</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {EXHIBIT_ROWS.map((row) => (
                        <Fragment key={row.customer}>
                          <tr
                            className={
                              row.status === "past_due"
                                ? "dc-shot__row--flag"
                                : undefined
                            }
                          >
                            <td>{row.customer}</td>
                            <td>
                              <span
                                className={`dc-shot__badge dc-shot__badge--${row.status}`}
                              >
                                {EXHIBIT_STATUS_LABEL[row.status]}
                              </span>
                            </td>
                            <td>{row.plan}</td>
                            <td>{row.started}</td>
                          </tr>
                          {row.status === "past_due" ? (
                            /* The audit's annotation, stitched onto the
                               screenshot: paper bg + mono + firebrick — our
                               layer, visibly not Stripe's UI. */
                            <tr className="dc-shot__annot">
                              <td colSpan={4}>
                                <span className="dc-shot__annot-brand">
                                  Driftcheck
                                </span>
                                <span className="dc-shot__annot-amt">
                                  $297.00
                                </span>{" "}
                                uncollected · 3 months past due · still counted
                                in MRR
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </figure>
            </div>
          </div>
        </section>

        {/* How it works — 3 steps for first-pass readers */}
        <section id="how" className="dc-how" aria-labelledby="how-h2">
          <div className="dc-container">
            <div className="dc-how__head">
              <p className="dc-how__eyebrow">How it works</p>
              <h2 id="how-h2" className="dc-how__h2">
                Three steps. Under five minutes.
              </h2>
            </div>
            <ol className="dc-how__rows">
              {STEPS.map((step) => (
                <li
                  key={step.num}
                  className={`dc-how__row${step.videoUrl ? " dc-how__row--media" : ""}`}
                >
                  <div className="dc-how__copy">
                    <span className="dc-how__num">{step.num}</span>
                    <h3 className="dc-how__title">{step.title}</h3>
                    <p className="dc-how__body">{step.body}</p>
                  </div>
                  {step.videoUrl ? (
                    <figure className="dc-how__media">
                      <video
                        controls
                        preload="metadata"
                        playsInline
                        {...(step.posterUrl ? { poster: step.posterUrl } : {})}
                      >
                        <source src={step.videoUrl} type="video/mp4" />
                      </video>
                      {step.caption ? (
                        <figcaption className="dc-how__media-cap">
                          {step.caption}
                        </figcaption>
                      ) : null}
                    </figure>
                  ) : null}
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Detectors moved lower for clarity */}

        {/* Pricing */}
        <section id="pricing" className="dc-pricing" aria-labelledby="pricing-h2">
          <div className="dc-container">
            {bannerCopy ? (
              <div role="status" className="dc-notice">
                {bannerCopy}
              </div>
            ) : null}
            <div className="dc-pricing__head">
              <p className="dc-pricing__eyebrow">Pricing</p>
              <h2 id="pricing-h2" className="dc-pricing__h2">
                One audit, or eyes on it every night.
              </h2>
              <p className="dc-pricing__sub">
                Pay once for the one-time audit, or subscribe to the nightly
                monitor.
              </p>
              <p className="dc-pricing__trust">
                Read-only key · test-mode runs free to try
              </p>
            </div>

            <div className="dc-pricing__grid">
              <AuditTrigger
                tier="key"
                className="dc-pricing__tier"
                ariaLabel={`Audit — Stripe key only, $${AUDIT_PRICE_USD.toFixed(2)} one-time`}
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker">
                    <span className="dc-pricing__index">01</span>
                    <span className="dc-pricing__kicker-sep" aria-hidden="true">|</span>
                    <span className="dc-pricing__kicker-label">ONE-TIME</span>
                  </p>
                  <h3 className="dc-pricing__tier-name">Audit</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">
                      ${AUDIT_PRICE_USD.toFixed(2)}
                    </span>
                    <span className="dc-pricing__cadence">/ once</span>
                  </p>
                  <p className="dc-pricing__note">
                    Stripe key only · no subscription
                  </p>
                  <div className="dc-pricing__strap-band">
                    <p className="dc-pricing__strap">
                      See what you’re losing from your key alone.
                    </p>
                  </div>
                </header>
                <ul className="dc-pricing__features">
                  <li>5 detectors · 90 days + live subscriptions</li>
                  <li>Dead webhooks, expired coupons, expiring cards</li>
                  <li>Uncollected past-due subscriptions</li>
                  <li>PDF report, ranked by lost revenue</li>
                  <li>No account needed — sign in later to find it</li>
                </ul>
                <span className="dc-pricing__cta">
                  Run an audit
                  <span aria-hidden="true">→</span>
                </span>
                {/* No account needed for the one-time audits — just an empty
                    height-matched spacer so all three CTAs bottom-align with the
                    Monitor card's sign-in line. */}
                {user?.email ? null : (
                  <p className="dc-pricing__cta-spacer" aria-hidden="true" />
                )}
              </AuditTrigger>

              <AuditTrigger
                tier="data"
                className="dc-pricing__tier"
                ariaLabel={`Audit plus Data — Stripe key and your customer CSV, $${AUDIT_CSV_PRICE_USD} one-time`}
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker">
                    <span className="dc-pricing__index">02</span>
                    <span className="dc-pricing__kicker-sep" aria-hidden="true">|</span>
                    <span className="dc-pricing__kicker-label">ONE-TIME · MOST THOROUGH</span>
                  </p>
                  <h3 className="dc-pricing__tier-name">Audit + Data</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">
                      ${AUDIT_CSV_PRICE_USD}
                    </span>
                    <span className="dc-pricing__cadence">/ once</span>
                  </p>
                  <p className="dc-pricing__note">Stripe key + your customer CSV</p>
                  <div className="dc-pricing__strap-band">
                    <p className="dc-pricing__strap">
                      Cross-check Stripe against your own database.
                    </p>
                  </div>
                </header>
                <ul className="dc-pricing__features">
                  <li>All 10 detectors · 90 days + live subscriptions</li>
                  <li>Ghost customers, plan &amp; price drift</li>
                  <li>Dunning gaps and missing charges</li>
                  <li>Everything in Audit, plus a deeper PDF</li>
                  <li>No account needed — sign in later to find it</li>
                </ul>
                <span className="dc-pricing__cta">
                  Run the full audit
                  <span aria-hidden="true">→</span>
                </span>
                {user?.email ? null : (
                  <p className="dc-pricing__cta-spacer" aria-hidden="true" />
                )}
              </AuditTrigger>

              {/* Monitor — the one filled CTA (DESIGN.md). Logged-out clicks go
                  to /signin and return to /?start=monitor (the modal auto-opens
                  in trial mode); signed-in clicks open the trial modal directly.
                  Either way the first scan is FREE behind a card-required trial. */}
              <AuditTrigger
                tier="data"
                {...(user?.email
                  ? { mode: "monitor_trial" as const, email: user.email }
                  : { href: "/signin?next=/?start=monitor" })}
                className="dc-pricing__tier dc-pricing__tier--accent"
                ariaLabel={`Monitor — $${MONITOR_PRICE_USD}/mo continuous monitoring; sign in to run your first audit free, then nightly; ${MONITOR_TRIAL_DAYS}-day trial`}
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker dc-pricing__kicker--rec">
                    <span className="dc-pricing__index">03</span>
                    <span className="dc-pricing__kicker-sep" aria-hidden="true">|</span>
                    <span className="dc-pricing__kicker-label">RECOMMENDED</span>
                  </p>
                  <h3 className="dc-pricing__tier-name">Monitor</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">
                      ${MONITOR_PRICE_USD}
                    </span>
                    <span className="dc-pricing__cadence">/ month</span>
                  </p>
                  <p className="dc-pricing__note">
                    First audit free · {MONITOR_TRIAL_DAYS}-day trial
                  </p>
                  <div className="dc-pricing__strap-band">
                    <p className="dc-pricing__strap">
                      Never check manually again.
                    </p>
                  </div>
                </header>
                <ul className="dc-pricing__features">
                  <li>Your first audit, free — all 10 detectors</li>
                  <li>Then nightly re-checks, automatically</li>
                  <li>Email alert the moment a new loss appears</li>
                  <li>Dashboard with full loss history</li>
                  <li>Read-only key · cancel anytime</li>
                </ul>
                <span className="dc-pricing__cta dc-pricing__cta--accent">
                  Run your first scan
                  <span aria-hidden="true">→</span>
                </span>
                {/* Sign-in is required to start the monitor (the free scan +
                    trial bind to an account). Only surfaced when logged out —
                    a signed-in user goes straight to the trial modal. */}
                {user?.email ? null : <SignInMeta />}
              </AuditTrigger>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="dc-block" aria-labelledby="faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 01 · FAQ</p>
              <h2 id="faq-h2" className="dc-block__h2 dc-block__h2--mono">
                The six things you want to know.
              </h2>
            </div>

            <FaqAccordion items={FAQ} />
          </div>
        </section>
      </main>

      <footer className="dc-foot">
        <div className="dc-container">
          <div className="dc-foot__row dc-foot__row--signature">
            <span className="dc-foot__wordmark">{BRAND_NAME}</span>
            <span className="dc-foot__domain">{BRAND_DOMAIN}</span>
            <nav className="dc-foot__nav" aria-label="Footer">
              <Link href="/detectors">Detectors</Link>
              <Link href="/compare">Compare</Link>
              <Link href="/privacy">Privacy</Link>
              <Link href="/terms">Terms</Link>
            </nav>
            <span className="dc-foot__colophon-line">&copy; 2026 {BRAND_NAME}</span>
          </div>
        </div>
      </footer>
      <AuditModal {...(user?.email ? { initialEmail: user.email } : {})} />
    </div>
  );
}
