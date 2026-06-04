// src/app/upgrade/page.tsx — pricing + Stripe Checkout handoff.
//
// Editorial pricing page (approved mockup, 2026-05-18). Single-column
// reading rhythm: hero (eyebrow + serif couplet + lede) → pricing card
// (the focal point: $29 / month, features, inline form) → mock email
// preview (what arrives in inbox) → comparison grid (what runs / what
// we never do).
//
// Form posts to the Server Action in ./actions.ts which creates a
// Checkout Session and 302s the browser to Stripe. The Server Action
// is the source of truth for email validation — HTML5 here is a UX
// hint, not a security boundary.

import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
} from "@/lib/brand";
import { createCheckoutAction } from "./actions";

type SearchParams = Promise<{
  email?: string;
  audit_run?: string;
  canceled?: string;
  error?: string;
}>;

// Reads `searchParams` (pre-fill email, error/canceled banners) and posts
// to a Server Action — make the dynamic contract explicit so future
// caching defaults don't accidentally serve stale form state.
export const dynamic = "force-dynamic";

// Matches the action-side check. /upgrade is reachable only via the
// audit-completion CTA, which carries a UUIDv4 audit_run. Anything else
// gets bounced to the homepage.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ERROR_COPY: Record<string, string> = {
  invalid_email: "That email doesn't look right — try again.",
  billing_unconfigured:
    "Billing isn't configured on this environment yet. Email support@driftcheck.io and we'll sort it out.",
  checkout_failed:
    "We couldn't reach Stripe to start your trial. Try again, or email support@driftcheck.io if it keeps happening.",
};

export const metadata = {
  title: `Start the monitor — ${BRAND_NAME}`,
  description: `$${MONITOR_PRICE_USD}/mo continuous Stripe-vs-DB drift monitor with a ${MONITOR_TRIAL_DAYS}-day free trial. No card required.`,
};

