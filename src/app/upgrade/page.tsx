// src/app/upgrade/page.tsx — pricing + Stripe Checkout handoff.
//
// Server Component. Reads `email`, `audit_run`, `canceled`, `error` from
// searchParams to pre-fill the form and surface return-from-Stripe state.
// Form posts to the Server Action in `./actions.ts` which creates a
// Checkout Session and 302s the browser to Stripe.

import Link from "next/link";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
} from "@/lib/brand";
import { LedgerPanel } from "@/components/dc/ledger-panel";
import { createCheckoutAction } from "./actions";

type SearchParams = Promise<{
  email?: string;
  audit_run?: string;
  canceled?: string;
  error?: string;
}>;

// /upgrade reads `searchParams` (pre-fill email, error/canceled banners)
// and posts to a Server Action — make the dynamic contract explicit so
// future caching defaults don't accidentally serve stale form state.
export const dynamic = "force-dynamic";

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
  const emailPrefill = (sp.email ?? "").toString();
  const auditRunId = (sp.audit_run ?? "").toString();
  const canceled = sp.canceled === "1";
  const errorCode = (sp.error ?? "").toString();
  const errorMsg = ERROR_COPY[errorCode];

  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME} · {BRAND_DOMAIN}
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
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">
              Back to the free audit
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Notices live above the hero so they don't break the editorial flow. */}
        {canceled || errorMsg ? (
          <div className="dc-container" style={{ paddingTop: 32 }}>
            {canceled ? (
              <div role="status" className="dc-notice">
                Checkout canceled — nothing was charged. Pick up where you left
                off below.
              </div>
            ) : null}
            {errorMsg ? (
              <div role="alert" className="dc-notice dc-notice--alert">
                {errorMsg}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* HERO — editorial statement. Single narrow column, centered visual
            rhythm via the container. No bordered form-card; the form is
            inline below the lede so the page reads like prose, not a pricing
            sheet. */}
        <section className="dc-upgrade2" aria-labelledby="upgrade-h2">
          <div className="dc-container dc-upgrade2__inner">
            <p className="dc-block__eyebrow">§ 01 · Continuous monitor</p>

            <h2 id="upgrade-h2" className="dc-upgrade2__headline">
              A free audit catches what&rsquo;s there today.
              <span className="dc-upgrade2__headline-accent">
                Monitor catches what shows up tomorrow.
              </span>
            </h2>

            <p className="dc-upgrade2__lede">
              The free audit you just ran is a one-time snapshot.{" "}
              {BRAND_NAME}{" "}Monitor runs the same seven detectors every
              night and emails you the moment new drift appears — so a
              webhook that breaks Tuesday morning doesn&rsquo;t bleed revenue
              until you notice on Friday.
            </p>

            <p className="dc-upgrade2__pricestrip">
              <strong>${MONITOR_PRICE_USD} / month</strong>
              <span aria-hidden>{" "}·{" "}</span>
              {MONITOR_TRIAL_DAYS}-day free trial
              <span aria-hidden>{" "}·{" "}</span>
              no card to start
              <span aria-hidden>{" "}·{" "}</span>
              cancel anytime
            </p>

            <form action={createCheckoutAction} className="dc-upgrade2__form">
              <label htmlFor="upgrade-email" className="dc-field__lbl">
                Email
              </label>
              <div className="dc-upgrade2__formrow">
                <input
                  id="upgrade-email"
                  name="email"
                  type="email"
                  required
                  defaultValue={emailPrefill}
                  placeholder="you@yourcompany.com"
                  className="dc-input dc-input--text"
                  autoComplete="email"
                  // Lock the email when /upgrade is reached from a real
                  // audit_run — prevents typos that orphan the audit's
                  // workspace (V1.5 magic-link sign-in is the proper fix).
                  readOnly={Boolean(auditRunId && emailPrefill)}
                />
                {auditRunId ? (
                  <input type="hidden" name="auditRunId" value={auditRunId} />
                ) : null}
                <button type="submit" className="dc-btn">
                  Start the {MONITOR_TRIAL_DAYS}-day trial →
                </button>
              </div>
              <p className="dc-upgrade2__formfoot">
                No card collected for the trial. Card prompted on day{" "}
                {MONITOR_TRIAL_DAYS}{" "}via the Stripe Customer Portal.
                Cancel from the portal — we never touch your customers&rsquo;
                cards.
              </p>
            </form>
          </div>
        </section>

        {/* LIVE WHAT-ARRIVES BAND — same widget the landing uses; here it
            stands in for "this is exactly what the digest will surface". */}
        <section className="dc-upgrade2-live" aria-labelledby="upgrade-live-h3">
          <div className="dc-container">
            <div className="dc-upgrade2-live__head">
              <p className="dc-block__eyebrow">§ 02 · What arrives at 6am UTC</p>
              <h3
                id="upgrade-live-h3"
                className="dc-upgrade2-live__h3"
              >
                The findings, on a schedule.
              </h3>
              <p className="dc-upgrade2-live__sub">
                Below is a live feed of recent drift surfaced across customer
                accounts — the same shape you&rsquo;ll see in the nightly
                email and on your dashboard.
              </p>
            </div>
            <LedgerPanel />
          </div>
        </section>

        {/* TWO-COL TRUST BAND — what runs / what we never do. Terse, no
            "value props" framing. Two columns separated by a hairline. */}
        <section
          className="dc-upgrade2-trust"
          aria-labelledby="upgrade-trust-h3"
        >
          <div className="dc-container">
            <div className="dc-upgrade2-trust__head">
              <p className="dc-block__eyebrow">§ 03 · The fine print</p>
              <h3
                id="upgrade-trust-h3"
                className="dc-upgrade2-trust__h3"
              >
                What we do, and what we never do.
              </h3>
            </div>
            <div className="dc-upgrade2-trust__grid">
              <div className="dc-upgrade2-trust__col">
                <p className="dc-upgrade2-trust__eyebrow">What runs</p>
                <ul className="dc-upgrade2-trust__list">
                  <li>
                    Nightly full reconcile against the CSV from your free audit
                  </li>
                  <li>
                    Same seven detectors — silent webhooks, delivery failures,
                    subscription state, plan / price, ghost customers, dunning,
                    trial / period drift
                  </li>
                  <li>
                    Email digest when new findings appear; silent when nothing
                    changed
                  </li>
                  <li>
                    Re-upload the CSV anytime; next scan picks it up
                  </li>
                </ul>
              </div>
              <div className="dc-upgrade2-trust__col">
                <p className="dc-upgrade2-trust__eyebrow">What we never do</p>
                <ul className="dc-upgrade2-trust__list">
                  <li>Retry your customers&rsquo; cards</li>
                  <li>Write a single byte to your Stripe account</li>
                  <li>Predict churn or score customers</li>
                  <li>Hold your data after you cancel</li>
                  <li>Send marketing email</li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
