// src/app/account/page.tsx
//
// /account — the post-checkout landing page. Entry paths:
//
//  1. From Stripe Checkout: the success_url is /api/billing/redeem-success
//     (Route Handler), which redeems session_id, sets the session cookie,
//     and 302s here with ?welcome=1 already authenticated.
//
//  2. Direct visit with a valid cookie: render the snapshot.
//
// No-auth visitors are bounced to /upgrade. Magic-link sign-in is V1.5.1.

import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BRAND_NAME,
  BRAND_DOMAIN,
  MONITOR_PRICE_USD,
  MONITOR_TRIAL_DAYS,
  SUPPORT_EMAIL,
} from "@/lib/brand";
import { getCurrentUser } from "@/lib/auth/identity";
import {
  defaultAccountDataDeps,
  loadAccountSnapshot,
  NoWorkspaceError,
} from "./account-data";
import {
  openCustomerPortalAction,
  reuploadCsvAction,
  signOutAction,
} from "./actions";
import type { DriftFinding, Subscription } from "@/lib/db/schema";

type SearchParams = Promise<{
  welcome?: string;
  reuploaded?: string;
  error?: string;
}>;

// /account is auth-gated and reads `cookies()` + `searchParams` — Next.js
// would auto-mark it dynamic, but be explicit so future caching changes
// (PPR, ISR defaults) can't accidentally serve a stale snapshot.
export const dynamic = "force-dynamic";

const ERROR_COPY: Record<string, string> = {
  portal_unavailable: `Couldn't open the billing portal. Try again, or email ${SUPPORT_EMAIL}.`,
  no_workspace:
    "We don't see a workspace yet — start with a free audit, then come back here.",
  need_stripe_key:
    "Add your Stripe key by running an audit first; the monitor scans against it.",
  csv_missing: "Pick a CSV file before clicking Upload.",
  csv_too_large: "CSV exceeds the 10 MB limit.",
  csv_malformed:
    "We couldn't parse that CSV. Check headers + try again, or email support.",
  reupload_failed:
    "Upload failed mid-flight. Try again; if it keeps failing, email support.",
  not_configured:
    "The server isn't configured for uploads here. This is on us — please email support.",
  session_redeem_failed:
    "We couldn't confirm your checkout. If your card was charged, email support — we'll sort it.",
  webhook_pending:
    "Stripe is still propagating your checkout. Refresh in a few seconds.",
};

const STATUS_LABEL: Record<Subscription["status"], string> = {
  trialing: "Trialing",
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
  incomplete: "Incomplete",
  incomplete_expired: "Incomplete (expired)",
  unpaid: "Unpaid",
  paused: "Paused",
};

export const metadata = {
  title: `Account — ${BRAND_NAME}`,
  description: `Your ${BRAND_NAME} monitor — subscription, last scan, recent findings.`,
};

