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
import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";

const ANCHORS: ReadonlyArray<{
  num: string;
  qual?: string;
  label: string;
}> = [
  {
    num: "$2,300",
    label: "leaked silently for 11 months — one founder's actual silent webhook fail",
  },
  {
    num: "$29,400",
    qual: "/ yr",
    label: "revenue leak per 1,000 subscribers at a 5% webhook-fail rate",
  },
  {
    num: "7",
    label:
      "detectors: silent-fail, delivery, sub state, plan/price, ghost customer, dunning, trial",
  },
  {
    num: "Read-only",
    label:
      "restricted Stripe key, never write access. Revoke any time.",
  },
];

const FAQ: ReadonlyArray<{ q: string; a: React.ReactNode }> = [
  {
    q: "Is the Stripe key safe?",
    a: (
      <>
        Yes. We require a{" "}
        <strong>restricted key with read-only scopes</strong> and reject
        anything else on submit. Keys are encrypted at rest with libsodium
        sealed_box; only the worker that runs your audit can decrypt. You can
        revoke the key in your Stripe dashboard at any moment.
      </>
    ),
  },
  {
    q: "Will you store my CSV?",
    a: (
      <>
        We encrypt the CSV blob before it touches storage and{" "}
        <strong>hard-delete it after 30 days</strong>. We never share or analyse
        it for any purpose other than your own audit.
      </>
    ),
  },
  {
    q: "How long does the audit take?",
    a: (
      <>
        Under ten minutes for the typical 1,000-subscriber Stripe account. We
        email a link as soon as the PDF is ready.
      </>
    ),
  },
  {
    q: "What does $29/mo get me on top of the free audit?",
    a: (
      <>
        Continuous monitoring: hourly delta scans for new findings, nightly full
        reconcile, Slack + email digests, dashboard with ack/dismiss, and a
        14-day free trial.
      </>
    ),
  },
];

export default function Home(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      {/* Doc-meta strip */}
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>{BRAND_NAME} · {BRAND_DOMAIN}</span>
        <span>Stripe-vs-DB drift detector</span>
      </div>

      {/* Nav */}
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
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
                <p className="dc-eyebrow">Stripe-vs-DB drift detector</p>
                <h1 id="hero-headline" className="dc-display">
                  Stripe says one thing. Your database says another.
                  <span className="dc-display__accent">
                    An audit, not a fix.
                  </span>
                </h1>
                <p className="dc-lede">
                  The free <strong>Stripe Leak Audit</strong> compares 90 days
                  of your Stripe data against your application database and
                  emails a branded PDF of every silent failure, ghost customer,
                  plan mismatch, and dunning miss it found, typically in under
                  10 minutes.
                </p>
                <div className="dc-cta-row">
                  <a href="#audit" className="dc-btn">
                    Paste your Stripe read-only key →
                  </a>
                  <span className="dc-cta-meta">
                    $29/mo continuous monitor · 14-day trial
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
              </div>
            ))}
          </div>
        </section>

        {/* Audit intake */}
        <section id="audit" className="dc-block" aria-labelledby="audit-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 01 · Run a free audit</p>
              <h2 id="audit-h2" className="dc-block__h2">
                Get a statement of every silent leak in 90 days of your Stripe data.
              </h2>
              <p className="dc-block__sub">
                Paste a Stripe restricted key with read-only scopes and (optionally) upload a CSV of your application&rsquo;s subscription state. We&rsquo;ll email the PDF when the scan is done — typically under ten minutes for a 1,000-subscriber account.
              </p>
            </div>

            <div className="dc-intake">
              <IntakeForm />

              <div className="dc-intake-side">
                <dl>
                  <dt>What you get</dt>
                  <dd>
                    A branded PDF listing every silent failure, ghost customer,
                    plan mismatch, and dunning miss with a directional dollar
                    impact. Top-five summary, per-finding deep-link pages,
                    severity rubric.
                  </dd>
                  <dt>How long</dt>
                  <dd>
                    Under ten minutes for a typical 1,000-subscriber Stripe
                    account. We email the PDF when ready — no need to keep
                    this tab open.
                  </dd>
                  <dt>What it costs</dt>
                  <dd>
                    The audit is <strong>free</strong>. The $29/mo continuous
                    monitor (hourly delta scans, nightly full reconcile, Slack
                    + email digests) is optional after the audit, with a
                    14-day trial.
                  </dd>
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="dc-block" aria-labelledby="faq-h2">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 02 · FAQ</p>
              <h2 id="faq-h2" className="dc-block__h2">
                Questions founders ask before pasting a Stripe key.
              </h2>
            </div>

            <dl className="dc-faq__grid">
              {FAQ.map((item) => (
                <div key={item.q} className="dc-faq__item">
                  <dt className="dc-faq__q">{item.q}</dt>
                  <dd className="dc-faq__a">{item.a}</dd>
                </div>
              ))}
            </dl>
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
                <Link href="/api/healthz" prefetch={false}>Status</Link>
              </nav>
              <p className="dc-foot__colophon">
                <span className="dc-foot__colophon-line">&copy; 2026 {BRAND_NAME}</span>
                <span className="dc-foot__colophon-line dc-foot__colophon-line--muted">
                  Independent &middot; Audit-only
                </span>
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
