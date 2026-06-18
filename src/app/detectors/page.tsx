// src/app/detectors/page.tsx — full reference for all 10 detectors + the
// monitor roadmap tile. Linked from the landing detector grid via anchors
// (#d1 … #d7, #monitor). Editorial single-column read.

import Link from "next/link";
import { ThemeToggle } from "@/components/dc/theme-toggle";
import { BRAND_NAME, BRAND_DOMAIN, DETECTOR_COUNT, DETECTOR_COUNT_WORD } from "@/lib/brand";
import { pageMetadata } from "@/lib/seo/page-metadata";

export const metadata = pageMetadata({
  title: `All ${DETECTOR_COUNT} detectors - ${BRAND_NAME}`,
  description:
    "How Driftcheck detects silent Stripe billing leaks: failed webhooks, ghost customers, plan and price drift, dunning gaps, expiring cards, and more.",
  path: "/detectors",
});

interface Detector {
  anchor: string;
  code: string;
  title: string;
  catches: string;
  mechanism: string;
  inputs: string;
  severity: string;
  example: ReadonlyArray<readonly [string, string]>;
}

const DETECTORS: ReadonlyArray<Detector> = [
  {
    anchor: "d1",
    code: "D1",
    title: "Stuck-event silent failure",
    catches:
      "Stripe fired a state-changing event your application database never reflected. Either your webhook handler returned 200 and then crashed silently, or it never received the event and you missed it.",
    mechanism:
      "With a CSV attached we run full-confidence mode: for every state-changing event, we derive what your CSV should now look like (sub created means a row exists; payment succeeded means the row is marked paid) and emit a finding when reality disagrees. Without a CSV we run partial-confidence: any event still showing pending_webhooks > 0 after 24h is flagged as likely silent.",
    inputs: "Stripe events (key-only ok) · optional CSV for full confidence",
    severity: "Critical (payment-related events with missing customer) · High (subscription/customer events) · Medium (partial-confidence)",
    example: [
      ["event_id", "evt_1Q9k…"],
      ["event_type", "invoice.payment_succeeded"],
      ["customer", "cus_R8K2nL…"],
      ["csv_match", "(none — row missing)"],
      ["age", "13d"],
    ],
  },
  {
    anchor: "d2",
    code: "D2",
    title: "Webhook delivery failure",
    catches:
      "The 503s, the timeouts, the silent 5xx’s. We compute a workspace-wide success ratio across every endpoint and every event type Stripe tried to deliver.",
    mechanism:
      "From Stripe’s events API: count drained events (delivered + acknowledged) versus total. Below 95% delivery success across the window we emit a workspace-wide finding. Per-endpoint findings emit at higher confidence when an individual endpoint has elevated failure.",
    inputs: "Stripe events + webhook_endpoints (key-only — no CSV required)",
    severity: "High (≥5% failure rate workspace-wide or per-endpoint)",
    example: [
      ["endpoint", "we_1P4n…"],
      ["events_90d", "4,127"],
      ["failed_or_stuck", "213"],
      ["success_ratio", "0.948"],
    ],
  },
  {
    anchor: "d3",
    code: "D3",
    title: "Subscription state mismatch",
    catches:
      "Two failure modes. Leaked service: your DB says canceled but Stripe says active — they keep paying for something your app already shut off. Phantom paying: your DB says active but Stripe says canceled — they have access but you’re no longer billing them.",
    mechanism:
      "Join Stripe subscriptions to CSV rows by external customer id (or lowercased email). Compare normalized status. We currently flag active ↔ canceled in both directions; active ↔ past_due is left to D6 to avoid double-counting.",
    inputs: "Stripe subscriptions + CSV (required)",
    severity: "Critical (leaked_service — customer still paying) · High (phantom — access without billing)",
    example: [
      ["customer", "cus_4f9p…"],
      ["stripe_status", "active"],
      ["csv_status", "canceled"],
      ["classification", "leaked_service"],
      ["paid_since_cancel", "$58.00 (2 invoices)"],
    ],
  },
  {
    anchor: "d4",
    code: "D4",
    title: "Plan / price drift",
    catches:
      "Your DB’s plan_code and Stripe’s active price ID don’t agree. A migration left one side behind, or a customer was manually moved on one side and not the other. Both numbers look plausible in isolation — the problem is they aren’t the same row.",
    mechanism:
      "We auto-derive a plan_code-to-price_id map per audit (modal price id per plan_code, sample ≥ 3 and modal share ≥ 0.70). For each subscription we check whether the CSV’s plan_code maps to the price Stripe is actually billing. Mismatches emit a finding.",
    inputs: "Stripe subscriptions + CSV with plan_code column + derived map",
    severity: "High",
    example: [
      ["customer", "cus_3r1q…"],
      ["csv_plan_code", "starter"],
      ["expected_price", "price_starter_monthly"],
      ["stripe_price", "price_pro_monthly"],
      ["billed_amount", "$89/mo"],
    ],
  },
  {
    anchor: "d5",
    code: "D5",
    title: "Ghost customer",
    catches:
      "Stripe has them paying — recurring or one-time, at least $0.01 in the last 90 days — but your CSV has no row matching their email. Almost always a signup webhook that returned 200 and then silently failed to insert.",
    mechanism:
      "Email-only match. We lowercase every Stripe customer email and look for it in the CSV email column. Customers with paid invoices in the last 90 days and no match emit a finding. Active subscriptions are critical; one-time-only paid customers are high.",
    inputs: "Stripe customers + paid invoices + CSV (email-matched, lowercased)",
    severity: "Critical (active subscription, no row) · High (one-time only, no row)",
    example: [
      ["customer", "cus_R8K2nL…"],
      ["email", "jane@…"],
      ["paid_90d_cents", "17,400"],
      ["csv_email_match", "none"],
      ["classification", "active"],
    ],
  },
  {
    anchor: "d6",
    code: "D6",
    title: "Dunning / payment-fail drift",
    catches:
      "Stripe has the subscription in past_due or unpaid — the card declined, Smart Retries fired, the customer didn’t fix it. Your DB still marks them active and they still have access to the product.",
    mechanism:
      "Per subscription, compare Stripe status against CSV status. Stripe past_due or unpaid + CSV active produces a finding. We don’t model retry counts or dunning age — the state of the sub in Stripe is the source of truth.",
    inputs: "Stripe subscriptions + CSV (required)",
    severity: "High",
    example: [
      ["customer", "cus_8t5d…"],
      ["stripe_status", "past_due"],
      ["csv_status", "active"],
      ["last_payment_failed", "47d ago"],
    ],
  },
  {
    anchor: "d7",
    code: "D7",
    title: "Trial / period-end drift",
    catches:
      "Either the trial ended in Stripe and your DB still has them as trialing, or a renewal date drifted across the boundary. Churn signals, dunning logic, and renewal reminders all consume these fields — when they disagree, downstream code makes wrong decisions.",
    mechanism:
      "For each subscription: if status is trialing in either source, compare trial_end; otherwise compare current_period_end. A delta of more than 24 hours emits a finding.",
    inputs: "Stripe subscriptions + CSV (required)",
    severity: "High",
    example: [
      ["customer", "cus_6h4p…"],
      ["stripe_trial_end", "2026-04-12"],
      ["csv_trial_end", "2026-04-21"],
      ["delta", "9d (DB late)"],
    ],
  },
  {
    anchor: "d8",
    code: "D8",
    title: "Expired coupon still applied",
    catches:
      "A promo code's redemption window closed, but the discount it created keeps applying to existing subscribers every cycle. The Black Friday code you never turned off is still taking 20% off in March.",
    mechanism:
      "For each active or trialing subscription, inspect its discounts. If the coupon's redeem_by has passed (or Stripe already marked it invalid) yet the discount is still attached, emit a finding. Estimated give-away = amount_off, or percent_off × the item's unit price.",
    inputs: "Stripe subscriptions + coupons (key-only — no CSV)",
    severity: "High",
    example: [
      ["customer", "cus_9x2k…"],
      ["coupon", "BLACKFRIDAY (20% off)"],
      ["redeem_by", "2025-11-30 (passed)"],
      ["still_applied", "yes · $10.00/mo"],
    ],
  },
  {
    anchor: "d9",
    code: "D9",
    title: "Card expiring soon",
    catches:
      "An active subscription's card expires this month or next, with no updated card on file. The next renewal fails silently and you lose a paying customer to involuntary churn.",
    mechanism:
      "For each active or trialing subscription, read the default payment method's card expiry. If it falls in the current or next calendar month (or has already passed), emit a finding. At-risk revenue = the item's unit price × an involuntary-churn factor.",
    inputs: "Stripe subscriptions + payment methods (key-only — no CSV)",
    severity: "High",
    example: [
      ["customer", "cus_4f8p…"],
      ["card", "visa ···· 4242"],
      ["expires", "05/2026 (this month)"],
      ["at_risk", "$29.00/mo"],
    ],
  },
  {
    anchor: "d10",
    code: "D10",
    title: "Uncollected subscription",
    catches:
      "A subscription Stripe still counts toward your MRR but is no longer collecting — status past_due (a payment failed) or unpaid (retries exhausted, service usually still on). It's revenue you're billing on paper while taking in nothing.",
    mechanism:
      "Across every non-canceled subscription, flag any whose status is past_due or unpaid — Stripe's own billing status is the truth, so no app DB is needed. past_due is High (still retrying); unpaid is Critical (retries done). At-risk revenue = the item's unit price × a recovery factor. This is the Stripe-only sibling of D6.",
    inputs: "Stripe subscriptions (key-only — no CSV)",
    severity: "Critical (unpaid) / High (past due)",
    example: [
      ["customer", "cus_Du…60"],
      ["status", "past_due"],
      ["latest_invoice", "open · $0 collected"],
      ["at_risk", "$29.00/period"],
    ],
  },
];

function detectorsItemListJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `${BRAND_NAME} Stripe drift detectors`,
    itemListElement: DETECTORS.map((d, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: `${d.code} - ${d.title}`,
      description: d.catches,
    })),
  });
}

export default function DetectorsPage(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: detectorsItemListJsonLd() }}
      />

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/#pricing">Start your audit</Link>
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main>
        <section className="dc-block" aria-labelledby="detectors-page-h1">
          <div className="dc-container">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">Reference · Detectors</p>
              <h1 id="detectors-page-h1" className="dc-block__h2 dc-block__h2--mono">
                {DETECTOR_COUNT} checks on the boundary between Stripe and your app DB.
              </h1>
              <p className="dc-block__sub">
                Every detector below is deterministic — we never invent
                numbers, never train models on your data. Some checks run on
                Stripe alone (delivery failures, expired coupons, expiring
                cards); the rest compare Stripe against the subscription CSV
                you upload. Either way, every finding in your PDF traces back
                to the exact Stripe row — and, where a CSV is involved, the
                cell that disagrees.
              </p>
            </div>

            <nav className="dc-toc" aria-label="Detectors">
              {DETECTORS.map((d) => (
                <a key={d.anchor} href={`#${d.anchor}`} className="dc-toc__item">
                  <span className="dc-toc__code">{d.code}</span>
                  <span className="dc-toc__title">{d.title}</span>
                </a>
              ))}
            </nav>
          </div>
        </section>

        {DETECTORS.map((d) => (
          <section
            key={d.anchor}
            id={d.anchor}
            className="dc-detector-section"
            aria-labelledby={`${d.anchor}-h2`}
          >
            <div className="dc-container">
              <div className="dc-detector-section__head">
                <span className="dc-detector-section__code">{d.code}</span>
                <h2
                  id={`${d.anchor}-h2`}
                  className="dc-detector-section__title"
                >
                  {d.title}
                </h2>
              </div>

              <div className="dc-detector-section__body">
                <div className="dc-detector-section__col">
                  <p className="dc-detector-section__label">What it catches</p>
                  <p className="dc-detector-section__prose">{d.catches}</p>

                  <p className="dc-detector-section__label">How it works</p>
                  <p className="dc-detector-section__prose">{d.mechanism}</p>
                </div>

                <div className="dc-detector-section__col dc-detector-section__col--meta">
                  <dl className="dc-detector-meta">
                    <dt>Inputs</dt>
                    <dd>{d.inputs}</dd>
                    <dt>Severity</dt>
                    <dd>{d.severity}</dd>
                  </dl>

                  <div className="dc-detector-finding">
                    <p className="dc-detector-section__label">Example finding</p>
                    <dl className="dc-detector-finding__rows">
                      {d.example.map(([k, v]) => (
                        <div key={k} className="dc-detector-finding__row">
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ))}

        <section className="dc-block" aria-label="Run an audit">
          <div className="dc-container">
            <div className="dc-detector-cta">
              <p className="dc-detector-cta__eyebrow">That’s all {DETECTOR_COUNT_WORD}</p>
              <h2 className="dc-detector-cta__h2">
                Run your audit. See where you’re leaking.
              </h2>
              <div className="dc-detector-cta__row">
                <Link href="/#pricing" className="dc-btn">
                  Run my audit
                </Link>
                <span className="dc-detector-cta__meta">
                  No CSV needed to start
                </span>
              </div>
            </div>

            <div className="dc-related">
              <Link href="/tools/stripe-revenue-leak-calculator">
                Revenue-leak calculator
              </Link>
              <Link href="/compare">How Driftcheck compares</Link>
              <Link href="/demo">Sample report</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="dc-foot">
        <div className="dc-container">
          <div className="dc-foot__row">
            <div className="dc-foot__col">
              <Link href="/" className="dc-foot__link">
                Back to {BRAND_DOMAIN}
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
