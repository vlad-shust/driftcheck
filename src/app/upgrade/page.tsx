// src/app/upgrade/page.tsx — pricing + Stripe Checkout handoff.
//
// Server Component. Reads `email`, `audit_run`, `canceled`, `error` from
// searchParams to pre-fill the form and surface return-from-Stripe state.
// Form posts to the Server Action in `./actions.ts` which creates a
// Checkout Session and 302s the browser to Stripe.

import Link from "next/link";
import { BRAND_NAME, BRAND_DOMAIN, MONITOR_PRICE_USD, MONITOR_TRIAL_DAYS } from "@/lib/brand";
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
        <span>{BRAND_NAME} · {BRAND_DOMAIN}</span>
        <span>Monitor — pricing &amp; trial</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">Back to the free audit</Link>
          </nav>
        </div>
      </header>

      <main className="dc-container" style={{ paddingTop: 64, paddingBottom: 96 }}>
        <section aria-labelledby="upgrade-h2" className="dc-block">
          <div className="dc-block__head">
            <p className="dc-block__eyebrow">§ 01 · Continuous monitor</p>
            <h2 id="upgrade-h2" className="dc-block__h2">
              ${MONITOR_PRICE_USD}/mo. {MONITOR_TRIAL_DAYS}-day free trial. No card required.
            </h2>
            <p className="dc-block__sub">
              The same seven detectors that ran on your free audit, now scheduled —
              nightly full reconciles, email digests when something new drifts.
              Cancel any time from the customer portal; we never retry your customers
              or change a single record in your Stripe account.
            </p>
          </div>

          {canceled ? (
            <div role="status" className="dc-notice">
              Checkout canceled — nothing was charged. Pick up where you left off below.
            </div>
          ) : null}

          {errorMsg ? (
            <div role="alert" className="dc-notice dc-notice--alert">
              {errorMsg}
            </div>
          ) : null}

          <div className="dc-intake">
            <form action={createCheckoutAction} className="dc-form">
              <div className="dc-field">
                <label htmlFor="upgrade-email" className="dc-field__lbl">
                  Email
                </label>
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
                  // Stripe Checkout still lets the user edit on Stripe's
                  // hosted page; this only catches the /upgrade side.
                  readOnly={Boolean(auditRunId && emailPrefill)}
                />
              </div>
              {auditRunId ? (
                <input type="hidden" name="auditRunId" value={auditRunId} />
              ) : null}
              <button type="submit" className="dc-btn dc-btn--block">
                Start the {MONITOR_TRIAL_DAYS}-day trial →
              </button>
              <p className="dc-form-foot">
                No card required for the trial. Card prompted on day {MONITOR_TRIAL_DAYS}{" "}
                via the customer portal. Cancel any time.
              </p>
            </form>

            <div className="dc-intake-side">
              <dl>
                <dt>What runs</dt>
                <dd>
                  Nightly full reconcile against the CSV you uploaded for the
                  free audit. Same seven detectors: silent webhooks, delivery
                  failures, subscription state mismatches, plan/price drift,
                  ghost customers, dunning misses, trial / period drift.
                </dd>
                <dt>What you get</dt>
                <dd>
                  Email digest when new findings appear. Stripe Customer Portal
                  for billing. Re-upload your CSV any time from the account page.
                </dd>
                <dt>What we never do</dt>
                <dd>
                  Retry your customers&rsquo; cards. Write a single byte to your
                  Stripe account. Predict churn. Hold the data after cancellation.
                </dd>
              </dl>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
