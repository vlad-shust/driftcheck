// src/app/account/account-view.tsx
//
// Server-component view for /account. Split out of page.tsx so the
// dev-only /account/sandbox route can render the exact same layout with
// hardcoded mock data, without duplicating the JSX or drifting from prod.
//
// page.tsx owns auth + data loading + the no-workspace short-circuit;
// this component just renders.

import Link from "next/link";
import {
  BRAND_NAME,
  DETECTOR_COUNT_WORD,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
  SUPPORT_EMAIL,
} from "@/lib/brand";
import { openCustomerPortalAction, reuploadCsvAction } from "./actions";
import { AccountMenu } from "./account-menu";
import { AuditModal, AuditTrigger } from "@/app/audit-modal";
import type { AccountSnapshot } from "./account-data";
import type { DriftFinding, Subscription } from "@/lib/db/schema";

type StatusTone = "good" | "accent" | "critical" | "muted";

/** Status dot color + plain-language headline for the statement header. */
function subStatusMeta(sub: Subscription | null): {
  tone: StatusTone;
  headline: string;
} {
  if (!sub) return { tone: "muted", headline: "Setting up your subscription…" };
  if (sub.cancelAtPeriodEnd)
    return { tone: "muted", headline: "Canceling at period end." };
  switch (sub.status) {
    case "active":
      return { tone: "good", headline: "Active subscription." };
    case "trialing":
      return { tone: "accent", headline: "Trial active." };
    case "past_due":
      return { tone: "critical", headline: "Payment past due." };
    case "unpaid":
      return { tone: "critical", headline: "Subscription unpaid." };
    case "canceled":
      return { tone: "muted", headline: "Subscription canceled." };
    case "incomplete":
    case "incomplete_expired":
      return { tone: "muted", headline: "Subscription incomplete." };
    case "paused":
      return { tone: "muted", headline: "Subscription paused." };
    default: {
      const _exhaustive: never = sub.status;
      return { tone: "muted", headline: String(_exhaustive) };
    }
  }
}

export interface AccountViewProps {
  user: { email: string };
  snapshot: AccountSnapshot;
  welcome: boolean;
  reuploaded: boolean;
  errorMsg: string | undefined;
  isStub: boolean;
  /** When true, replace server-action forms with non-submitting buttons. */
  isSandbox?: boolean;
}

