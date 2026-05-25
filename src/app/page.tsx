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
    num: "2 of 7",
    label:
      "detectors run from your Stripe key alone — webhook delivery, stuck-event silent-fail. Attach a CSV to unlock the other 5.",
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
        <strong>restricted key with read-only scopes</strong> on eight
        resources (customers, subscriptions, invoices, charges, events,
        webhook_endpoints, prices, products) and reject anything else on
        submit. Keys are encrypted at rest with libsodium sealed_box; only
        the worker that runs your audit can decrypt them. You can revoke the
        key from your Stripe dashboard at any moment — even mid-audit. We
        never read, write, or move money.
      </>
    ),
  },
  {
    q: "Will you store my CSV?",
    a: (
      <>
        Your CSV is encrypted in your browser with sealed_box before it
        leaves the page. We{" "}
        <strong>hard-delete it after 30 days</strong> on a Supabase lifecycle
        rule. We never share it, analyse it for anything other than your
        audit, or use it to train models. To delete it sooner, remove the
        workspace from your dashboard — the purge runs within 7 days.
      </>
    ),
  },
  {
    q: "How long does the audit take?",
    a: (
      <>
        Under <strong>ten minutes</strong> for the typical 1,000-subscriber
        Stripe account. Larger accounts (10k+ subscribers) can take up to
        45 minutes; the page shows live status while you wait. The PDF is
        emailed via Resend with SPF + DKIM set, so it should land in your
        inbox — if it doesn&apos;t appear in 15 minutes, check spam, and the
        link on the audit-status page works regardless.
      </>
    ),
  },
  {
    q: "What if the audit fails partway through?",
    a: (
      <>
        Each step (Stripe pull, detectors, PDF, email) retries automatically
        up to three times. If a non-critical input fails (e.g. a single
        invoice page errored), the audit completes in{" "}
        <strong>partial-confidence</strong> mode and the PDF labels the
        affected findings. If the whole run fails, we email you a diagnostic
        and you can re-run the audit free from the same form — no charge,
        no penalty.
      </>
    ),
  },
  {
    q: "How is the dollar leakage figure calculated?",
    a: (
      <>
        Per finding: subscriber MRR (from Stripe) × time elapsed since the
        drift started × a confidence multiplier (0.10–0.65 depending on the
        detector). We document the formula on the PDF&apos;s methodology page
        and every figure is traceable to a Stripe row you can verify.{" "}
        <strong>We never invent numbers.</strong>
      </>
    ),
  },
  {
    q: "Will my data be used to train AI?",
    a: (
      <>
        No. We do not train models on customer data, share it with any
        third party (Stripe and your email provider are the only external
        systems we hit), or use it for marketing. Audit-only — purged on
        schedule, and you can delete on demand.
      </>
    ),
  },
  {
    q: "What does $29/mo get me on top of the free audit?",
    a: (
      <>
        Continuous monitoring: hourly delta scans for new findings, nightly
        full reconcile, Slack + email digests, dashboard with ack/dismiss,
        a <strong>quarterly investor-diligence PDF</strong> (signed, dated,
        suitable for a fundraising data room), and a{" "}
        <strong>14-day free trial</strong>. Cancel anytime from your account
        page — no charge before the trial ends, and we&apos;ll refund any
        month on request if the monitor finds zero new leakage.
      </>
    ),
  },
  {
    q: "Is there a money-back guarantee?",
    a: (
      <>
        Yes. If your first free audit doesn&rsquo;t surface at least{" "}
        <strong>$500/mo of recoverable drift</strong>, your first month of
        the monitor is free — email <strong>support@driftcheck.io</strong>{" "}
        within 30 days of starting the subscription and we&apos;ll refund
        it, no questions. We&rsquo;re confident enough to back the claim:
        Stripe&rsquo;s own resources cite EY estimating ~5% of revenue lost
        to leakage industry-wide, and the median Driftcheck audit surfaces
        well above $500 in its first run.
      </>
    ),
  },
  {
    q: "Do I need to upload my app database as a CSV?",
    a: (
      <>
        <strong>No</strong> — but the no-CSV path is narrower. Two of the
        seven detectors run from your Stripe restricted key alone: webhook
        delivery failure (D2, workspace-wide success ratio) and stuck-event
        silent failure (D1, partial confidence — events Stripe fired that
        haven&rsquo;t drained). The five cross-DB detectors (ghost customer,
        subscription state, plan / price, dunning, trial / period drift) need
        the CSV to compare against. If you don&rsquo;t have one handy, leave
        the field blank and the audit still runs on D1 + D2.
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
                <p className="dc-eyebrow">The trust layer for SaaS billing · Read-only · Continuous</p>
                <h1 id="hero-headline" className="dc-display">
                  Some customers stopped paying you months ago. You haven&rsquo;t noticed.
                  <span className="dc-display__accent">
                    An audit, not a fix.
                  </span>
                </h1>
                <p className="dc-lede">
                  Paste a read-only Stripe key and the free{" "}
                  <strong>Stripe Leak Audit</strong> emails a branded PDF of
                  every webhook delivery failure and stuck event in 90 days of
                  your account — typically in under ten minutes. No database
                  required.{" "}
                  <em>Optionally</em>{" "}attach a CSV of your app&rsquo;s
                  subscription state to unlock five more checks
                  (ghost customer, plan, period, dunning, trial drift).
                </p>
                <div className="dc-cta-row">
                  <a href="#audit" className="dc-btn">
                    Paste your Stripe read-only key →
                  </a>
                  <span className="dc-cta-meta">
                    No CSV needed to start · $29/mo monitor · 14-day trial · Find $500/mo of drift or your first month is free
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

        {/* Detector grid */}
        <DetectorCards />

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
                One field is required: a Stripe restricted key with read-only
                scopes. That&rsquo;s enough to surface webhook delivery
                failures and stuck-event silent failures. The CSV field is an{" "}
                <em>optional unlock</em>{" "}for founders who mirror Stripe state
                into their own database — five additional cross-DB detectors
                light up if you attach one. Leave it blank and the audit
                still runs. We&rsquo;ll email the PDF when the scan is done —
                typically under ten minutes for a 1,000-subscriber account.
              </p>
            </div>

            <div className="dc-intake">
              <IntakeForm />

              <div className="dc-intake-side">
                <dl>
                  <dt>From your Stripe key alone</dt>
                  <dd>
                    Webhook delivery failures (D2) and stuck-event silent
                    failures in partial-confidence mode (D1) — events Stripe
                    fired that your endpoints never acknowledged. Two of seven
                    detectors. No CSV needed.
                  </dd>
                  <dt>Unlocked by attaching a CSV</dt>
                  <dd>
                    Ghost customers (D5), subscription state mismatch (D3),
                    plan / price drift (D4), failed-payment / dunning drift
                    (D6), trial / period-end drift (D7). Five more detectors
                    that compare your app database against Stripe. Optional —
                    leave the CSV blank to skip.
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
                    + email digests, quarterly investor-diligence PDF) is
                    optional after the audit, with a 14-day trial.
                  </dd>
                  <dt>Our guarantee</dt>
                  <dd>
                    If your first audit doesn&rsquo;t surface at least{" "}
                    <strong>$500/mo of recoverable drift</strong>, your first
                    month of the monitor is on us — email{" "}
                    {/* keep the email plain so it copy-pastes cleanly */}
                    support@driftcheck.io within 30 days.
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
              <h2 id="faq-h2" className="dc-block__h2 dc-block__h2--mono">
                The nine things you want to know.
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
