// src/app/page.tsx — editorial-statement landing per DESIGN.md.
//
// Brand: Driftcheck (driftcheck.io). Memorable thing: silent revenue leak,
// quiet evidence, Stripe-adjacent calm. The page IS the proof.
//
// Server Component: chrome + copy + the centered hero + screenshot wall render
// on the server. Client islands: <ThemeToggle/> and <AuditModal/> (the intake
// form, POST to /api/audit) opened from the pricing cards (<AuditTrigger/>).
// The hero's wall plates are static server-rendered HTML.

import type { Metadata } from "next";
import Link from "next/link";
import { AuditModal, AuditTrigger } from "./audit-modal";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { DetectorCards } from "@/components/dc/detector-cards";
import { FaqAccordion } from "@/components/dc/faq-accordion";
import { getCurrentUser } from "@/lib/auth/identity";
import { faqPageJsonLd } from "@/lib/seo/faq-jsonld";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  BRAND_DESCRIPTION,
  DETECTOR_COUNT,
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
          name: "One-time audit: Stripe key only",
          price: AUDIT_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "One-time audit: Stripe key + CSV",
          price: AUDIT_CSV_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "Monitor: monthly subscription",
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
    num: `${DETECTOR_COUNT} detectors`,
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
          across all {DETECTOR_COUNT} detectors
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

