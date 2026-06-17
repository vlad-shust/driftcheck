// src/app/upgrade/page.tsx — monitor upsell + Stripe Checkout handoff.
//
// Redesign ("the bridge"): the one-time audit snapshot you already have (left)
// flows into the nightly line that follows (right — a dark "watch" timeline,
// mostly quiet, lighting up only when new drift fires). Then a trimmed
// detection-only trust strip, then pricing + a locked-email checkout form.
//
// The form posts to the Server Action in ./actions.ts, which creates a Checkout
// Session and 302s the browser to Stripe. That action is the source of truth
// for email validation + the audit_run gate; the HTML here is a UX hint only.

import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BRAND_NAME,
  DETECTOR_COUNT,
  DETECTOR_COUNT_WORD,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
} from "@/lib/brand";
import { getCurrentUser } from "@/lib/auth/identity";
import { loadUpgradeSnapshot } from "@/lib/recon/db-adapters";
import { AuditRunId } from "@/lib/types/brand";
import { buildSnapshotView } from "./snapshot-view";
import { createCheckoutAction } from "./actions";

type SearchParams = Promise<{
  email?: string;
  audit_run?: string;
  canceled?: string;
  error?: string;
}>;

// Reads `searchParams` (pre-fill email, error/canceled banners) and posts to a
// Server Action — make the dynamic contract explicit so caching defaults don't
// serve stale form state.
export const dynamic = "force-dynamic";

// /upgrade is reachable only via the audit-completion CTA, which carries a
// UUIDv4 audit_run. Anything else bounces to the homepage.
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
  description: `$${MONITOR_PRICE_USD}/mo continuous Stripe-vs-DB drift monitor with a ${MONITOR_TRIAL_DAYS}-day free trial. No card to start.`,
  alternates: { canonical: "/upgrade" },
};

