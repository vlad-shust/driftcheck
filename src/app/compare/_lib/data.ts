// src/app/compare/_lib/data.ts — content for the /compare/* pages.
//
// Researched + fact-checked 2026-06. Competitor pricing is intentionally
// QUALITATIVE (no hard dollar figures) — published competitor prices drift and
// a wrong/stale number would be both unfair and indefensible. Only Driftcheck's
// own prices are stated exactly. Each page links its sources so every claim is
// verifiable.

import type { ComparisonData } from "./types";

const DC_PRICING = "$12.99 one-time (key) · $20 one-time (key + CSV) · $29/mo monitor";

export const COMPARISONS = {
  baremetrics: {
    slug: "baremetrics",
    competitorLabel: "Baremetrics",
    title: "Baremetrics vs Driftcheck — drift detection vs analytics",
    metaDescription:
      "Baremetrics reports your Stripe metrics and recovers failed payments. Driftcheck detects where Stripe and your own database silently disagree. How they differ.",
    eyebrow: "Compare · Baremetrics",
    h1: "Baremetrics vs Driftcheck",
    intro: [
      "Baremetrics and Driftcheck both connect to Stripe, but they answer different questions. Baremetrics turns your Stripe data into dashboards — MRR, churn, LTV, forecasts — and, through its Recover add-on, chases failed payments for you. Driftcheck does one narrow thing: it compares Stripe against your own application database (or a CSV export) and flags every place the two silently disagree.",
      "An analytics dashboard reconciles Stripe to itself. It can't tell you that Stripe thinks a customer is active while your app cut them off, or that your database still bills a plan Stripe stopped charging. That gap is what Driftcheck reads. The two are complementary: Baremetrics tells you how the business is doing; Driftcheck tells you where the books and the product no longer match.",
    ],
    whatTheyDoLabel: "What Baremetrics does",
    whatTheyDo:
      "Baremetrics is a subscription-analytics platform for Stripe and other payment processors. It connects to your billing system, pulls the data, and renders dozens of metrics — MRR, ARR, churn, LTV, trial conversion — plus forecasting and cancellation-reason analysis. Its Recover add-on runs automated dunning to win back failed payments, and Cancellation Insights collects churn feedback.",
    keyDifference:
      "Baremetrics reads Stripe and reports on it (and Recover acts on failed payments). Driftcheck reads Stripe and your own database and reports only on where they disagree — it never retries a payment, never duns, never predicts churn. It's a read-only reconciliation layer, not a dashboard or a recovery tool.",
    rows: [
      {
        dimension: "Primary job",
        driftcheck: "Detect drift between Stripe and your app DB / CSV",
        competitor: "Report subscription metrics (MRR, churn, LTV, forecasts)",
      },
      {
        dimension: "Acts on findings?",
        driftcheck: "No — detection only. You decide what to do",
        competitor: "Yes, via the Recover add-on: automated dunning + retries",
      },
      {
        dimension: "Data access",
        driftcheck: "Stripe (read-only key) + your own database or CSV",
        competitor: "Stripe and other processors — the billing system, not your app DB",
      },
      {
        dimension: "What it uniquely catches",
        driftcheck:
          "Where Stripe and your DB disagree: ghost customers, subscription-state mismatch, plan/price drift, uncollected subs",
        competitor: "Trends and totals: revenue movements, churn rate, cohort LTV, forecasts",
      },
      {
        dimension: "Failed payments",
        driftcheck: "Flags uncollected / past-due as findings (no action taken)",
        competitor: "Recover actively retries and emails to recover them (add-on)",
      },
      {
        dimension: "Output",
        driftcheck:
          "Ranked PDF of findings, each traced to the Stripe object + the CSV cell that disagrees",
        competitor: "Live dashboards, segments, forecasts, email reports",
      },
      {
        dimension: "Pricing",
        driftcheck: DC_PRICING,
        competitor: "Monthly subscription; Recover is a paid add-on (see baremetrics.com/pricing)",
      },
      {
        dimension: "Who it's for",
        driftcheck: "Solo founders who suspect Stripe and their app are out of sync",
        competitor: "Founders and teams who want metrics, forecasting, and recovery",
      },
    ],
    whenCompetitorHeading: "When Baremetrics is the better fit",
    whenCompetitor:
      "Choose Baremetrics when your main need is visibility and action on your billing data: MRR/ARR/churn/LTV dashboards, cohort and trial analytics, revenue forecasting, churn-reason feedback, or automated failed-payment recovery via Recover. If you want one tool that both reports the numbers and acts on dunning, Baremetrics is the stronger fit — Driftcheck deliberately does none of that.",
    whenDriftcheckHeading: "When Driftcheck fits",
    whenDriftcheck:
      "Choose Driftcheck when you suspect Stripe and your own application database no longer agree — a gap an analytics dashboard, which only reconciles Stripe to itself, can't show you. Driftcheck's 10 deterministic detectors surface ghost customers, subscription-state mismatches, plan/price drift, expired coupons still applied, and uncollected subscriptions, each traced to the exact Stripe object and the CSV cell that disagrees. Many teams run both: Baremetrics for metrics and recovery, Driftcheck as the read-only reconciliation check underneath.",
    faqs: [
      {
        q: "Does Baremetrics already catch billing drift?",
        a: "Not in the same way. Baremetrics reads Stripe and reconciles it to itself for reporting — it doesn't compare Stripe against your own application database, so a mismatch between what Stripe charges and what your app provisions stays invisible to it. That cross-system disagreement is exactly what Driftcheck reads.",
      },
      {
        q: "Is Recover still part of Baremetrics?",
        a: "Yes. Recover is Baremetrics' payment-recovery product — automated dunning and retries on failed payments, offered as a paid add-on. Driftcheck takes the opposite stance: it flags uncollected and past-due subscriptions as findings but never retries or emails customers. You decide what to do.",
      },
      {
        q: "Do I have to pick one?",
        a: "No. They solve different problems and work well side by side. Baremetrics gives you metrics, forecasting, and (with Recover) failed-payment recovery; Driftcheck is a read-only check that finds where Stripe and your database silently disagree.",
      },
    ],
    sources: [
      { label: "Baremetrics pricing", url: "https://baremetrics.com/pricing" },
      {
        label: "Baremetrics Recover",
        url: "https://baremetrics.com/blog/recover-failed-payments-save-lost-revenue",
      },
    ],
  },

  "churnkey-stunning": {
    slug: "churnkey-stunning",
    competitorLabel: "Churnkey / Stunning",
    title: "Churnkey & Stunning alternative? Detection vs recovery",
    metaDescription:
      "Churnkey and Stunning recover failed payments with smart retries and dunning. Driftcheck only detects billing drift — including leaks dunning never sees.",
    eyebrow: "Compare · Churnkey & Stunning",
    h1: "Driftcheck vs Churnkey & Stunning: detection vs recovery",
    intro: [
      "Churnkey and Stunning are failed-payment recovery tools. When a card declines, they act — smart retries, dunning email/SMS sequences, card-update pages, and (for Churnkey) cancel-flow churn deflection — to win the revenue back. They're built to recover money you're already losing on failed charges.",
      "Driftcheck does the opposite job: it only detects. It compares Stripe against your app database (or a CSV) and emails a ranked list of silent billing drift, with evidence for each finding. It never retries a payment, never sends a dunning email, never deflects a cancel. These tools are complementary, not competing — Driftcheck finds the leaks; recovery tools act on them.",
    ],
    whatTheyDoLabel: "What Churnkey & Stunning do",
    whatTheyDo:
      "Churnkey and Stunning are revenue-recovery / dunning platforms that connect to Stripe and act when payments fail. Stunning runs smart retries, customizable dunning email/SMS sequences, pre-dunning for expiring cards, and optimized payment-update pages. Churnkey adds the same recovery engine plus cancel-flow churn deflection (pauses, discounts, win-back offers), A/B testing, and analytics, across Stripe and other billing platforms.",
    keyDifference:
      "Churnkey and Stunning act on failed payments — they retry charges and send dunning to recover revenue. Driftcheck is detection-only: it surfaces billing drift with evidence and never touches your billing. Recovery tools fix what they can see (a failed charge); Driftcheck also catches leaks dunning never sees — plan/price drift, ghost customers, webhook gaps, subscription-state mismatch — because those aren't payment failures at all.",
    rows: [
      {
        dimension: "Primary job",
        driftcheck: "Detect billing drift between Stripe and your app DB, with evidence",
        competitor: "Recover revenue from failed payments via retries + dunning",
      },
      {
        dimension: "Acts on findings?",
        driftcheck: "No — detection only. Never retries, duns, or deflects churn",
        competitor: "Yes — smart retries, dunning email/SMS; Churnkey also deflects cancels",
      },
      {
        dimension: "Data access",
        driftcheck: "Stripe (read-only key) + your app DB / a CSV you upload",
        competitor: "Stripe (read + write, to retry charges) and other billing platforms",
      },
      {
        dimension: "What it uniquely catches",
        driftcheck:
          "Plan/price drift, ghost customers, webhook gaps, subscription-state mismatch — leaks dunning never sees",
        competitor: "Failed/declined charges and at-risk cancellations — the recovery surface",
      },
      {
        dimension: "Setup",
        driftcheck: "Paste a read-only Stripe key; optionally upload a CSV of your DB",
        competitor: "Connect Stripe, configure retry rules + dunning templates (+ cancel flow)",
      },
      {
        dimension: "Pricing",
        driftcheck: DC_PRICING,
        competitor: "Monthly subscription that scales with MRR / churn volume (see each tool)",
      },
      {
        dimension: "Who it's for",
        driftcheck: "Solo founders who want to know exactly what's wrong before acting",
        competitor: "Teams that want recovery automated — retries and dunning on autopilot",
      },
    ],
    whenCompetitorHeading: "When Churnkey or Stunning is the better fit",
    whenCompetitor:
      "Choose Churnkey or Stunning when your main problem is failed payments and you want recovery automated. If cards are declining and you want retries, dunning email/SMS, and card-update pages running on autopilot without building it yourself, these tools are exactly right — involuntary churn from failed payments is a real, large share of churn (Stripe reports roughly a quarter of lapsed subscriptions trace to payment failures), and recovering it is their core competency. Pick Churnkey if you also want cancel-flow deflection and deeper analytics; pick Stunning for a lean, Stripe-focused dunning tool.",
    whenDriftcheckHeading: "When Driftcheck fits",
    whenDriftcheck:
      "Use Driftcheck when you suspect revenue is leaking but dunning isn't catching it — because the problem isn't a failed charge. A customer on the wrong (cheaper) plan, a ghost customer active in your app but not billed in Stripe, a webhook that silently failed so your DB and Stripe disagree, an expired coupon still applied — none of these trigger a dunning sequence, because no payment failed. Driftcheck finds them with evidence tracing to the exact Stripe object and the CSV cell that disagrees. Many teams run both: Driftcheck as the detection layer, a recovery tool as the action layer.",
    faqs: [
      {
        q: "Is Driftcheck a replacement for Churnkey or Stunning?",
        a: "No. Churnkey and Stunning recover failed payments by retrying charges and sending dunning. Driftcheck only detects billing drift and never acts on it. If you want automated recovery, you want them. They're complementary: Driftcheck finds leaks (including ones dunning never sees), recovery tools act on failed charges.",
      },
      {
        q: "Does Driftcheck retry payments or send dunning emails?",
        a: "No — and it never will. That's the wedge. Driftcheck is detection-only: read-only Stripe access, no retries, no dunning, no churn prediction. It surfaces what's wrong with evidence and leaves the action to you (or to a recovery tool).",
      },
      {
        q: "Can I use Driftcheck alongside a recovery tool?",
        a: "Yes — that's the intended setup. Run a recovery tool to win back failed payments, and run Driftcheck to catch the leaks recovery tools can't see: plan/price drift, ghost customers, subscription-state mismatch, and silent webhook failures. Detection layer plus action layer.",
      },
    ],
    sources: [
      { label: "Churnkey", url: "https://churnkey.co/" },
      { label: "Stunning", url: "https://stunning.co/" },
      {
        label: "Stripe — Involuntary churn 101",
        url: "https://stripe.com/resources/more/involuntary-churn-101-what-it-is-why-it-happens-and-seven-ways-to-reduce-it",
      },
    ],
  },

  "stripe-billing-alerts": {
    slug: "stripe-billing-alerts",
    competitorLabel: "Stripe native",
    title: "Stripe Billing alerts vs Driftcheck — drift detection",
    metaDescription:
      "Stripe's native alerts show what's in Stripe. Driftcheck cross-checks Stripe against your app database to catch silent drift Stripe can't see.",
    eyebrow: "Compare · Stripe native tooling",
    h1: "Stripe's built-in tools vs Driftcheck",
    intro: [
      "Stripe's native tooling — Billing, Smart Retries, billing and usage alerts, the Dashboard, Workbench, and Sigma — is genuinely good, free or low-cost, and the right place to run anything that lives inside Stripe. If a card fails, Stripe retries it. If a webhook delivery fails, Workbench shows you. None of that is what Driftcheck does.",
      "The gap is everything Stripe can't see: your own application database. Stripe knows its own state perfectly, but it has no idea what your app recorded. Driftcheck cross-checks Stripe against your DB (or a CSV export) to surface the silent drift between the two — the ghost customer Stripe still bills but your app deactivated, the webhook your app returned 200 for and then silently failed to process, the plan your app thinks is Pro while Stripe charges Starter. Detection only: Driftcheck never retries, never duns, never predicts churn.",
    ],
    whatTheyDoLabel: "What Stripe's built-in tools do",
    whatTheyDo:
      "Stripe natively offers Smart Retries (automatic, AI-timed retries of failed subscription payments), billing and usage alerts on meter thresholds, the Dashboard's revenue-recovery views, Workbench for webhook delivery monitoring and manual event re-sends, and Sigma for SQL queries over your Stripe data. Together these run and report on everything happening inside Stripe.",
    keyDifference:
      "Stripe's tools see only Stripe's own data. They can tell you a webhook delivery returned a 2xx, but not whether your app actually persisted the event; they can show a subscription's status, but not that your app DB disagrees. Driftcheck is a detection-only layer that compares Stripe against your app database to find that cross-system drift — then hands you evidence, never acting on it.",
    rows: [
      {
        dimension: "Primary job",
        driftcheck: "Cross-check Stripe against your app DB and report drift",
        competitor: "Run and report on billing inside Stripe",
      },
      {
        dimension: "Acts on findings?",
        driftcheck: "No — detection only; you decide what to do",
        competitor: "Yes — Smart Retries auto-retries failed payments, sends dunning",
      },
      {
        dimension: "Data access",
        driftcheck: "Stripe (read-only key) + your DB or CSV export",
        competitor: "Stripe-only — no view into your application database",
      },
      {
        dimension: "Webhook coverage",
        driftcheck: "Flags events your app returned 200 for but silently failed to process",
        competitor: "Workbench shows HTTP delivery status; can't see post-200 app failures",
      },
      {
        dimension: "What it uniquely catches",
        driftcheck: "Ghost customers, Stripe-vs-app plan/price mismatch, app-side state drift",
        competitor: "Failed card payments, delivery failures, usage threshold breaches",
      },
      {
        dimension: "Evidence",
        driftcheck: "Each finding traces to the exact Stripe object + the CSV cell that disagrees",
        competitor: "Full Stripe-side audit trail; Sigma for ad-hoc SQL",
      },
      {
        dimension: "Pricing",
        driftcheck: DC_PRICING,
        competitor: "Retries, alerts & Workbench included with Stripe; Sigma is usage-priced",
      },
      {
        dimension: "Who it's for",
        driftcheck: "Solo founders worried Stripe and their app have silently diverged",
        competitor: "Anyone running billing on Stripe — essentially all Stripe users",
      },
    ],
    whenCompetitorHeading: "When Stripe's own tools are all you need",
    whenCompetitor:
      "Stripe's native tools are the right choice — and usually all you need — when the problem lives inside Stripe. Use Smart Retries and dunning to actually recover failed payments, billing/usage alerts to fire on meter thresholds, Workbench to monitor and re-send webhook deliveries, and Sigma to query your Stripe data directly. They're built in, mostly free, and Driftcheck does none of this. If you only need to know and act on what's happening in Stripe, you don't need a separate tool.",
    whenDriftcheckHeading: "When Driftcheck fits",
    whenDriftcheck:
      "Reach for Driftcheck when you suspect Stripe and your app DB have quietly diverged — and Stripe, by design, can't tell you because it doesn't know your app's state. A webhook that delivered (2xx) but your handler silently dropped; a customer your app cancelled that Stripe still bills; a plan your app shows as Pro while Stripe charges Starter. These are invisible to every Stripe-native tool. Driftcheck is complementary: Stripe runs and recovers billing, Driftcheck audits whether your two sources of truth still agree, with per-finding evidence. Then you fix it in Stripe or your app.",
    faqs: [
      {
        q: "Doesn't Stripe already alert me about failed payments and webhooks?",
        a: "Yes — for things inside Stripe. Stripe retries failed cards, sends dunning, and Workbench shows webhook delivery status. But Stripe only knows whether a webhook delivery returned a 2xx, not whether your app actually processed it. If your endpoint returns 200 and then silently fails to update your database, Stripe marks it delivered and moves on. That post-200 drift is exactly what Driftcheck catches by comparing Stripe to your DB.",
      },
      {
        q: "Can't I just write a Sigma query to find this drift?",
        a: "Sigma is powerful for querying your Stripe data, but it can only see data that's in Stripe. The mismatches Driftcheck finds are between Stripe and your application database — a comparison Sigma structurally can't make, because your app's state isn't in Stripe. Driftcheck does the cross-system diff and ranks the findings for you.",
      },
      {
        q: "Does Driftcheck replace Stripe's retries or dunning?",
        a: "No. Driftcheck is detection-only — it never retries payments, runs recovery sequences, or predicts churn. Keep Stripe's Smart Retries and dunning for recovery; Driftcheck sits alongside them, surfacing the silent Stripe-vs-app drift those tools can't see, with evidence for each finding.",
      },
    ],
    sources: [
      {
        label: "Stripe — Smart Retries",
        url: "https://docs.stripe.com/billing/revenue-recovery/smart-retries",
      },
      { label: "Stripe — Receive events (webhooks)", url: "https://docs.stripe.com/webhooks" },
      { label: "Stripe — Workbench", url: "https://docs.stripe.com/workbench/overview" },
    ],
  },
} satisfies Record<string, ComparisonData>;

export const COMPARISON_LIST: readonly ComparisonData[] = Object.values(COMPARISONS);
