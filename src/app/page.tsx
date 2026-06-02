// src/app/page.tsx — editorial-statement landing per DESIGN.md.
//
// Brand: Driftcheck (driftcheck.io). Memorable thing: silent revenue leak,
// quiet evidence, Stripe-adjacent calm. The page IS the proof.
//
// Server Component: chrome + copy + grid render on the server. Three client
// islands: <ThemeToggle/>, <LedgerPanel/> (4s tick), <IntakeForm/> (POST to
// /api/audit, redirects to /audits/{auditRunId}).

import Link from "next/link";
import { IntakeForm } from "./intake-form";
import { LedgerPanel } from "@/components/dc/ledger-panel";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { DetectorCards } from "@/components/dc/detector-cards";
import { FaqAccordion } from "@/components/dc/faq-accordion";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  AUDIT_PRICE_USD,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
} from "@/lib/brand";

const ANCHORS: ReadonlyArray<{
  num: string;
  qual?: string;
  label: string;
  href?: string;
  hrefLabel?: string;
}> = [
  {
    num: "5%",
    label:
      "of Stripe webhooks fail silently in a typical month — charges and cancellations your app never hears about.",
  },
  {
    num: "$29,400",
    qual: "/ yr",
    label:
      "what that 5% costs at 1,000 subscribers on a $49 plan: 50 silent failures every month, all year.",
  },
  {
    num: "9 detectors",
    label:
      "webhook fails, ghost customers, plan/price drift, dunning misses, trial leaks, expired coupons, expiring cards. Four run from your key alone; a CSV unlocks the rest.",
    href: "/detectors",
    hrefLabel: "See how each one works",
  },
  {
    num: "Read-only",
    label:
      "a restricted key that physically can’t charge, refund, or edit — Stripe blocks writes, not us. Revoke in one click.",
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
        No. The audit works with just your Stripe key. Adding a CSV of your own data is optional and unlocks more findings (like customers who exist in Stripe but not in your database).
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
    q: "What do I get from the free audit?",
    a: (
      <>
        A clear report of the main silent leaks we found in your Stripe data over the last 90 days, ranked by estimated impact.
      </>
    ),
  },
  {
    q: "Can I try it on test data first?",
    a: (
      <>
        Yes. Flip Stripe to Test mode and paste a <code>rk_test_…</code> key —
        you’ll see exactly what we do against sandbox data before touching
        anything live. <strong>Test-mode audits are always free and you can run
        them as many times as you like.</strong> Your first live audit is free
        too; re-running a live audit later is ${AUDIT_PRICE_USD}.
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
  {
    q: "Is there a guarantee?",
    a: (
      <>
        Yes. If your first audit doesn’t surface at least $500/mo of recoverable issues, your first month of monitoring is free. Just email support@driftcheck.io within 30 days.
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
  no_audit:
    "Run your 30-second audit first — we'll show you what Driftcheck will catch, then you can subscribe.",
  invalid_audit:
    "We couldn't match that audit. Run a fresh one below and we'll take it from there.",
};

export default async function Home({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;
  const bannerCopy =
    sp.from === "upgrade" ? BANNER_COPY[(sp.reason ?? "").toString()] : undefined;

  return (
    <div className="dc-page flex flex-1 flex-col">
      {/* Doc-meta strip */}
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME}
          <span className="dc-doc-meta__sep" aria-hidden />
          {BRAND_DOMAIN}
        </span>
        <span>The trust layer for SaaS billing</span>
      </div>

      {/* Nav */}
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <a className="dc-nav__link dc-nav__link--section" href="#how">How it works</a>
            <a className="dc-nav__link dc-nav__link--section" href="#pricing">Pricing</a>
            <a className="dc-nav__link dc-nav__link--section" href="#faq">FAQ</a>
            <Link className="dc-nav__link dc-nav__link--section" href="/detectors">Detectors</Link>
            <a className="dc-nav__link" href="#audit">Run a free audit</a>
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="dc-hero" aria-labelledby="hero-headline">
          <div className="dc-container">
            <div className="dc-hero__grid">
              <div>
                <p className="dc-eyebrow">Deep Stripe audit</p>
                <h1 id="hero-headline" className="dc-display">
                  Your Stripe is leaking money.
                  <span className="dc-display__accent">
                    You just don’t see it.
                  </span>
                </h1>
                <p className="dc-lede">
                  Small billing problems quietly drain thousands in revenue every year.
                  Run a free audit and see exactly where it’s happening.
                </p>
                <div className="dc-cta-row">
                  <a href="#audit" className="dc-btn">
                    Run free audit
                    <span className="dc-btn__arrow" aria-hidden>
                      →
                    </span>
                  </a>
                  <span className="dc-cta-meta">
                    Read-only key<span className="dc-cta-meta__sep" aria-hidden />A few
                    minutes<span className="dc-cta-meta__sep" aria-hidden />First audit
                    free, no card
                  </span>
                </div>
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
                  <Link className="dc-inline-link dc-proof__link" href={a.href}>
                    {a.hrefLabel ?? "Learn more"} →
                  </Link>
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
                Three steps. Free audit. No card required.
              </h2>
            </div>
            <ol className="dc-how__grid">
              <li className="dc-how__step">
                <span className="dc-how__num">01</span>
                <h3 className="dc-how__title">Connect your Stripe</h3>
                <p className="dc-how__body">
                  Use a read-only key. We can’t change anything, and you can
                  revoke it anytime.
                </p>
              </li>
              <li className="dc-how__step">
                <span className="dc-how__num">02</span>
                <h3 className="dc-how__title">We find the leaks</h3>
                <p className="dc-how__body">
                  We scan the last 90 days of your Stripe data for silent
                  billing problems —{" "}
                  <Link className="dc-inline-link" href="/detectors">
                    across all 9 detectors
                  </Link>
                  .
                </p>
              </li>
              <li className="dc-how__step">
                <span className="dc-how__num">03</span>
                <h3 className="dc-how__title">Get your report</h3>
                <p className="dc-how__body">
                  You’ll receive a clear PDF showing every leak we found,
                  ranked by impact.
                </p>
              </li>
            </ol>
          </div>
        </section>

        {/* Detectors moved lower for clarity */}

        {/* Pricing */}
        <section id="pricing" className="dc-pricing" aria-labelledby="pricing-h2">
          <div className="dc-container">
            <div className="dc-pricing__head">
              <p className="dc-pricing__eyebrow">Pricing</p>
              <h2 id="pricing-h2" className="dc-pricing__h2">
                See the leaks first. Pay only when you want more.
              </h2>
              <p className="dc-pricing__sub">
                Your first audit is free. Re-run it for ${AUDIT_PRICE_USD} any
                time, or let the monitor watch every night — no subscription
                required to start.
              </p>
            </div>

            <div className="dc-pricing__grid">
              <a
                className="dc-pricing__tier"
                href="#audit"
                aria-label="Free Audit — run a free audit"
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker">
                    <span className="dc-pricing__index">01</span>
                    Start here
                  </p>
                  <h3 className="dc-pricing__tier-name">Free Audit</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">$0</span>
                    <span className="dc-pricing__cadence">/ first audit</span>
                  </p>
                  <p className="dc-pricing__note">No card required</p>
                  <p className="dc-pricing__strap">
                    See exactly what’s leaking, right now.
                  </p>
                </header>
                <ul className="dc-pricing__features">
                  <li>All 9 detectors over 90 days</li>
                  <li>Findings ranked by lost revenue</li>
                  <li>PDF report, yours to keep</li>
                  <li>Test-mode runs always free &amp; unlimited</li>
                </ul>
                <span className="dc-pricing__cta">
                  Run a free audit
                  <span aria-hidden="true">→</span>
                </span>
              </a>

              <a
                className="dc-pricing__tier"
                href="#audit"
                aria-label="Audit — run a free audit to start"
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker">
                    <span className="dc-pricing__index">02</span>
                    Pay per run
                  </p>
                  <h3 className="dc-pricing__tier-name">Audit</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">
                      ${AUDIT_PRICE_USD.toFixed(2)}
                    </span>
                    <span className="dc-pricing__cadence">/ audit</span>
                  </p>
                  <p className="dc-pricing__note">One-time · no subscription</p>
                  <p className="dc-pricing__strap">
                    Re-run on your own schedule.
                  </p>
                </header>
                <ul className="dc-pricing__features">
                  <li>Fresh 90-day scan, same 9 detectors</li>
                  <li>Full report re-emailed as a new PDF</li>
                  <li>PDF report each run, yours to keep</li>
                  <li>Pay per run, cancel nothing</li>
                </ul>
                <span className="dc-pricing__cta">
                  Re-run any time
                  <span aria-hidden="true">→</span>
                </span>
              </a>

              <a
                className="dc-pricing__tier dc-pricing__tier--accent"
                href="#audit"
                aria-label="Monitor — run a free audit to start"
              >
                <header className="dc-pricing__tier-head">
                  <p className="dc-pricing__kicker dc-pricing__kicker--rec">
                    <span className="dc-pricing__index">03</span>
                    Recommended
                  </p>
                  <h3 className="dc-pricing__tier-name">Monitor</h3>
                  <p className="dc-pricing__price">
                    <span className="dc-pricing__amount">
                      ${MONITOR_PRICE_USD}
                    </span>
                    <span className="dc-pricing__cadence">/ month</span>
                  </p>
                  <p className="dc-pricing__note">
                    Billed monthly · cancel anytime
                  </p>
                  <p className="dc-pricing__strap">
                    Never check manually again.
                  </p>
                </header>
                <ul className="dc-pricing__features">
                  <li>Automatic nightly scans</li>
                  <li>Email alert the moment a leak appears</li>
                  <li>Dashboard with full leak history</li>
                  <li>{MONITOR_TRIAL_DAYS}-day free trial</li>
                </ul>
                <span className="dc-pricing__cta dc-pricing__cta--accent">
                  Start monitoring
                  <span aria-hidden="true">→</span>
                </span>
              </a>
            </div>

            <div className="dc-pricing__foot">
              <p className="dc-pricing__foot-note">
                No risk. See the actual leaks before you pay for anything.
              </p>
            </div>
          </div>
        </section>

        {/* Audit intake */}
        <section id="audit" className="dc-block" aria-labelledby="audit-h2">
          <div className="dc-container">
            {bannerCopy ? (
              <div role="status" className="dc-notice">
                {bannerCopy}
              </div>
            ) : null}
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 01 · Run a free audit</p>
              <h2 id="audit-h2" className="dc-block__h2">
                Get a statement of every silent leak in 90 days of your Stripe data.
              </h2>
              <p className="dc-block__sub">
                Paste a read-only Stripe key — that alone surfaces the main
                silent leaks. A CSV of your own data is optional and finds more.
              </p>
            </div>

            <div className="dc-intake">
              <IntakeForm />

              <div className="dc-intake-side">
                <dl>
                  <dt>From your Stripe key alone</dt>
                  <dd>
                    Finds the most common silent problems — failed webhooks and
                    stuck events. No CSV needed.
                  </dd>
                  <dt>Adding a CSV (optional)</dt>
                  <dd>
                    Compares your own database against Stripe too, unlocking
                    ghost customers, plan mismatches, and dunning issues.
                  </dd>
                  <dt>How long</dt>
                  <dd>
                    Under 5 minutes. Results appear right here on the page.
                  </dd>
                  <dt>What it costs</dt>
                  <dd>
                    The audit is <strong>free</strong>. Test-mode keys run free
                    and unlimited; your first live audit is free too, and
                    re-running a live audit later is ${AUDIT_PRICE_USD}. Upgrade
                    to continuous monitoring anytime for ${MONITOR_PRICE_USD}/mo
                    ({MONITOR_TRIAL_DAYS}-day free trial).
                  </dd>
                  <dt>Our guarantee</dt>
                  <dd>
                    If your first audit doesn’t surface at least{" "}
                    <strong>$500/mo</strong> of recoverable issues, your first
                    month of monitoring is free — email support@driftcheck.io
                    within 30 days.
                  </dd>
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="dc-block" aria-labelledby="faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 02 · FAQ</p>
              <h2 id="faq-h2" className="dc-block__h2 dc-block__h2--mono">
                The seven things you want to know.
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
    </div>
  );
}
