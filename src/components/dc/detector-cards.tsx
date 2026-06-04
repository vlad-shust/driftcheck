// src/components/dc/detector-cards.tsx — §02 proof-grid of all 10 detectors
// + monitor-roadmap tile. Theme-aware (uses --dc-* tokens), hairline-only
// borders, no shadows. Server component — copy is hard-coded, no state.
//
// Each card links to /detectors#<anchor> for the full reference. Copy
// verified against src/lib/recon/detectors/d{1-7}-*.ts on 2026-05-25.

import Link from "next/link";
import type { ReactNode } from "react";

interface Card {
  code: string;
  anchor: string;
  title: string;
  blurb: string;
  viz: ReactNode;
}

const CARDS: ReadonlyArray<Card> = [
  {
    code: "D1",
    anchor: "d1",
    title: "Stuck-event silent failure",
    blurb:
      "Stripe fired events your app never acted on. Your DB contradicts what Stripe believes happened.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono">invoice.paid</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">DB</span>
          <span className="dc-det__mono dc-det__mono--bad">no row</span>
        </div>
      </div>
    ),
  },
  {
    code: "D2",
    anchor: "d2",
    title: "Webhook delivery failure",
    blurb:
      "Success ratio across every endpoint. The 503s, the timeouts, the silent 5xx’s.",
    viz: (
      <div className="dc-det__bar-row">
        <div className="dc-det__bar" aria-hidden>
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--bad" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
          <span className="dc-det__seg dc-det__seg--good" />
        </div>
        <span className="dc-det__sub dc-det__sub--bad">5% fail</span>
      </div>
    ),
  },
  {
    code: "D3",
    anchor: "d3",
    title: "Subscription state mismatch",
    blurb:
      "Your DB says canceled, Stripe says active — they keep paying. Or vice versa.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">DB</span>
          <span className="dc-det__mono dc-det__mono--bad">canceled</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono dc-det__mono--good">active</span>
        </div>
      </div>
    ),
  },
  {
    code: "D4",
    anchor: "d4",
    title: "Plan / price drift",
    blurb:
      "The plan code in your DB doesn’t map to the price ID Stripe is billing. One side missed the migration.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">DB</span>
          <span className="dc-det__mono dc-det__mono--bad">starter</span>
          <span className="dc-det__sub">$19/mo</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono dc-det__mono--bad">pro_monthly</span>
          <span className="dc-det__sub">$89/mo</span>
        </div>
      </div>
    ),
  },
  {
    code: "D5",
    anchor: "d5",
    title: "Ghost customer",
    blurb:
      "Stripe has them paying — recurring or one-time. No matching email in your CSV. Signup webhook likely silently failed.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono">paid in 90d</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">CSV</span>
          <span className="dc-det__mono dc-det__mono--bad">no email match</span>
        </div>
      </div>
    ),
  },
  {
    code: "D6",
    anchor: "d6",
    title: "Dunning / payment-fail drift",
    blurb:
      "Stripe has the subscription in past_due or unpaid. Your DB still marks it active — they still have access.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono dc-det__mono--bad">past_due</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">DB</span>
          <span className="dc-det__mono dc-det__mono--bad">active</span>
        </div>
      </div>
    ),
  },
  {
    code: "D7",
    anchor: "d7",
    title: "Trial / period-end drift",
    blurb:
      "Trial ended in Stripe, or the renewal date drifted. Your DB still shows the wrong date — churn signals break.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">SP</span>
          <span className="dc-det__mono">trial_end −9d</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">DB</span>
          <span className="dc-det__mono dc-det__mono--bad">still trialing</span>
        </div>
      </div>
    ),
  },
  {
    code: "D8",
    anchor: "d8",
    title: "Expired coupon still applied",
    blurb:
      "A promo code's window closed, but the discount keeps applying. Your Black Friday code is still running in March.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">CO</span>
          <span className="dc-det__mono">redeem_by passed</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">SUB</span>
          <span className="dc-det__mono dc-det__mono--bad">−20% still live</span>
        </div>
      </div>
    ),
  },
  {
    code: "D9",
    anchor: "d9",
    title: "Card expiring soon",
    blurb:
      "An active sub's card expires this month — no backup on file. The next renewal fails and you lose them silently.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">PM</span>
          <span className="dc-det__mono">visa ···· 4242</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">EXP</span>
          <span className="dc-det__mono dc-det__mono--bad">05/2026</span>
        </div>
      </div>
    ),
  },
  {
    code: "D10",
    anchor: "d10",
    title: "Uncollected subscription",
    blurb:
      "A sub Stripe still counts as MRR but isn’t collecting — past due or unpaid. You’re billing it on paper while taking in nothing.",
    viz: (
      <div className="dc-det__rows">
        <div className="dc-det__row">
          <span className="dc-det__label">SUB</span>
          <span className="dc-det__mono">MRR counted</span>
        </div>
        <div className="dc-det__row">
          <span className="dc-det__label">PAY</span>
          <span className="dc-det__mono dc-det__mono--bad">past_due · $0</span>
        </div>
      </div>
    ),
  },
];

export function DetectorCards(): React.ReactNode {
  return (
    <section className="dc-detectors" aria-labelledby="detectors-h2">
      <div className="dc-container">
        <div className="dc-detectors__head">
          <p className="dc-detectors__eyebrow">Detectors · D1–D10</p>
          <h2 id="detectors-h2" className="dc-detectors__h2">
            Every silent way Stripe and your DB stop telling each other the truth.
          </h2>
          <p className="dc-detectors__lede">
            D1, D2, D8, D9 and D10 run from a read-only Stripe key alone. D3
            through D7 unlock when you attach a CSV of your subscription table.
          </p>

          <dl className="dc-detectors__legend" aria-label="Detector evidence labels">
            <div className="dc-detectors__legend-item">
              <dt className="dc-detectors__legend-key">SP</dt>
              <dd className="dc-detectors__legend-val">
                Stripe — what their API says is true.
              </dd>
            </div>
            <div className="dc-detectors__legend-item">
              <dt className="dc-detectors__legend-key">DB</dt>
              <dd className="dc-detectors__legend-val">
                Your application database — what your app believes.
              </dd>
            </div>
            <div className="dc-detectors__legend-item">
              <dt className="dc-detectors__legend-key">CSV</dt>
              <dd className="dc-detectors__legend-val">
                The subscription table you upload at intake.
              </dd>
            </div>
          </dl>
        </div>

        <ul className="dc-detectors__grid">
          {CARDS.map((card) => (
            <li key={card.code} className="dc-det">
              <Link
                href={`/detectors#${card.anchor}`}
                className="dc-det__link"
                aria-label={`${card.code}: ${card.title} — read more`}
              >
                <span className="dc-det__code">{card.code}</span>
                <h3 className="dc-det__title">{card.title}</h3>
                <p className="dc-det__blurb">{card.blurb}</p>
                <div className="dc-det__hairline" aria-hidden />
                <div className="dc-det__viz">{card.viz}</div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
