// src/app/page.tsx — editorial-statement landing per DESIGN.md.
//
// Brand: Driftcheck (driftcheck.io). Memorable thing: silent revenue leak,
// quiet evidence, Stripe-adjacent calm. The page IS the proof.
//
// Server Component: chrome + copy + grid render on the server. Client islands:
// <ThemeToggle/>, <LedgerPanel/> (4s tick), and <AuditModal/> — the intake form
// (POST to /api/audit) now lives in a dialog opened from the pricing cards
// (<AuditTrigger/>), not an inline section.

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
    title: "We find the leaks",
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
        You’ll receive a clear PDF showing every leak we found, ranked by
        impact.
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
        {AUDIT_CSV_PRICE_USD} Audit&nbsp;+&nbsp;Data — and we cross-check it to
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
        A clear report of the silent leaks across the last 90 days of your Stripe activity and every active subscription, ranked by estimated impact — delivered as a PDF and shown right here on the page.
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
        It re-checks your data on a schedule and emails you when new leaks appear, so you don’t have to keep running manual audits.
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
              <p className="dc-eyebrow">Deep Stripe audit</p>
              <span className="dc-hero__live" aria-hidden="true">
                Live
              </span>
            </div>
            <div className="dc-hero__grid">
              <div>
                <h1 id="hero-headline" className="dc-display">
                  {/* nbsp binds "leaking money." so the key word can't orphan
                      alone on line 2; rag settles to "Your Stripe is /
                      leaking money." at every width. */}
                  {"Your Stripe is leaking money."}
                  <span className="dc-display__accent">You just can’t see it.</span>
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
                      See what’s leaking from your key alone.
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
                  <li>Email alert the moment a leak appears</li>
                  <li>Dashboard with full leak history</li>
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
          <div className="dc-foot__row">
            <div className="dc-foot__col dc-foot__col--lead">
              <div className="dc-foot__brand-block">
                <span className="dc-foot__wordmark">{BRAND_NAME}</span>
                <span className="dc-foot__domain">{BRAND_DOMAIN}</span>
              </div>
            </div>
            <div className="dc-foot__col dc-foot__col--meta">
              <nav className="dc-foot__nav" aria-label="Footer">
                <Link href="/privacy">Privacy</Link>
                <Link href="/terms">Terms</Link>
              </nav>
              <p className="dc-foot__colophon">
                <span className="dc-foot__colophon-line">&copy; 2026 {BRAND_NAME}</span>
                <span className="dc-foot__colophon-line dc-foot__colophon-line--muted">
                  Independent &middot; Read-only &middot; Audit-only
                </span>
              </p>
            </div>
          </div>
        </div>
      </footer>
      <AuditModal {...(user?.email ? { initialEmail: user.email } : {})} />
    </div>
  );
}