const FAQ: ReadonlyArray<{ q: string; aText: string; a: React.ReactNode }> = [
  {
    q: "Is the Stripe key safe?",
    aText:
      "Yes, and not because we promise it. You give us a read-only restricted key, which physically cannot create a charge, issue a refund, change a subscription, or delete anything; Stripe blocks every write at the API level. We encrypt the key the moment it arrives, never touch card data, and you can revoke it in one click. You can also paste a test-mode key first to verify exactly what we do.",
    a: (
      <>
        Yes — and not because we promise it. You give us a <strong>read-only</strong> restricted key, which physically can’t create a charge, issue a refund, change a subscription, or delete anything; Stripe blocks every write at the API level, so even a compromised Driftcheck couldn’t move a cent. We encrypt the key the moment it arrives, never touch card data, and you can revoke it in one click. Want to verify first? Paste a test-mode key and watch exactly what we do.
      </>
    ),
  },
  {
    q: "Do I have to upload a CSV?",
    aText: `No. The $${AUDIT_PRICE_USD.toFixed(2)} audit runs on your Stripe key alone (5 detectors). Add a CSV of your own customer data, the $${AUDIT_CSV_PRICE_USD} Audit + Data, and we cross-check it to unlock all ${DETECTOR_COUNT} detectors: ghost customers, plan and price drift, and charges that never landed.`,
    a: (
      <>
        No. The ${AUDIT_PRICE_USD.toFixed(2)} audit runs on your Stripe key
        alone (5 detectors). Add a CSV of your own customer data — the $
        {AUDIT_CSV_PRICE_USD}{" "}Audit&nbsp;+&nbsp;Data — and we cross-check it to
        unlock all {DETECTOR_COUNT} detectors: ghost customers, plan and price drift, and
        charges that never landed.
      </>
    ),
  },
  {
    q: "How long does it take?",
    aText:
      "Usually under 5 minutes. Your results appear right here on the page, and we email you the PDF too.",
    a: (
      <>
        Usually under 5 minutes. Your results appear right here on the page,
        and we email you the PDF too.
      </>
    ),
  },
  {
    q: "What do I get?",
    aText:
      "A clear report of the money you are silently losing across the last 90 days of your Stripe activity and every active subscription, ranked by estimated impact, delivered as a PDF and shown right here on the page. You can also try the revenue-leak calculator for a rough number first.",
    a: (
      <>
        A clear report of the money you’re silently losing across the last 90 days of your Stripe activity and every active subscription, ranked by estimated impact, delivered as a PDF and shown right here on the page. Want a rough number first? Try the{" "}
        <Link className="dc-inline-link" href="/tools/stripe-revenue-leak-calculator">
          revenue-leak calculator
        </Link>
        .
      </>
    ),
  },
  {
    q: "Can I try it on test data first?",
    aText:
      "Yes. Flip Stripe to Test mode and paste an rk_test_ key to see exactly what we do against sandbox data before paying for a live run. Test-mode audits are free and unlimited.",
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
    aText:
      "It re-checks your data on a schedule and emails you the moment you start losing money again, so you do not have to keep running manual audits.",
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

/** Stripe's brand mark — a third-party logo for instant "this is about Stripe"
 *  recognition (Marc Lou feedback, 2026-06-10). Updated 2026-06-14 to Stripe's
 *  current mark (their 2024 rebrand: #533AFD squircle + white tilted-card
 *  glyph), copied exactly from stripe.com's live favicon.svg. Logos keep their
 *  native shape + color, so this is exempt from the radius/palette rules
 *  (logged in DESIGN.md). Decorative where the adjacent text already says
 *  "Stripe". */
function StripeMark({ size = 18 }: { size?: number }): React.ReactNode {
  return (
    <svg
      className="dc-stripe-mark"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <rect width="512" height="512" rx="64" fill="#533AFD" />
      <path d="M120 392L392 334.317V120L120 178.357V392Z" fill="#FFFFFF" />
    </svg>
  );
}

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
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: faqPageJsonLd(FAQ.map((f) => ({ q: f.q, a: f.aText }))),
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
        {/* Hero. Centered headline over a Lago-style "wall" of real product
            surfaces (landing redesign 2026-06-15, direction A). Retires the
            split hero (headline + leak-estimator + live ledger panel); the wall
            now carries the proof. The plates are live HTML, so they re-theme via
            --dc-* tokens (a baked screenshot would not). Sanctioned, scoped
            deviations (marketing hero only): soft warm float-shadows + a faint
            corner wash; everything else holds the editorial system. */}
        <section className="dc-hero2" aria-labelledby="hero-headline">
          <div className="dc-hero2__wash" aria-hidden="true" />
          <div className="dc-container dc-hero2__copy">
            <p className="dc-hero2__eyebrow">
              <StripeMark size={15} />
              Deep Stripe audit
            </p>
            <h1 id="hero-headline" className="dc-display">
              {"Your Stripe is losing money"}
              <span className="dc-display__accent">you just can’t see.</span>
            </h1>
            <p className="dc-lede">
              Failed payments, expired cards, plan drift, dead webhooks, stale
              coupons. Each one is revenue you earned but never collected, and
              none of it ever shows up in your MRR.{" "}
              <strong>We surface it all.</strong>
            </p>
            <div className="dc-hero2__cta">
              <a href="#pricing" className="dc-btn dc-btn--hero">
                Find my real number
              </a>
              <Link href="/demo" className="dc-btn dc-btn--ghost dc-btn--hero">
                See a sample report
              </Link>
            </div>
            <p className="dc-cta-meta dc-hero2__trust">
              Read-only Stripe key
              <span className="dc-cta-meta__sep" aria-hidden />
              ~90 seconds
              <span className="dc-cta-meta__sep" aria-hidden />
              test-mode is free to try
            </p>
          </div>

          {/* The wall: what a completed audit actually looks like. */}
          <div className="dc-wall" aria-label="What a completed audit looks like">
            <div className="dc-wall__stage">
              {/* live findings tape (network scope, labeled so its running
                  total can't be misread as the report's $9,313 total) */}
              <section
                className="dc-wall__card dc-wall__card--ledger"
                aria-label="Get email with detailed PDF audit"
              >
                <p className="dcw-cap">Get email with detailed PDF audit</p>
                <div className="dcw-mail2">
                  <div className="dcw-mail2-head">
                    <img className="dcw-mail2-mark" src="/brandmark-book.png" alt="" />
                    <span className="dcw-mail2-from">
                      <b>Driftcheck</b> audits@driftcheck.io
                    </span>
                  </div>
                  <h3 className="dcw-mail2-h">Your audit is ready.</h3>
                  <p className="dcw-mail2-lbl">
                    Estimated leakage · 90 days + active subs
                  </p>
                  <p className="dcw-mail2-amt">$9,313.00</p>
                  <div className="dcw-attach">
                    <span className="dcw-attach-thumb" aria-hidden="true">
                      <span className="dcw-attach-thumb-t">Stripe Leak Audit</span>
                      <span className="dcw-attach-thumb-v">$9,313</span>
                    </span>
                    <span className="dcw-attach-meta">
                      <span className="dcw-attach-name">driftcheck-audit.pdf</span>
                      <span className="dcw-attach-sub">
                        Detailed findings · per customer
                      </span>
                    </span>
                  </div>
                </div>
              </section>

              {/* live scan console — the audit mid-run (staged checklist +
                  live id ticker), reusing the loading-screen motif */}
              <section
                className="dc-wall__card dc-wall__card--exhibit"
                aria-label="Audit scan in progress"
              >
                <div className="dcw-head">
                  <img className="dcw-head__mark" src="/brandmark-book.png" alt="" />
                  <span className="dcw-head__name">Scanning your Stripe</span>
                  <span className="dcw-live">Live</span>
                </div>
                <div className="dcw-scan">
                  <ol className="dcw-scan-stages">
                    <li className="dcw-scan-stage dcw-scan-stage--done"><span className="dcw-scan-mark" aria-hidden="true" />Connecting to Stripe</li>
                    <li className="dcw-scan-stage dcw-scan-stage--done"><span className="dcw-scan-mark" aria-hidden="true" />Pulling 90 days of events</li>
                    <li className="dcw-scan-stage dcw-scan-stage--done"><span className="dcw-scan-mark" aria-hidden="true" />Reconciling against your data</li>
                    <li className="dcw-scan-stage dcw-scan-stage--active"><span className="dcw-scan-mark" aria-hidden="true" />Running the 10 detectors</li>
                    <li className="dcw-scan-stage dcw-scan-stage--idle"><span className="dcw-scan-mark" aria-hidden="true" />Compiling your report</li>
                  </ol>
                  <div className="dcw-scan-ticker" aria-hidden="true">
                    <span className="dcw-scan-ticker-h"><span className="dcw-scan-dot" />Inspecting</span>
                    <span className="dcw-scan-ticker-row">cus_••••4f7n · sub_••••Q2x9</span>
                    <span className="dcw-scan-ticker-row">evt_••••8aL0 · in_••••71Kd</span>
                    <span className="dcw-scan-ticker-row">whk_••••3Kd2 · evt_••••9pV2</span>
                  </div>
                </div>
              </section>

              {/* nightly monitor digest */}
              <section
                className="dc-wall__card dc-wall__card--mail dc-wall__card--soft"
                aria-label="Nightly monitor digest email"
              >
                <div className="dcw-head">
                  <img className="dcw-head__mark" src="/brandmark-book.png" alt="" />
                  <span className="dcw-head__name">Driftcheck</span>
                  <span className="dcw-head__tag">Nightly</span>
                </div>
                <div className="dcw-mbody">
                  <p className="dcw-meta">Monitor · Wed, Jun 15</p>
                  <h3 className="dcw-mh">
                    2 new drifts since your last scan (1 critical).
                  </h3>
                  <div className="dcw-mrow">
                    <span className="dcw-sev">Critical</span>
                    <span className="dcw-cat">Ghost customer</span>
                  </div>
                  <div className="dcw-mrow">
                    <span className="dcw-sev dcw-sev--m">High</span>
                    <span className="dcw-cat">Past-due invoice still counted as MRR</span>
                  </div>
                  <a className="dcw-mcta" href="#">Open dashboard</a>
                </div>
              </section>

              {/* the hero artifact: a completed report */}
              <section
                className="dc-wall__card dc-wall__card--report"
                aria-label="Completed audit report"
              >
                <div className="dcw-head">
                  <img className="dcw-head__mark" src="/brandmark-book.png" alt="" />
                  <span className="dcw-head__name">Audit report</span>
                  <span className="dcw-head__tag dcw-head__tag--ok">Complete</span>
                </div>
                <div className="dcw-rbody">
                  <p className="dcw-lbl">Statement of revenue at risk</p>
                  <div className="dcw-stmt">
                    <div className="dcw-stmt-row">
                      <span className="dcw-stmt-code">D5</span>
                      <span className="dcw-stmt-name">Customer-existence drift</span>
                      <span className="dcw-stmt-amt">$3,420.00</span>
                    </div>
                    <div className="dcw-stmt-row">
                      <span className="dcw-stmt-code">D3</span>
                      <span className="dcw-stmt-name">Subscription state mismatch</span>
                      <span className="dcw-stmt-amt">$2,180.00</span>
                    </div>
                    <div className="dcw-stmt-row">
                      <span className="dcw-stmt-code">D6</span>
                      <span className="dcw-stmt-name">Failed-payment / dunning</span>
                      <span className="dcw-stmt-amt">$1,540.00</span>
                    </div>
                    <div className="dcw-stmt-row">
                      <span className="dcw-stmt-code">D1</span>
                      <span className="dcw-stmt-name">Webhook silent failure</span>
                      <span className="dcw-stmt-amt">$1,130.00</span>
                    </div>
                    <div className="dcw-stmt-row">
                      <span className="dcw-stmt-code dcw-stmt-code--more">+3</span>
                      <span className="dcw-stmt-name">Plan, trial &amp; coupon drift</span>
                      <span className="dcw-stmt-amt">$1,043.00</span>
                    </div>
                    <div className="dcw-stmt-row dcw-stmt-row--info">
                      <span className="dcw-stmt-code">D2</span>
                      <span className="dcw-stmt-name">Webhook delivery failure</span>
                      <span className="dcw-stmt-amt dcw-stmt-amt--na">—</span>
                    </div>
                  </div>
                  <div className="dcw-stmt-dbl" />
                  <div className="dcw-stmt-total">
                    <span>Total at risk</span>
                    <span className="dcw-stmt-total-v">$9,313.00</span>
                  </div>
                  <div className="dcw-stmt-dbl" />
                  <p className="dcw-stmt-foot">
                    12 of 14 findings priced · 90-day window · directional
                  </p>
                </div>
              </section>

              {/* bottom-row depth — two small, half-faded surfaces that fill the
                  empty space below the report and fade into the page via
                  .dc-wall__fade: a single finding (proof) + the reconciliation
                  diff (the wedge). */}
              <section
                className="dc-wall__card dc-wall__card--find dc-wall__card--soft"
                aria-label="A single finding in detail"
              >
                <p className="dcw-cap">One finding · in detail</p>
                <div className="dcw-find">
                  <div className="dcw-find-head">
                    <span className="dcw-find-sev">Critical</span>
                    <span className="dcw-find-amt">$1,840.00</span>
                  </div>
                  <h3 className="dcw-find-name">
                    Ghost customer — paying in Stripe, absent in your DB
                  </h3>
                  <p className="dcw-find-why">
                    Active subscription and <b>$1,840</b> of paid invoices in
                    Stripe, but no row in your customer export.
                  </p>
                  <div className="dcw-find-ids">
                    <span className="dcw-find-id"><span className="dcw-find-id-k">customer</span> cus_••••4f7n</span>
                    <span className="dcw-find-id"><span className="dcw-find-id-k">subscription</span> sub_••••Q2x9</span>
                  </div>
                </div>
              </section>

              <section
                className="dc-wall__card dc-wall__card--trace dc-wall__card--soft"
                aria-label="A silent webhook failure"
              >
                <p className="dcw-cap">One drift · silent webhook</p>
                <div className="dcw-trace">
                  <div className="dcw-trace-line">
                    <span className="dcw-trace-m">POST</span>{" "}
                    <span className="dcw-trace-path">/webhooks/stripe</span>
                  </div>
                  <div className="dcw-trace-line">
                    <span className="dcw-trace-ok">200 OK</span>
                    <span className="dcw-trace-dim">
                      {" "}
                      · 142 ms · customer.subscription.updated
                    </span>
                  </div>
                  <div className="dcw-trace-fail">
                    ✗ never written to your database
                  </div>
                  <p className="dcw-trace-note">
                    Stripe recorded success, so it never retried. Your app
                    silently diverged — the plan change never landed.
                  </p>
                </div>
              </section>
            </div>
            <div className="dc-wall__fade" aria-hidden="true" />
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
                      {a.hrefLabel ?? "Learn more"}
                    </a>
                  ) : (
                    <Link className="dc-inline-link dc-proof__link" href={a.href}>
                      {a.hrefLabel ?? "Learn more"}
                    </Link>
                  )
                ) : null}
              </div>
            ))}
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
                      What your Stripe key reveals on its own.
                    </p>
                  </div>
                </header>
                <ul className="dc-pricing__features">
                  <li>5 detectors · 90 days + live subscriptions</li>
                  <li>Dead webhooks, expired coupons, expiring cards</li>
                  <li>Uncollected past-due subscriptions</li>
                  <li>PDF report, ranked by lost revenue</li>
                  <li>No account needed; sign in later to find it</li>
                </ul>
                <span className="dc-pricing__cta">
                  Run an audit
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
                  <li>All {DETECTOR_COUNT} detectors · 90 days + live subscriptions</li>
                  <li>Ghost customers, plan &amp; price drift</li>
                  <li>Dunning gaps and missing charges</li>
                  <li>Everything in Audit, plus a deeper PDF</li>
                  <li>No account needed; sign in later to find it</li>
                </ul>
                <span className="dc-pricing__cta">
                  Run the full audit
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
                    <span className="dc-pricing__kicker-label">MONITOR</span>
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
                  <li>Your first audit, free, all {DETECTOR_COUNT} detectors</li>
                  <li>Then nightly re-checks, automatically</li>
                  <li>Email alert the moment a new loss appears</li>
                  <li>Dashboard with full loss history</li>
                  <li>Read-only key · cancel anytime</li>
                </ul>
                <span className="dc-pricing__cta dc-pricing__cta--accent">
                  Run your first scan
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
              <Link href="/tools/stripe-revenue-leak-calculator">Calculator</Link>
              <Link href="/compare">Compare alternatives</Link>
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