export default async function UpgradePage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;
  const auditRunId = (sp.audit_run ?? "").toString().trim();

  // Page-level gate: stop cold visitors reaching the form. The audit-completion
  // email/PDF carries a UUIDv4 audit_run; anything missing or malformed bounces
  // to /. The Server Action repeats the check (defense-in-depth).
  //
  // Dev escape: DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE=1 renders the page without a
  // real audit (copy + layout preview only). Submitting is still blocked by the
  // Server Action regardless of this flag.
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
  const locked = Boolean(auditRunId && emailPrefill);

  // Nav: returning customers get an "Account" link, everyone else "Sign in" —
  // same conditional the audit-status + landing navs use. Never let an auth
  // hiccup 500 this page.
  const user = await getCurrentUser().catch(() => null);

  // The left "snapshot you have" panel shows the founder's REAL audit result,
  // not a fabricated figure. Load it from the same run the page is gated on.
  // Read-only and fail-soft: any miss (no row yet, still running, DB blip, dev
  // bypass with no audit_run) falls back to a clearly-labeled example so the
  // layout still renders.
  let snapshot: Awaited<ReturnType<typeof loadUpgradeSnapshot>> = null;
  if (auditRunId && UUID_RE.test(auditRunId)) {
    snapshot = await loadUpgradeSnapshot(AuditRunId(auditRunId)).catch(
      () => null,
    );
  }
  const snap = buildSnapshotView(snapshot);

  return (
    <div className="dc-page dc-up">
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
            {user ? (
              <Link className="dc-nav__signin" href="/account">
                Account
              </Link>
            ) : (
              <Link className="dc-nav__signin" href="/signin">
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main>
        {canceled || errorMsg ? (
          <div className="dc-container" style={{ paddingTop: 24 }}>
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

        {/* Hero — the bridge thesis: you already did the audit, keep watching. */}
        <header className="dc-up__hero" aria-labelledby="upgrade-h1">
          <div className="dc-container">
            <span className="dc-up__kicker">
              <span className="dc-up__kicker-dot" aria-hidden />
              <span className="dc-up__caps">Continuous monitor</span>
            </span>
            <div className="dc-up__hero-grid">
              <h1 id="upgrade-h1" className="dc-up__headline">
                You already did the hard part. <em>Now keep watching.</em>
              </h1>
              <div>
                <p className="dc-up__lede">
                  Your audit was one snapshot.{" "}
                  <strong>
                    The monitor re-runs the same {DETECTOR_COUNT_WORD} detectors
                    every night
                  </strong>{" "}
                  and emails you the morning new drift appears.
                </p>
                <div className="dc-up__stats">
                  <div>
                    <div className="dc-up__stat-n">{DETECTOR_COUNT}</div>
                    <div className="dc-up__stat-l">detectors, re-run nightly</div>
                  </div>
                  <div>
                    <div className="dc-up__stat-n dc-up__stat-n--mono">06:00</div>
                    <div className="dc-up__stat-l">scan, every night UTC</div>
                  </div>
                  <div>
                    <div className="dc-up__stat-n">${MONITOR_PRICE_USD}</div>
                    <div className="dc-up__stat-l">
                      /mo after a {MONITOR_TRIAL_DAYS}-day trial
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* The bridge — snapshot you have → the line that follows. */}
        <section
          className="dc-container dc-up__bridge-sec"
          aria-label="From your audit to the nightly monitor"
        >
          <div className="dc-up__bridge">
            {/* Left: the snapshot you have — the founder's REAL audit result. */}
            <div className="dc-up__panel dc-up__snap">
              <div className="dc-up__panel-head">
                <span className="dc-up__tag">{snap.tag}</span>
                <span className="dc-up__stamp">{snap.stamp}</span>
              </div>
              <div
                className={`dc-up__snap-amt${
                  snap.amountTone === "neutral" ? " dc-up__snap-amt--neutral" : ""
                }`}
              >
                {snap.amount}
              </div>
              <p className="dc-up__snap-cap">{snap.caption}</p>
              {snap.rows.length > 0 ? (
                <div className="dc-up__snap-list">
                  {snap.rows.map((r, i) => (
                    <div className="dc-up__snap-row" key={i}>
                      <span className="dc-up__snap-nm">
                        {r.name}
                        {r.maskedId ? (
                          <span className="dc-up__snap-id">{r.maskedId}</span>
                        ) : null}
                      </span>
                      <span className="dc-up__snap-v">{r.value}</span>
                    </div>
                  ))}
                  {snap.more > 0 ? (
                    <div className="dc-up__snap-more">
                      + {snap.more} more in your full report
                    </div>
                  ) : null}
                </div>
              ) : null}
              <p className="dc-up__snap-foot">
                <span className="dc-up__snap-done" aria-hidden>
                  <CheckIcon />
                </span>
                {snap.foot}
              </p>
            </div>

            {/* Right: the line that follows (dark watch timeline) */}
            <div className="dc-up__panel dc-up__watch">
              <div className="dc-up__panel-head">
                <span className="dc-up__tag">The line that follows</span>
                <span className="dc-up__live">
                  <span className="dc-up__live-dot" aria-hidden />
                  Watching nightly
                </span>
              </div>
              <p className="dc-up__watch-intro">
                Every night at 06:00 UTC the same detectors re-run.{" "}
                <b>Silent when nothing changed.</b> You only hear from us when
                there&rsquo;s something to act on. The nights below are an
                example of what that looks like.
              </p>
              <div className="dc-up__timeline">
                <div className="dc-up__node dc-up__node--quiet">
                  <span className="dc-up__pin" aria-hidden />
                  <div className="dc-up__when">Tonight</div>
                  <div className="dc-up__quietline">
                    <span className="dc-up__z" aria-hidden>
                      &empty;
                    </span>
                    No new drift. No email sent.
                  </div>
                </div>

                <div className="dc-up__node dc-up__node--hit">
                  <span className="dc-up__pin" aria-hidden />
                  <div className="dc-up__when">+6 nights · 06:02 UTC</div>
                  <div className="dc-up__tlcard">
                    <div className="dc-up__tltop">
                      <span className="dc-up__tldet">
                        D1 · new silent webhook fail
                      </span>
                      <span className="dc-up__tlamt">$412.00</span>
                    </div>
                    <div className="dc-up__tlname">
                      A subscription charge never reached your DB.
                    </div>
                    <div className="dc-up__tlid">evt_1Pg0Rd••••mK2v</div>
                    <div className="dc-up__tlemail">
                      <MailIcon /> Emailed to you at 06:04, before your standup.
                    </div>
                  </div>
                </div>

                <div className="dc-up__node dc-up__node--hit">
                  <span className="dc-up__pin" aria-hidden />
                  <div className="dc-up__when">+19 nights · 06:01 UTC</div>
                  <div className="dc-up__tlcard">
                    <div className="dc-up__tltop">
                      <span className="dc-up__tldet">D9 · card expiring soon</span>
                      <span className="dc-up__tlamt">$1,176.00</span>
                    </div>
                    <div className="dc-up__tlname">
                      Two active subs on cards that lapse next month.
                    </div>
                    <div className="dc-up__tlid">
                      cus_Qa14••••pL9c · cus_Qa55••••rT0e
                    </div>
                    <div className="dc-up__tlemail">
                      <MailIcon /> Caught before the renewal failed.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Trust strip — detection only, the wedge made compact. */}
        <section className="dc-up__trust" aria-labelledby="upgrade-trust-h">
          <div className="dc-container">
            <span className="dc-up__caps dc-up__trust-eyebrow">
              Detection only
            </span>
            <h2 id="upgrade-trust-h" className="dc-up__trust-h">
              We detect. <em>You decide.</em>
            </h2>
            <ul className="dc-up__never">
              <li>Never retries or touches your customers&rsquo; cards</li>
              <li>Never writes a byte back to your Stripe</li>
              <li>Never predicts churn or scores customers</li>
              <li>Never keeps your data after you cancel</li>
            </ul>
            <p className="dc-up__readonly">
              Read-only is enforced by Stripe on the key you connected, not a
              promise from us. Cancel from the Stripe Customer Portal anytime.
            </p>
          </div>
        </section>

        {/* Close — pricing + locked-email checkout form. */}
        <section className="dc-up__close" aria-labelledby="upgrade-price-h">
          <div className="dc-container dc-up__close-grid">
            <div className="dc-up__close-left">
              <span className="dc-up__caps dc-up__trust-eyebrow">
                Continuous monitor
              </span>
              <p className="dc-up__price">
                <span id="upgrade-price-h" className="dc-up__price-amt">
                  ${MONITOR_PRICE_USD}
                </span>
                <span className="dc-up__price-per">/ month</span>
              </p>
              <p className="dc-up__price-sub">
                Billed after a <b>{MONITOR_TRIAL_DAYS}-day free trial</b>. No card
                to start; the card is prompted on day {MONITOR_TRIAL_DAYS} via the
                Stripe Customer Portal, where you can also cancel.
              </p>
              <div className="dc-up__incl">
                <details className="dc-up__incl-item">
                  <summary className="dc-up__incl-sum">
                    <span className="dc-up__incl-ic" aria-hidden />
                    <span className="dc-up__incl-t">
                      Nightly reconcile of all {DETECTOR_COUNT_WORD} detectors
                      against your data
                    </span>
                  </summary>
                  <div className="dc-up__incl-body">
                    At 06:00 UTC we re-pull your Stripe and re-run the same{" "}
                    {DETECTOR_COUNT_WORD}{" "}
                    detectors that produced this audit: webhook drops, ghost
                    customers, plan and price drift, dunning,
                    trials, expiring cards, and uncollected subscriptions. The same
                    checks on a schedule, so a new gap can&rsquo;t sit unnoticed for
                    weeks.
                  </div>
                </details>
                <details className="dc-up__incl-item">
                  <summary className="dc-up__incl-sum">
                    <span className="dc-up__incl-ic" aria-hidden />
                    <span className="dc-up__incl-t">
                      An email digest the morning new drift appears, silence
                      otherwise
                    </span>
                  </summary>
                  <div className="dc-up__incl-body">
                    You only hear from us when a detector fires on something new. No
                    new drift, no email. When something does appear, it lands by
                    06:05 UTC with the masked id and the dollar impact, in time for
                    your standup.
                  </div>
                </details>
                <details className="dc-up__incl-item">
                  <summary className="dc-up__incl-sum">
                    <span className="dc-up__incl-ic" aria-hidden />
                    <span className="dc-up__incl-t">
                      A quarterly investor-diligence PDF, <b>signed and dated</b>,
                      for a data room
                    </span>
                  </summary>
                  <div className="dc-up__incl-body">
                    Once a quarter we generate a signed, dated PDF of your
                    billing-integrity posture: what we checked, what drifted, and
                    what&rsquo;s clean. Drop it straight into a data room when you
                    raise or sell.
                  </div>
                </details>
              </div>
            </div>

            <div className="dc-up__close-right">
              <p className="dc-up__form-intro-t">Start where the audit left off.</p>
              <p className="dc-up__form-intro-s">
                Same email, same account, same data. Nothing to re-upload — the
                monitor picks up the audit you already ran.
              </p>

              <form action={createCheckoutAction} className="dc-up__form">
                <label htmlFor="upgrade-email" className="dc-up__field-l">
                  {locked ? "Audit owner email" : "Email"}
                </label>
                <div className="dc-up__field">
                  <input
                    id="upgrade-email"
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    defaultValue={emailPrefill}
                    placeholder="you@yourcompany.com"
                    autoComplete="email"
                    inputMode="email"
                    spellCheck={false}
                    // Lock the email when /upgrade arrives from a real audit_run.
                    // The Server Action overrides whatever we submit with the
                    // audit owner's email anyway, so readonly here is a UX hint.
                    readOnly={locked}
                  />
                  {locked ? (
                    <span className="dc-up__lock" aria-label="Locked to audit owner">
                      <LockIcon />
                      Locked
                    </span>
                  ) : null}
                </div>
                {auditRunId ? (
                  <input type="hidden" name="auditRunId" value={auditRunId} />
                ) : null}
                <p className="dc-up__field-hint">
                  {locked
                    ? "Verified from your audit. The monitor reports to this inbox only."
                    : "We send the nightly digest here."}
                </p>

                <button type="submit" className="dc-up__cta">
                  Start the {MONITOR_TRIAL_DAYS}-day trial
                </button>

                <p className="dc-up__reassure">
                  <ShieldIcon />
                  <span>
                    No card collected for the trial. Cancel from the portal
                    anytime, and we forget your data when you do.
                  </span>
                </p>
              </form>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function CheckIcon(): React.ReactNode {
  return (
    <svg viewBox="0 0 9 9" width="9" height="9" fill="none" aria-hidden>
      <path
        d="M1 4.6 3.4 7 8 1.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MailIcon(): React.ReactNode {
  return (
    <svg viewBox="0 0 14 11" width="13" height="11" fill="none" aria-hidden>
      <rect
        x="0.6"
        y="0.6"
        width="12.8"
        height="9.8"
        rx="1.6"
        stroke="currentColor"
        strokeWidth="1"
      />
      <path
        d="M1.4 1.6 7 5.6l5.6-4"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LockIcon(): React.ReactNode {
  return (
    <svg viewBox="0 0 9 11" width="9" height="11" fill="none" aria-hidden>
      <rect
        x="1"
        y="4.6"
        width="7"
        height="5.6"
        rx="1.2"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <path
        d="M2.6 4.6V3.2a1.9 1.9 0 0 1 3.8 0v1.4"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  );
}

function ShieldIcon(): React.ReactNode {
  return (
    <svg viewBox="0 0 14 16" width="14" height="16" fill="none" aria-hidden>
      <path
        d="M7 1 1 3.4v4.3C1 11.3 3.6 14 7 15c3.4-1 6-3.7 6-7.3V3.4L7 1z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}