export default async function AccountPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;

  // session_id redemption now lives in /api/billing/redeem-success (Route
  // Handler) — by the time the browser lands here, the cookie is set.

  // ── require authenticated user ──────────────────────────────────────────
  const user = await getCurrentUser();
  if (!user) {
    // No magic-link sign-in yet. Send unauth visitors to /upgrade where
    // a fresh checkout grants the session on return. No `?error=` —
    // /upgrade's existing copy ("Start the trial") is already correct
    // context for someone who arrived without a session.
    redirect(`/upgrade`);
  }

  // ── 3. load snapshot ────────────────────────────────────────────────────
  let snapshot: Awaited<ReturnType<typeof loadAccountSnapshot>> | null = null;
  let noWorkspace = false;
  try {
    snapshot = await loadAccountSnapshot(user.id, defaultAccountDataDeps());
  } catch (err) {
    if (err instanceof NoWorkspaceError) {
      // Right after Checkout the webhook may still be propagating
      // (checkout.session.completed → bindWorkspaceForCheckout). Render the
      // "processing" state and let the user refresh — DO NOT redirect, or
      // we infinite-loop between /account and /account?error=no_workspace
      // every time the snapshot still throws.
      noWorkspace = true;
    } else {
      throw err;
    }
  }

  const welcome = sp.welcome === "1";
  const reuploaded = sp.reuploaded === "1";
  const errorMsg = sp.error ? ERROR_COPY[sp.error] : undefined;
  const sub = snapshot?.subscription ?? null;
  const job = snapshot?.lastMonitorJob ?? null;
  const findings = snapshot?.topFindings ?? [];
  const isStub = snapshot ? !snapshot.workspace.stripeKeyEncrypted : false;

  // If the workspace doesn't exist yet (webhook race after checkout), short-
  // circuit the dashboard chrome and show a clear "your trial is starting"
  // panel that auto-refreshes.
  if (noWorkspace) {
    return (
      <div className="dc-page flex flex-1 flex-col">
        <main className="dc-container" style={{ paddingTop: 96, paddingBottom: 96 }}>
          <section className="dc-block">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ Setting up</p>
              <h2 className="dc-block__h2">Your trial is starting…</h2>
              <p className="dc-block__sub">
                Stripe is propagating your checkout to {BRAND_NAME}. This
                usually takes a few seconds. Refresh in a moment.
              </p>
              <p className="dc-block__sub">
                If this page still says &ldquo;starting&rdquo; after a minute,
                email{" "}
                <a className="dc-inline-link" href={`mailto:${SUPPORT_EMAIL}`}>
                  {SUPPORT_EMAIL}
                </a>{" "}
                — we&rsquo;ll sort it out.
              </p>
            </div>
          </section>
        </main>
      </div>
    );
  }
  if (!snapshot) {
    // Type narrowing — unreachable given noWorkspace handling above.
    throw new Error("snapshot missing without NoWorkspaceError");
  }

  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME} · {BRAND_DOMAIN}
        </span>
        <span>Account</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <span className="dc-nav__link" aria-label="Signed-in email">
              {user.email}
            </span>
            <form action={signOutAction}>
              <button
                type="submit"
                className="dc-nav__link"
                style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}
              >
                Sign out
              </button>
            </form>
          </nav>
        </div>
      </header>

      <main className="dc-container" style={{ paddingTop: 64, paddingBottom: 96 }}>
        {welcome ? (
          <div role="status" className="dc-notice">
            Trial started. {MONITOR_TRIAL_DAYS} days, ${MONITOR_PRICE_USD}/mo
            after. No card required until day {MONITOR_TRIAL_DAYS}.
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

        {/*
          Paying-stub recovery banner. Fires when a user has an active
          subscription but their workspace has no Stripe key — this is
          the email-mismatch trap (user changed their email on Stripe's
          hosted Checkout page, so the webhook bound the subscription to
          a fresh stub workspace separate from the audited one). Without
          this banner the user is silently stuck: monitor eligibility
          requires `stripeKeyEncrypted IS NOT NULL`, so the cron never
          scans anything. V1.5 magic-link sign-in is the proper fix.
        */}
        {isStub && sub ? (
          <div role="alert" className="dc-notice dc-notice--alert">
            <strong>Your subscription is active, but the monitor has nothing
            to scan.</strong> This happens when the email used at Stripe
            Checkout differs from the one on your audit. Email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we&rsquo;ll
            merge the accounts. Or re-run a free audit at{" "}
            <Link href="/">the homepage</Link> using the email{" "}
            <code>{user.email}</code>.
          </div>
        ) : null}

        {/* Subscription-active success card. Renders when the row is in
            `active` status — affirmative, minimalist confirmation that the
            card is on file and the subscription is real. Persistent (not
            dismissible) because it doubles as the active-state indicator
            during normal use. Trialing / past_due / canceled use the
            standard §01 block below. */}
        {sub && sub.status === "active" && !sub.cancelAtPeriodEnd ? (
          <div className="dc-success-card" role="status">
            <p className="dc-success-card__eyebrow">
              <span aria-hidden className="dc-success-card__check">
                ✓
              </span>{" "}
              Active subscription
            </p>
            <h2 className="dc-success-card__h">
              You&rsquo;re subscribed to {BRAND_NAME} Monitor.
            </h2>
            <p className="dc-success-card__sub">{renderSubLine(sub)}</p>
          </div>
        ) : null}

        {/* ─── Subscription ──────────────────────────────────────────── */}
        <section aria-labelledby="acct-sub-h2" className="dc-block">
          <div className="dc-block__head">
            <p className="dc-block__eyebrow">§ 01 · Subscription</p>
            <h2 id="acct-sub-h2" className="dc-block__h2">
              {sub
                ? `${STATUS_LABEL[sub.status]}${sub.cancelAtPeriodEnd ? " · canceling at period end" : ""}`
                : "Setting up your subscription…"}
            </h2>
            <p className="dc-block__sub">
              {sub
                ? renderSubLine(sub)
                : "Stripe hasn't finished propagating your checkout. Refresh in a few seconds."}
            </p>
          </div>

          {sub ? (
            <form action={openCustomerPortalAction}>
              <button type="submit" className="dc-btn">
                Manage billing →
              </button>
            </form>
          ) : null}
        </section>

        {/* ─── Scan + re-upload ──────────────────────────────────────── */}
        <section aria-labelledby="acct-scan-h2" className="dc-block">
          <div className="dc-block__head">
            <p className="dc-block__eyebrow">§ 02 · Continuous monitor</p>
            <h2 id="acct-scan-h2" className="dc-block__h2">
              {snapshot.hasAudit
                ? renderScanHeadline(job, snapshot.nextScanAt)
                : "Run your first audit to start the monitor."}
            </h2>
            <p className="dc-block__sub">
              {snapshot.hasAudit ? (
                snapshot.latestAuditRunId ? (
                  <>
                    Latest run:{" "}
                    <Link href={`/audits/${snapshot.latestAuditRunId}`}>
                      open report ↗
                    </Link>
                  </>
                ) : (
                  "Latest run is still processing."
                )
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
              <form action={reuploadCsvAction} className="dc-form">
                <div className="dc-field">
                  <label htmlFor="reupload-csv" className="dc-field__lbl">
                    Re-upload your CSV
                  </label>
                  <input
                    id="reupload-csv"
                    name="csv"
                    type="file"
                    accept=".csv,text/csv"
                    required
                    className="dc-input"
                  />
                </div>
                <button type="submit" className="dc-btn dc-btn--block">
                  Stage for next scan →
                </button>
                <p className="dc-form-foot">
                  The new CSV replaces the one the monitor scans against. The
                  next nightly tick (06:00 UTC) picks it up automatically.
                </p>
              </form>

              <div className="dc-intake-side">
                <dl>
                  <dt>What scans</dt>
                  <dd>
                    Same seven detectors as your free audit. Read-only against
                    your Stripe account — we never write a byte.
                  </dd>
                  <dt>What you get</dt>
                  <dd>
                    Email digest when new findings appear. Silent otherwise.
                  </dd>
                </dl>
              </div>
            </div>
          ) : null}
        </section>

        {/* ─── Recent findings ───────────────────────────────────────── */}
        {findings.length > 0 ? (
          <section aria-labelledby="acct-findings-h2" className="dc-block">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ 03 · Top findings</p>
              <h2 id="acct-findings-h2" className="dc-block__h2">
                {findings.length} unacknowledged
              </h2>
              <p className="dc-block__sub">
                Ranked by severity. Open the latest report for full detail and
                deep links into Stripe + CSV.
              </p>
            </div>
            <div>
              {findings.map((f) => (
                <FindingRow key={f.id} f={f} />
              ))}
            </div>
          </section>
        ) : null}
      </main>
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

function renderScanHeadline(
  job: { status: string; createdAt: Date; newFindingsCount: number } | null,
  nextScanAt: Date,
): string {
  if (!job) {
    return `Next scan: ${fmtDateTimeUtc(nextScanAt)}.`;
  }
  if (job.status === "completed") {
    // `newFindingsCount` is actually the run's TOTAL finding count today
    // (Spec 4 stores `result.findingsCount` here, not a workspace-history
    // delta). Renaming the column / computing the real delta is tracked
    // as a Spec 4 cleanup; this UI copy stays accurate to what the field
    // contains.
    const found = job.newFindingsCount;
    const last = `Last scan ${fmtDateTimeUtc(job.createdAt)}`;
    const next = `next ${fmtDateTimeUtc(nextScanAt)}`;
    if (found === 0) return `${last} — clean. ${next}.`;
    return `${last} — ${found} finding${found === 1 ? "" : "s"}. ${next}.`;
  }
  if (job.status === "failed") {
    return `Last scan failed. Next attempt: ${fmtDateTimeUtc(nextScanAt)}.`;
  }
  return `Scan in progress. Next regular tick: ${fmtDateTimeUtc(nextScanAt)}.`;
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
  const dollars = (f.dollarImpactCents / 100).toFixed(2);
  return (
    <div className="dc-row">
      <div className="dc-row__line1">
        {f.dollarImpactCents > 0 ? (
          <span className="dc-row__amount">${dollars}</span>
        ) : null}
        <span className="dc-row__type">{categoryLabel(f.category)}</span>
        <span className="dc-row__sep">·</span>
        <span className="dc-row__when">{severityLabel(f.severity)}</span>
      </div>
      {f.stripeObjectId || f.csvRowExternalId ? (
        <div className="dc-row__line2">
          {f.stripeObjectId ?? ""}
          {f.stripeObjectId && f.csvRowExternalId ? " · " : ""}
          {f.csvRowExternalId ?? ""}
        </div>
      ) : null}
    </div>
  );
}

const CATEGORY_LABEL: Record<DriftFinding["category"], string> = {
  D1: "Webhook silent failure",
  D2: "Webhook delivery failure",
  D3: "Subscription state mismatch",
  D4: "Plan / price drift",
  D5: "Customer-existence drift",
  D6: "Failed-payment / dunning drift",
  D7: "Trial / period drift",
};
function categoryLabel(c: DriftFinding["category"]): string {
  return CATEGORY_LABEL[c];
}
function severityLabel(s: DriftFinding["severity"]): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