export default async function UpgradePage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;
  const auditRunId = (sp.audit_run ?? "").toString().trim();

  // Page-level gate: stop cold visitors from reaching the form at all.
  // The audit-completion email/PDF carries a UUIDv4 audit_run; anything
  // missing or malformed bounces to /. The Server Action repeats the
  // check (defense-in-depth) and validates DB existence.
  //
  // Dev escape: set DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE=1 in .env.local to
  // render the page without a real audit (copy + layout preview only).
  // Explicit opt-in rather than NODE_ENV gating so the e2e suite — which
  // runs the dev server — still exercises the real redirect behavior.
  // Submitting the form is still blocked by the Server Action's audit_run
  // check regardless of this flag.
  const bypassGate =
    process.env["DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE"] === "1";
  if (!auditRunId || !UUID_RE.test(auditRunId)) {
    if (!bypassGate) {
      redirect("/?from=upgrade&reason=no_audit");
    }
  }

  const emailPrefill = (sp.email ?? "").toString();
  const canceled = sp.canceled === "1";
  const errorCode = (sp.error ?? "").toString();
  const errorMsg = ERROR_COPY[errorCode];

  return (
    <div className="dc-page dc-up">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME}<span className="dc-dot"></span>{BRAND_DOMAIN}
        </span>
        <span>Monitor — pricing &amp; trial</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link
            className="dc-wordmark"
            href="/"
            aria-label={`${BRAND_NAME} home`}
          >
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">
              ← Back to the free audit
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {canceled || errorMsg ? (
          <div className="dc-container" style={{ paddingTop: 24 }}>
            {canceled ? (
              <div role="status" className="dc-notice">
                Checkout canceled — nothing was charged. Pick up where you
                left off below.
              </div>
            ) : null}
            {errorMsg ? (
              <div role="alert" className="dc-notice dc-notice--alert">
                {errorMsg}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* §01 — Hero: editorial couplet + lede + pricing card. */}
        <section className="dc-up__hero" aria-labelledby="upgrade-h2">
          <div className="dc-container">
            <span className="dc-up__eyebrow">
              §&nbsp;01<span className="dc-dot"></span>Continuous monitor
            </span>

            <h2 id="upgrade-h2" className="dc-up__headline">
              Catch the next one{" "}
              <em>before it costs you.</em>
            </h2>

            <p className="dc-up__lede">
              Your free audit showed what&rsquo;s already there.{" "}
              {BRAND_NAME}{" "}Monitor runs the same ten detectors every
              night so the next silent webhook, ghost customer, or stuck
              dunning shows up in your inbox the morning it happens — not
              next quarter, when you reconcile.
            </p>

            <div className="dc-up__pricing">
              <p className="dc-up__price">
                <span className="dc-up__price-amount">
                  ${MONITOR_PRICE_USD}
                </span>
                <span className="dc-up__price-cadence">/ month</span>
              </p>
              <p className="dc-up__strap">
                {MONITOR_TRIAL_DAYS}-day free trial
                <span className="dc-dot"></span>no card to start
                <span className="dc-dot"></span>cancel anytime
              </p>

              <ul className="dc-up__features">
                <li>
                  <CheckIcon />
                  <span>
                    Nightly reconcile against your audit&rsquo;s CSV — same
                    10 detectors, same logic
                  </span>
                </li>
                <li>
                  <CheckIcon />
                  <span>
                    Email digest the morning new drift appears; silent when
                    nothing changed
                  </span>
                </li>
                <li>
                  <CheckIcon />
                  <span>
                    Quarterly investor-diligence PDF — signed, dated,
                    suitable for a fundraising data room
                  </span>
                </li>
                <li>
                  <CheckIcon />
                  <span>
                    Cancel from the Stripe Customer Portal — we never touch
                    your customers&rsquo; cards
                  </span>
                </li>
              </ul>

              <div className="dc-up__guarantee">
                <p className="dc-up__guarantee-label">Guarantee</p>
                <p className="dc-up__guarantee-body">
                  Find at least $500/mo of recoverable drift in your first
                  audit, or your first month of the monitor is free.
                </p>
              </div>

              <form action={createCheckoutAction} className="dc-up__form">
                <label htmlFor="upgrade-email" className="dc-up__form-label">
                  Email
                </label>
                <div className="dc-up__form-row">
                  <input
                    id="upgrade-email"
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    defaultValue={emailPrefill}
                    placeholder="you@yourcompany.com"
                    className="dc-up__form-input"
                    autoComplete="email"
                    inputMode="email"
                    spellCheck={false}
                    // Lock the email when /upgrade is reached from a real
                    // audit_run — prevents typos that orphan the audit's
                    // workspace. The Server Action overrides whatever we
                    // submit with the audit_run owner's email anyway, so
                    // readonly here is purely a UX hint.
                    readOnly={Boolean(auditRunId && emailPrefill)}
                  />
                  {auditRunId ? (
                    <input
                      type="hidden"
                      name="auditRunId"
                      value={auditRunId}
                    />
                  ) : null}
                  <button type="submit" className="dc-up__form-btn">
                    Start the {MONITOR_TRIAL_DAYS}-day trial
                    <span className="dc-btn__arrow" aria-hidden>
                      →
                    </span>
                  </button>
                </div>
                <p className="dc-up__form-foot">
                  No card collected for the trial. Card prompted on day{" "}
                  {MONITOR_TRIAL_DAYS}{" "}via the Stripe Customer Portal.
                  Cancel from the portal anytime.
                </p>
              </form>
            </div>
          </div>
        </section>

        {/* §02 — What lands in your inbox. A flat editorial ledger, same
            visual grammar as the hero ledger + audit results table: hairline
            rows, mono firebrick amounts, masked Stripe IDs. */}
        <section className="dc-up__live" aria-labelledby="upgrade-live-h3">
          <div className="dc-container">
            <div className="dc-up__live-head">
              <span className="dc-up__eyebrow">
                §&nbsp;02<span className="dc-dot"></span>What lands in your inbox
              </span>
              <h3 id="upgrade-live-h3" className="dc-up__h3">
                The findings, on a schedule.
              </h3>
              <p className="dc-up__sub">
                A digest from this week — same shape as the free-audit PDF you
                already have. This is what arrives the morning new drift
                appears.
              </p>
            </div>

            <div className="dc-up__digest">
              <div className="dc-up__digest-head">
                <p className="dc-up__digest-label">
                  Nightly monitor<span className="dc-dot"></span>acct_1FM••••E6
                </p>
                <span className="dc-up__digest-from">
                  3 new since last scan
                </span>
              </div>
              <ul className="dc-up__digest-list">
                <li className="dc-up__digest-row">
                  <span className="dc-up__digest-amount">$2,317.00</span>
                  <span className="dc-up__digest-type">
                    Silent webhook fail
                    <span className="dc-up__digest-cadence">nightly</span>
                  </span>
                  <span className="dc-up__digest-id">evt_1Pf6Sc••••YpBb</span>
                </li>
                <li className="dc-up__digest-row">
                  <span className="dc-up__digest-amount">$847.00</span>
                  <span className="dc-up__digest-type">
                    Ghost customer
                    <span className="dc-up__digest-cadence">nightly</span>
                  </span>
                  <span className="dc-up__digest-id">cus_PfXZ••••def1g</span>
                </li>
                <li className="dc-up__digest-row">
                  <span className="dc-up__digest-amount">$1,204.00</span>
                  <span className="dc-up__digest-type">
                    Stuck dunning
                    <span className="dc-up__digest-cadence">nightly</span>
                  </span>
                  <span className="dc-up__digest-id">sub_1Pf6QX••••u4yRh</span>
                </li>
              </ul>
              <span className="dc-up__digest-pdf">
                → Quarterly investor-diligence PDF
              </span>
            </div>

            <p className="dc-up__digest-caption">
              — Same shape as the free-audit PDF you already have —
            </p>
          </div>
        </section>

        {/* §03 — Trust grid. Two cards, asymmetric color marks. */}
        <section className="dc-up__trust" aria-labelledby="upgrade-trust-h3">
          <div className="dc-container">
            <div className="dc-up__trust-head">
              <span className="dc-up__eyebrow">
                §&nbsp;03<span className="dc-dot"></span>The fine print
              </span>
              <h3 id="upgrade-trust-h3" className="dc-up__h3">
                What we do, and what we never do.
              </h3>
            </div>
            <div className="dc-up__trust-grid">
              <div className="dc-up__trust-col dc-up__trust-col--yes">
                <h4 className="dc-up__trust-col-head">What runs</h4>
                <ul>
                  <li>
                    <CheckIcon />
                    <span>
                      Nightly full reconcile against your free-audit CSV
                    </span>
                  </li>
                  <li>
                    <CheckIcon />
                    <span>
                      Same 10 detectors: silent webhook, delivery fail, sub
                      state, plan / price, ghost, dunning, period drift,
                      uncollected subs
                    </span>
                  </li>
                  <li>
                    <CheckIcon />
                    <span>
                      Email digest when new findings appear; silent when
                      nothing changed
                    </span>
                  </li>
                  <li>
                    <CheckIcon />
                    <span>
                      Re-upload the CSV anytime; next scan picks it up
                    </span>
                  </li>
                </ul>
              </div>
              <div className="dc-up__trust-col dc-up__trust-col--no">
                <h4 className="dc-up__trust-col-head">What we never do</h4>
                <ul>
                  <li>
                    <CrossIcon />
                    <span>Retry your customers&rsquo; cards</span>
                  </li>
                  <li>
                    <CrossIcon />
                    <span>Write a single byte to your Stripe account</span>
                  </li>
                  <li>
                    <CrossIcon />
                    <span>Predict churn or score customers</span>
                  </li>
                  <li>
                    <CrossIcon />
                    <span>Hold your data after you cancel</span>
                  </li>
                  <li>
                    <CrossIcon />
                    <span>Send marketing email</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function CheckIcon(): React.ReactNode {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 8.5l3.5 3.5L13 5" />
    </svg>
  );
}

function CrossIcon(): React.ReactNode {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}