export function AccountView({
  user,
  snapshot,
  welcome,
  reuploaded,
  errorMsg,
  isStub,
  isSandbox = false,
}: AccountViewProps): React.ReactNode {
  const sub = snapshot.subscription;
  const job = snapshot.lastMonitorJob;
  const findings = snapshot.topFindings;
  const statusMeta = subStatusMeta(sub);
  // A monitor only exists when there's a subscription Stripe still honors.
  // canceled / incomplete / paused / null → no live monitor, so we must NOT
  // render the monitor statement, the "armed" next-scan, or the CSV form.
  const hasLiveMonitor =
    sub !== null &&
    (sub.status === "active" ||
      sub.status === "trialing" ||
      sub.status === "past_due" ||
      sub.status === "unpaid");
  // The ONLY honest signal of an in-flight checkout is arriving from Stripe's
  // success redirect (?welcome=1). Only then may we say "setting up…".
  const pendingCheckout = welcome && sub === null;
  const monitorHref = snapshot.latestAuditRunId
    ? `/upgrade?audit_run=${snapshot.latestAuditRunId}&email=${encodeURIComponent(user.email)}`
    : "/#pricing";
  const scanSubLine =
    job && job.status === "completed"
      ? `Last scan ${fmtDateTimeUtc(job.createdAt)} · ${
          job.newFindingsCount === 0
            ? "clean"
            : `${job.newFindingsCount} finding${job.newFindingsCount === 1 ? "" : "s"}`
        }`
      : "Nightly check · 06:00 UTC";

  return (
    <div className="dc-page flex flex-1 flex-col">
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <AccountMenu email={user.email} isSandbox={isSandbox} />
          </nav>
        </div>
      </header>

      <main
        className="dc-container"
        style={{ paddingTop: 64, paddingBottom: 96 }}
      >
        {isSandbox ? (
          <div role="status" className="dc-notice dc-notice--sandbox">
            <strong>Sandbox</strong>
            <Link href="/account/sandbox?state=trialing">trialing</Link>
            {" · "}
            <Link href="/account/sandbox?state=active">active</Link>
            {" · "}
            <Link href="/account/sandbox?state=past_due">past_due</Link>
            {" · "}
            <Link href="/account/sandbox?state=canceling">canceling</Link>
            {" · "}
            <Link href="/account/sandbox?state=clean">clean</Link>
          </div>
        ) : null}

        {welcome ? (
          <div role="status" className="dc-notice">
            Trial started. {MONITOR_TRIAL_DAYS} days free, then $
            {MONITOR_PRICE_USD}/mo. Cancel anytime from the billing portal
            before then.
          </div>
        ) : null}
        {reuploaded ? (
          <div role="status" className="dc-notice">
            CSV uploaded. The next nightly scan (06:00 UTC) will use it.
          </div>
        ) : null}
        {errorMsg ? (
          <div role="alert" className="dc-notice dc-notice--alert">
            {errorMsg}
          </div>
        ) : null}

        {isStub && sub ? (
          <div role="alert" className="dc-notice dc-notice--alert">
            <strong>
              Your subscription is active, but the monitor has nothing to
              scan.
            </strong>{" "}
            This happens when the email used at Stripe Checkout differs from
            the one on your audit. Email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and
            we&rsquo;ll merge the accounts. Or run a fresh audit at{" "}
            <Link href="/">the homepage</Link> using the email{" "}
            <code>{user.email}</code>.
          </div>
        ) : null}

        {/* Page header — title left, primary "Run an audit" action right.
            Opens the same intake modal as the landing, email prefilled. */}
        <div className="dc-acct-masthead">
          <h1 className="dc-acct-masthead__title">Your account</h1>
          {!isSandbox ? (
            <AuditTrigger
              tier="key"
              email={user.email}
              className="dc-btn"
              ariaLabel="Run a new audit"
            >
              Run an audit
            </AuditTrigger>
          ) : null}
        </div>

        {/* Monitor chrome only when a live subscription exists. Otherwise:
            a genuine post-checkout race (pendingCheckout) shows "setting up…",
            and everyone else gets a clear "no monitor — start it" card with a
            real CTA (never the misleading monitor dashboard). */}
        {hasLiveMonitor ? (
        <>
        {/* ─── Statement header: subscription status + next scan ──────── */}
        <section className="dc-acct-statement" aria-label="Monitor status">
          <div className="dc-acct-statement__main">
            <p className="dc-acct-statement__eyebrow">Continuous monitor</p>
            <p className="dc-acct-statement__headline">
              <span
                className={`dc-statedot dc-statedot--${statusMeta.tone}`}
                aria-hidden
              />
              {statusMeta.headline}
            </p>
            <p className="dc-acct-statement__detail">
              {sub
                ? renderSubLine(sub)
                : "Stripe hasn't finished propagating your checkout. Refresh in a few seconds."}
            </p>
            {sub ? (
              isSandbox ? (
                <button
                  type="button"
                  className="dc-acct-statement__manage"
                  disabled
                >
                  Manage billing
                </button>
              ) : (
                <form action={openCustomerPortalAction}>
                  <button type="submit" className="dc-acct-statement__manage">
                    Manage billing
                  </button>
                </form>
              )
            ) : null}
          </div>

          <div className="dc-acct-statement__scan">
            <p className="dc-acct-statement__scan-lbl">Next scan</p>
            {snapshot.hasAudit ? (
              <>
                <p className="dc-acct-statement__scan-val">
                  <span className="dc-statedot dc-statedot--armed" aria-hidden />
                  {fmtDateTimeUtc(snapshot.nextScanAt)}
                </p>
                <p className="dc-acct-statement__scan-sub">{scanSubLine}</p>
                {snapshot.latestAuditRunId ? (
                  <span className="dc-acct-statement__scan-links">
                    <Link
                      className="dc-acct-statement__scan-link"
                      href={`/audits/${snapshot.latestAuditRunId}`}
                    >
                      Open last report
                    </Link>
                    <a
                      className="dc-acct-statement__scan-link"
                      href={`/api/audit-runs/${snapshot.latestAuditRunId}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Download PDF
                    </a>
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <p className="dc-acct-statement__scan-val dc-acct-statement__scan-val--idle">
                  Not armed
                </p>
                <p className="dc-acct-statement__scan-sub">
                  Run your first audit — it becomes the monitor&rsquo;s first
                  scan and snapshot.
                </p>
              </>
            )}
          </div>
        </section>

        {/* ─── Update the monitor: CSV re-upload ──────────────────────── */}
        <section
          aria-labelledby="acct-monitor-h2"
          className="dc-block dc-block--account"
        >
          <div className="dc-block__head">
            <p className="dc-block__eyebrow">§ 01 · Update the monitor</p>
            <h2 id="acct-monitor-h2" className="dc-block__h2">
              {snapshot.hasAudit
                ? "Your CSV is a snapshot. Keep it fresh."
                : "Run your first audit to start the monitor."}
            </h2>
            <p className="dc-block__sub">
              {snapshot.hasAudit ? (
                "Your customer CSV is saved, and the monitor reconciles your live Stripe against it every night. Upload a new file only when your customer list changes (new signups, cancellations, plan switches), so the monitor never compares against a stale snapshot."
              ) : (
                <>
                  The monitor scans against the CSV from your most recent
                  audit. Start one on the <Link href="/">homepage</Link> — it
                  takes a couple of minutes.
                </>
              )}
            </p>
          </div>

          {snapshot.hasAudit && !isStub ? (
            <div className="dc-intake">
              {isSandbox ? (
                <div className="dc-form">
                  {snapshot.csvOnFileAt ? (
                    <p className="dc-csv-onfile">
                      <span
                        className="dc-statedot dc-statedot--good"
                        aria-hidden
                      />
                      Customer CSV on file, uploaded{" "}
                      {fmtDate(snapshot.csvOnFileAt)}. The monitor uses it
                      every night.
                    </p>
                  ) : null}
                  <div className="dc-field">
                    <label
                      htmlFor="reupload-csv-sandbox"
                      className="dc-field__lbl"
                    >
                      Upload a replacement
                    </label>
                    <input
                      id="reupload-csv-sandbox"
                      name="csv"
                      type="file"
                      accept=".csv,text/csv"
                      disabled
                      className="dc-fileinput"
                    />
                  </div>
                  <button
                    type="button"
                    className="dc-btn dc-btn--block"
                    disabled
                  >
                    Stage for next scan
                  </button>
                  <p className="dc-form-foot">
                    Replaces the CSV the monitor compares against. The next
                    06:00 UTC scan picks it up automatically.
                  </p>
                </div>
              ) : (
                <form action={reuploadCsvAction} className="dc-form">
                  {snapshot.csvOnFileAt ? (
                    <p className="dc-csv-onfile">
                      <span
                        className="dc-statedot dc-statedot--good"
                        aria-hidden
                      />
                      Customer CSV on file, uploaded{" "}
                      {fmtDate(snapshot.csvOnFileAt)}. The monitor uses it
                      every night.
                    </p>
                  ) : null}
                  <div className="dc-field">
                    <label
                      htmlFor="reupload-csv"
                      className="dc-field__lbl"
                    >
                      Upload a replacement
                    </label>
                    <input
                      id="reupload-csv"
                      name="csv"
                      type="file"
                      accept=".csv,text/csv"
                      required
                      className="dc-fileinput"
                    />
                  </div>
                  <button type="submit" className="dc-btn dc-btn--block">
                    Stage for next scan
                  </button>
                  <p className="dc-form-foot">
                    Replaces the CSV the monitor compares against. The next
                    06:00 UTC scan picks it up automatically.
                  </p>
                </form>
              )}

              <div className="dc-intake-side">
                <dl>
                  <dt>What scans</dt>
                  <dd>
                    The same {DETECTOR_COUNT_WORD} detectors your audit ran: webhooks,
                    subscription and plan drift, ghost customers, dunning,
                    trials, coupons, card-expiry, and uncollected subs. See{" "}
                    <Link href="/detectors">all {DETECTOR_COUNT_WORD}</Link>.
                  </dd>
                  <dt>What you get</dt>
                  <dd>
                    An email only when something new drifts. Findings dedupe
                    across scans, so you hear from us once per problem, and stay
                    silent when nothing&rsquo;s new.
                  </dd>
                  <dt>Read-only &amp; private</dt>
                  <dd>
                    Read-only is enforced by Stripe on the restricted key you
                    gave us, not a promise from us. Your CSV is encrypted at
                    rest; we never write back.
                  </dd>
                </dl>
              </div>
            </div>
          ) : null}
        </section>
        </>
        ) : pendingCheckout ? (
          <section
            className="dc-acct-statement dc-acct-statement--solo"
            aria-label="Monitor status"
          >
            <div className="dc-acct-statement__main">
              <p className="dc-acct-statement__eyebrow">Continuous monitor</p>
              <p className="dc-acct-statement__headline">
                <span className="dc-statedot dc-statedot--muted" aria-hidden />
                Setting up your subscription…
              </p>
              <p className="dc-acct-statement__detail">
                Stripe hasn&rsquo;t finished propagating your checkout. Refresh
                in a few seconds.
              </p>
            </div>
          </section>
        ) : (
          /* No live monitor and not mid-checkout — a clear inactive state with
             a real CTA (B2/B3), not the monitor dashboard. Single-column
             (--solo) with the CTA pulled right on the headline row, so the
             card fills its width instead of leaving the 2-col scan slot dead. */
          <section
            className="dc-acct-statement dc-acct-statement--solo"
            aria-label="Monitor status"
          >
            <div className="dc-acct-statement__main">
              <p className="dc-acct-statement__eyebrow">Continuous monitor</p>
              <div className="dc-acct-statement__headrow">
                <p className="dc-acct-statement__headline">
                  <span className="dc-statedot dc-statedot--muted" aria-hidden />
                  Monitor inactive.
                </p>
                {/* CTA only when an audit exists; running an audit is the
                    top-of-page button, so no duplicate here. */}
                {snapshot.hasAudit ? (
                  isSandbox ? (
                    <button type="button" className="dc-btn" disabled>
                      Start the monitor — ${MONITOR_PRICE_USD}/mo
                    </button>
                  ) : (
                    <Link className="dc-btn" href={monitorHref}>
                      Start the monitor — ${MONITOR_PRICE_USD}/mo
                    </Link>
                  )
                ) : null}
              </div>
              <p className="dc-acct-statement__detail">
                {snapshot.hasAudit
                  ? `You're not subscribed to nightly monitoring. Turn it on to re-check your Stripe every night — $${MONITOR_PRICE_USD}/mo, ${MONITOR_TRIAL_DAYS}-day free trial.`
                  : "Run your first audit, then switch on nightly monitoring to watch the same account for new drift."}
              </p>
            </div>
          </section>
        )}

        {/* ─── Recent findings ───────────────────────────────────────── */}
        {findings.length > 0 ? (
          <section
            aria-labelledby="acct-findings-h2"
            className="dc-block dc-block--account"
          >
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 02 · Top findings</p>
              <h2 id="acct-findings-h2" className="dc-block__h2">
                {findings.length === 1
                  ? "1 open finding"
                  : `${findings.length} open findings`}
              </h2>
              <p className="dc-block__sub">
                Where your live Stripe and your last CSV snapshot disagree,
                ranked by severity. Open the latest report for the Stripe-side
                and CSV-side detail behind each row.
              </p>
            </div>
            <div className="dc-findings">
              {findings.map((f) => (
                <FindingRow key={f.id} f={f} />
              ))}
            </div>
          </section>
        ) : null}

        {/* ─── Audit history ─────────────────────────────────────────── */}
        {snapshot.auditHistory.length > 0 ? (
          <section
            aria-labelledby="acct-history-h2"
            className="dc-block dc-block--account"
          >
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 03 · Audit history</p>
              <h2 id="acct-history-h2" className="dc-block__h2">
                {snapshot.auditHistory.length === 1
                  ? "1 audit on file"
                  : `${snapshot.auditHistory.length} audits on file`}
              </h2>
              <p className="dc-block__sub">
                Every scan on file: your first audit plus each nightly re-run.
                The At-risk column totals that run&rsquo;s directional impact;
                open any report to revisit its findings.
              </p>
            </div>
            <div className="dc-runlist">
              <div className="dc-runlist__head" aria-hidden>
                <span>Date</span>
                <span>Findings</span>
                <span className="dc-runlist__col-risk">At risk</span>
                <span className="dc-runlist__col-report">Report</span>
              </div>
              <ul className="dc-runlist__body">
                {snapshot.auditHistory.map((r) => (
                  <li key={r.id} className="dc-runlist__row">
                    <span className="dc-runlist__date">
                      {fmtDate(r.createdAt)}
                    </span>
                    <span className="dc-runlist__count">
                      {r.findingsCount}{" "}
                      {r.findingsCount === 1 ? "finding" : "findings"}
                    </span>
                    <span className="dc-runlist__risk">
                      {r.totalLeakageCents > 0
                        ? `$${(r.totalLeakageCents / 100).toLocaleString("en-US", {
                            maximumFractionDigits: 0,
                          })}`
                        : "—"}
                    </span>
                    <span className="dc-runlist__actions">
                      <Link
                        className="dc-runlist__link"
                        href={`/audits/${r.id}`}
                      >
                        report
                      </Link>
                      <a
                        className="dc-runlist__link"
                        href={`/api/audit-runs/${r.id}/pdf`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        PDF
                      </a>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
      </main>
      {/* Mounted once so the nav + card AuditTriggers have a dialog to open. */}
      {!isSandbox ? <AuditModal /> : null}
    </div>
  );
}

function renderSubLine(sub: Subscription): string {
  if (sub.status === "trialing" && sub.trialEnd) {
    return `Trial ends ${fmtDate(sub.trialEnd)}. After that, $${MONITOR_PRICE_USD}/mo until you cancel.`;
  }
  if (sub.cancelAtPeriodEnd && sub.currentPeriodEnd) {
    return `Access ends ${fmtDate(sub.currentPeriodEnd)}. No further charges.`;
  }
  if (sub.currentPeriodEnd) {
    return `Next bill: ${fmtDate(sub.currentPeriodEnd)} — $${MONITOR_PRICE_USD}.`;
  }
  return `$${MONITOR_PRICE_USD}/mo. Cancel any time from the billing portal.`;
}

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const DATETIME_FMT = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function fmtDate(d: Date): string {
  return DATE_FMT.format(d);
}
function fmtDateTimeUtc(d: Date): string {
  return DATETIME_FMT.format(d);
}

function FindingRow({ f }: { f: DriftFinding }): React.ReactNode {
  const hasAmount = f.dollarImpactCents > 0;
  const dollars = (f.dollarImpactCents / 100).toFixed(2);
  const rawIds = [f.stripeObjectId, f.csvRowExternalId].filter(
    (v): v is string => Boolean(v),
  );
  const maskedIds = rawIds.map(maskId).join("  ·  ");
  return (
    <div className="dc-finding">
      <div className="dc-finding__main">
        <p className="dc-finding__line1">
          {hasAmount ? (
            <>
              <span
                className="dc-finding__amount"
                aria-label={`$${dollars} estimated impact`}
              >
                ${dollars}
              </span>
              <span className="dc-finding__sep" aria-hidden>
                ·
              </span>
            </>
          ) : null}
          <span className="dc-finding__type">{categoryLabel(f.category)}</span>
        </p>
        {maskedIds ? (
          <span className="dc-finding__id" title={rawIds.join(" · ")}>
            {maskedIds}
          </span>
        ) : null}
      </div>
      <span className={`dc-badge dc-badge--${f.severity}`}>
        {severityLabel(f.severity)}
      </span>
    </div>
  );
}

/** Mask the middle of a Stripe-style id (cus_…, in_…, sub_…) for display,
 *  keeping the prefix + a few leading/trailing chars. Short app ids
 *  (e.g. usr_1001) are left intact. */
function maskId(id: string): string {
  const us = id.indexOf("_");
  const prefix = us >= 0 ? id.slice(0, us + 1) : "";
  const base = us >= 0 ? id.slice(us + 1) : id;
  if (base.length <= 8) return id;
  return `${prefix}${base.slice(0, 4)}••••${base.slice(-4)}`;
}

const CATEGORY_LABEL: Record<DriftFinding["category"], string> = {
  D1: "Webhook silent failure",
  D2: "Webhook delivery failure",
  D3: "Subscription state mismatch",
  D4: "Plan / price drift",
  D5: "Customer-existence drift",
  D6: "Failed-payment / dunning drift",
  D7: "Trial / period drift",
  D8: "Expired coupon still applied",
  D9: "Card expiring soon",
  D10: "Uncollected subscription",
};
function categoryLabel(c: DriftFinding["category"]): string {
  return CATEGORY_LABEL[c];
}
function severityLabel(s: DriftFinding["severity"]): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
