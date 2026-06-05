# CLAUDE.md — driftcheck

> Read this first when picking up the project.

## Product

Driftcheck — $29/mo continuous Stripe-vs-app-DB drift detector for solo SaaS
founders. Free **Stripe Leak Audit** PDF as lead magnet, $29/mo monitor as
conversion. Wedge: **detection only** — never retry / dun / predict churn.
Live at <https://driftcheck.io>.

## Locked stack

Next.js 16 (App Router, Turbopack) + TS 5.5 strict, branded types · Drizzle
over `postgres-js` to Supabase Postgres (txn pooler `:6543`, `prepare:false`) ·
Tailwind v4 + shadcn/ui (`base-nova`; `Button` uses `render` not `asChild`) ·
libsodium-wrappers sealed_box (base64 `ORIGINAL`) · Resend · Inngest cloud free
(v4 API: `createFunction({id, triggers}, handler)`) · Playwright (inline in
Inngest for V1; Railway worker deferred) · Vercel hosting.

`npm` is the package manager. `serverExternalPackages: ['libsodium-wrappers']`
required in `next.config.ts` (Next 16 otherwise bundles the WASM and crashes).

## Run

```
npm run dev               # Next.js + Turbopack on :3000
npm test                  # 393 vitest (needs `brew install stripe-mock`)
npm run typecheck         # tsc --noEmit
npm run test:e2e          # Playwright (15 tests, needs dev server)
npm run gen-keypair       # libsodium keypair → paste into .env.local
npm run db:push           # apply schema to Supabase
```

## Conventions

- **Branded IDs** at trust boundaries (DB read, API parse). See `src/lib/types/brand.ts`.
- **`loggerSafe()`** before logging anything user-derived. `scrubString` for
  free-form bodies (Stripe IDs, emails, keys).
- **Dependency injection at function boundaries** — route handlers thin;
  orchestration logic in pure functions.
- **Vitest tests colocate** (`foo.ts` + `foo.test.ts`).
- **No commits unless explicitly asked** (per global CLAUDE.md).
- **Detector run order pinned:** `D2 → D8 → D9 → D10 → D5 → D3 → D6 → D7 → D4 → D1`
  (D2/D8/D9/D10 are key-only and run before the CSV-gated block).
- Always read `DESIGN.md` before any visual/UI decision.

## What's in V1 (shipped)

### Detectors — 10/10
| Code | Name | Needs CSV? |
|---|---|---|
| D1 | Webhook silent failure | yes (or partial-confidence) |
| D2 | Webhook delivery failure | no |
| D3 | Subscription state mismatch | yes |
| D4 | Plan / price drift | yes (+ plan_code→price_id map) |
| D5 | Customer-existence drift | yes |
| D6 | Failed-payment / dunning drift | yes |
| D7 | Trial / period-end drift | yes |
| D8 | Expired coupon still applied | no (key-only) |
| D9 | Card expiring soon (this/next month) | no (key-only) |
| D10 | Uncollected subscription — past-due / unpaid | no (key-only) |

> **D10 (V1.8)** is the Stripe-only sibling of D6: it flags subscriptions
> Stripe still counts toward MRR but isn't collecting (`status` `past_due` →
> high, `unpaid` → critical), straight from the active-subs pull — no CSV
> needed. Catches the "phantom MRR" miss where a key-only audit returned no
> findings. **Needs migration `0013_drift_category_d10.sql`** (`ALTER TYPE
> drift_category ADD VALUE 'D10'`) applied before a live audit can persist it.

### Pipeline
intake → encrypt → Supabase Storage upload → audit_run row → Inngest
`audit.run.requested` → **3 explicit steps**: recon → pdf → email. Each step
retries independently. Idempotent on `emailed_to_user_at`.

recon = 5-way parallel pull (endpoints, events, paid invoices, subs, csv) →
detectors → persistFindings (chunked, txn, idempotent on
`(audit_run_id, dedupe_key)`) → markCompleted.

### DB schema — 10 tables
`users · workspaces · audits · audit_runs · drift_findings · subscriptions ·
monitor_jobs · event_log · webhook_endpoints_observed · events_synced`.

Migrations applied: `0000_initial`, `0001_workspace_unique`,
`0002_audit_run_partial_errors`.

Migrations pending manual apply (V1.5+): `0003_billing_foundation`,
`0004_monitor_job_digest_sent_at`, `0005_marketing_findings`,
`0006_enable_rls` (Supabase advisor — enables RLS on all 12 public tables;
service-role + direct postgres connection bypass RLS so app paths are
unaffected), `0007_audit_column_mapping` (V1.6 AI mapping column),
`0008_ai_spend_counter` (V1.6 daily AI-spend ceiling counter).

`drizzle-kit push` requires `DRIZZLE_DATABASE_URL` on session pooler (5432) —
txn pooler (6543) doesn't support prepared statements.

### PDF + email
Top-5 + per-finding deep-link pages (3 variants: both-sides / no-Stripe / no-CSV)
+ CTA page. react-email via Resend. 3 subject variants (happy / partial / zero).
Env-gated on `RESEND_API_KEY` (silent no-op without it).

### Brand + design
All user-visible strings via `src/lib/brand.ts`. Editorial-statement design
system in `DESIGN.md` — warm paper bg `#FAF8F3`, indigo `#3D3D85` accent,
firebrick `#A12C2C` for loss, Source Serif 4 display + Geist Sans body +
Geist Mono for numbers/IDs, hairlines instead of shadows.

### Tests
393 vitest + 15 Playwright e2e. Includes stripe-mock shape validation,
full-chain CSV pipeline (golden findings), 10MB CSV perf canary (5s cap),
`/api/healthz` real DB ping, error boundary on `/audits/[runId]`.

### Locked decisions
1. **90d Stripe window** reused across D3/D6/D7/D4.
2. **CSV match order:** `byExternalCustomerId` first, lowercased `byEmail`
   fallback. D5 is email-only.
3. **Dedupe key (H4):** `(category, stripeObjectId, csvRow.externalId)` +
   static field marker. No bucketed numerics so re-scans collide.
4. **Leakage heuristics** in `src/lib/recon/heuristics.ts`:
   `pastDue 0.65 · silentWebhook 0.30 · periodDrift 0.20 · planDrift 0.10`.
5. **Severity:** D5 critical/high (ghost active vs one-time); D3 critical
   (leaked service) / high (phantom paying); D6/D7/D4 high.
6. **Partial-failure model:** D2 inputs required (`Promise.all`); CSV +
   invoices + subs degraded (`allSettled`). Failures persisted to
   `audit_runs.partial_errors jsonb`.
7. **Plan map:** auto-derived — modal `price.id` per `planCode` when
   sample ≥ 3 AND modal share ≥ 0.70. Audit-scoped.
8. **Total leakage rollup:** group by `stripeObjectId`, take max impact per
   group. D2 endpoint findings keep simple Σ.

## V1.5 status (2026-05-14)

**Code shipped to main** (commit `90fd6a8`): Stripe Checkout billing,
post-checkout `/account` dashboard, nightly `monitor.tick.nightly` cron
+ digest email, cookie session via `lib/auth/{session,identity}.ts`,
workspace binding for one-user/multi-workspace cases.

**Manual steps before `/upgrade` works in prod** (in order):

1. **Apply migrations** to Supabase (session pooler URL):
   ```bash
   DRIZZLE_DATABASE_URL=postgres://...:5432/... npm run db:push
   ```
   `0003_billing_foundation.sql` widens `subscription_status`, adds
   `cancel_at_period_end`, creates `stripe_billing_events`.
   `0004_monitor_job_digest_sent_at.sql` adds the digest-idempotency
   column on `monitor_jobs`.

2. **Stripe Dashboard setup** (test mode first, then live):
   - Products → New product "Driftcheck Monitor"
   - Add recurring price: $29/mo, USD. Copy the `price_…` id.
   - Developers → Webhooks → Add endpoint
     `https://www.driftcheck.io/api/billing/webhook` (MUST be the `www.`
     canonical host — the apex `driftcheck.io` 307-redirects to `www` and
     Stripe does **not** follow redirects, so an apex endpoint fails every
     delivery). Subscribe to:
     `checkout.session.completed`, `customer.subscription.{created,
     updated,deleted}`, `invoice.payment_failed`. Copy the `whsec_…`
     signing secret.

3. **Vercel env vars** (Production env, redeploy after):
   - `STRIPE_PRICE_ID_MONTHLY=price_…`
   - `STRIPE_WEBHOOK_SECRET=whsec_…`
   - `STRIPE_SECRET_KEY` (already exists for free-audit Stripe reads)
   - `SESSION_COOKIE_SECRET` — 32+ byte random string (generate with
     `npm run gen-session-secret`)

4. **End-to-end smoke** (test mode):
   1. Run a free audit → grab the audit_run UUID from the PDF/email
      CTA URL
   2. Visit `/upgrade?audit_run=<uuid>&email=<owner>` → email locked
      → Start trial → Stripe-hosted Checkout
   3. Complete with test card `4242 4242 4242 4242` → success URL
      redirects to `/account?welcome=1&session_id=…`
   4. `/account` renders with `trialing` status + Customer Portal link
   5. Cancel via portal → webhook fires → DB row updates to
      `canceled` → `/account` reflects
   6. Confirm `stripe_billing_events` has rows for each event (no
      duplicates if Stripe re-delivers)

**Carry-overs / known risks:**
- **H3 workspace-upsert auth-rotation** still deferred. Session_id has
  a ~24h bearer window. Land magic-link verification as V1.5.1 before
  scaling monitor enrollment.
- **CSV re-upload on /account** mirrors the free-audit intake; the
  redo runs the same encrypt → upload → recon path.
- **Hourly delta scans** mentioned in the original V1.5 scope are
  deferred; current cron is once per UTC day at 06:00.

## V1.6 status (2026-05-23)

**AI CSV column mapping** + **global daily AI-spend ceiling**. CSVs
whose headers aren't canonical get a client-side probe + PII-scrubbed
samples sent to `/api/intake/suggest-mapping`, which calls the Vercel
AI Gateway (Claude Haiku 4.5) for a header→canonical-field mapping.
Confirmed mapping persists on `audits.column_mapping` and is applied
at both parse sites (finalize + recon job).

**Spend gate.** Two-layer protection on the AI route:
1. In-process per-IP token bucket — 10/5min (existing).
2. **Global daily $ ceiling** (new): `ai_spend_daily` table tracks
   cents per (UTC date, kind). Default ceiling 500¢ ($5/day),
   overridable via `AI_SPEND_CEILING_CENTS_DAILY` env var (set 0 as a
   kill switch). Over-budget returns 503 (same shape as missing key)
   → UI degrades to manual mapping. Fail-open on DB outage. Today's
   total surfaces on `/api/healthz` as `ai_spend_today_cents`.

Pricing verified 2026-05-23: Haiku 4.5 is $1/MTok input + $5/MTok
output (Anthropic), and Vercel AI Gateway is documented zero-markup
pass-through. The counter records actual billed cost (not list price
+ markup). `src/lib/ai/pricing.ts` has the locked drift-guard tests.

**Manual steps before V1.6 works in prod** (in order):

1. Apply migration `0007_audit_column_mapping.sql` AND
   `0008_ai_spend_counter.sql` on the session pooler:
   ```bash
   DRIZZLE_DATABASE_URL=postgres://...:5432/... npm run db:push
   ```
2. Set `AI_GATEWAY_API_KEY` (Vercel AI Gateway) — `.env.local` for
   dev, Vercel env for prod. Without it the route returns 503 and the
   table degrades to manual mapping.
3. Optional: set `AI_SPEND_CEILING_CENTS_DAILY` (default 500¢).
4. Push the branch — 8 V1.6 commits are local-only.

## V1.7 status — $12.99 one-time audit re-run

Paid re-run on the completed-audit results page. "Re-run this audit —
$12.99" button (`audit-status.tsx` `ReportCtaRow`) posts the `audit_run`
UUID to `createRerunCheckoutAction` (`src/app/upgrade/actions.ts`), which
re-fetches the owner email + pre-flights `loadContext` (refuses if no
stored key) then opens a `mode:"payment"` Checkout
(`createRerunCheckoutSession` in `checkout.ts`). On success Stripe hits
`/api/billing/rerun-success`, which verifies `payment_status==="paid"`
then calls `fulfillRerun` (`src/lib/billing/rerun-fulfillment.ts`):
re-runs the SAME audit's CSV+key by inserting a fresh `audit_runs`
(trigger=`rerun`) and firing `audit.run.requested` → the existing
recon→pdf→email pipeline emails a fresh PDF.

**Idempotency, no migration:** the new run's id is derived
deterministically from the Stripe session id
(`deriveRerunAuditRunId`), so the sync success route, a browser
refresh, and the webhook backstop (`handleRerunCheckout` in
`webhook.ts`) all converge on one row (`INSERT … ON CONFLICT (id) DO
NOTHING` + Inngest event id `rerun-<sessionId>`).

**Manual steps before it works in prod:**
1. Stripe Dashboard → Products → add a **one-time** (not recurring)
   price: $12.99 USD. Copy the `price_…` id.
2. Set `STRIPE_PRICE_ID_RERUN=price_…` in `.env.local` (dev) and Vercel
   (prod). Without it the action redirects with
   `rerun_error=billing_unconfigured`.
3. **No new Stripe webhook subscription needed** —
   `checkout.session.completed` is already subscribed; the handler
   branches payment-mode rerun sessions before the subscription path.

## Onboarding redesign (A+D) — 2026-06-05

Kills the bait-and-switch ($29 Monitor CTA → $20 audit form). Reframes the
audit as the monitor's first scan, adds a public `/demo` front door, and
credits the $20 audit toward month 1. See `FLOW_AUDIT.md` (full UX audit) and
the agent-memory note `project_flow_audit_and_onboarding_redesign`.

- **A1 (shipped):** modal `monitor_intent` notice reframed to "step 1 of 2";
  Monitor pricing-card CTA → "Run your first scan".
- **D1 (shipped):** public `/demo` reuses the completed-report UI
  (`CompletedReport`, now exported) with seeded anonymized data
  (`src/app/demo/demo-data.ts`); indexable; nav link "Sample".
- **A2 (code shipped, NEEDS Stripe setup):** `createCheckoutSession` applies a
  one-time coupon when `STRIPE_COUPON_FIRST_MONTH` is set (mutually exclusive
  with `allow_promotion_codes`). **Manual step:** Stripe Dashboard → Coupons →
  create a **$20 off, duration: once** coupon; set
  `STRIPE_COUPON_FIRST_MONTH=<coupon_id>` in `.env.local` + Vercel. Until then
  the monitor checkout falls back to promo codes (no credit), and the UI does
  **not** yet promise the credit — add "credited to month 1" copy once the
  coupon is live.

### Product still TODO
- **D8 metered-usage drift** detector (deferred from V1).
- **Magic-link email verification** (H3) before workspace mutation.
- **Dashboard with ack/dismiss** per finding. Survives re-scans via the H4
  dedupe key already in place.
- **Hourly delta scans** for the monitor (currently nightly only).
- **Custom-domain support** so customers don't have to send their own audit
  emails from `audits@driftcheck.io`.

### Infrastructure
- **Upstash Redis rate limiter** to replace per-process in-memory token bucket
  (multi-instance Vercel currently multiplies effective limits).
- **Playwright PDF worker on Railway** — separate the 100MB Chromium binary
  from the Vercel function bundle if PDF gen latency or cold-start cost grows.
- **Sentry** — deferred from V1.
- **Cron + bounce webhook** for stuck audit retries + bounced-email cleanup.

### Hardening
- **Nonce-based CSP** to drop `'unsafe-inline'` (tracked I16).
- **Whitelist `audit_runs.partial_errors` response field** — currently
  surfaces raw scrubbed jsonb to anyone with the run UUID (medium tentative).
- **Pin GitHub Actions to SHA** (currently first-party `@v4` tags).
- **Tighten email-PDF signed URL TTL** from 7d → 3d.
- **`getResend()` cache-by-apiKey** so key rotation doesn't require Lambda
  recycle.
- **Workspace upsert auth-rotation** (tracked H3) — magic-link verification
  before mutating an existing workspace's stored key. Must land before V1.5
  recurring monitor goes live.

## Tracked Risks

Known limitations with defined revisit triggers. None block V1.

- **H3 — workspace upsert auth-rotation.** Trigger: V1.5 monitor ships.
- **I14 — `collect()` materializes paginators.** Trigger: real-customer heap
  pressure observed. Mitigation: convert detectors to `AsyncIterable`.
- **I15 — `csv-parse/sync` OOM on 10MB row-dense CSVs.** Empirical: 9.5MB /
  119k rows in 418ms. Trigger: a paying customer trips it.
- **I16 — CSP `'unsafe-inline'`.** Trigger: V1.5 dashboard ships.
- **I18 — storage path branded types.** UUIDs only today; future-fragile.
- **I20 — orphan blob cleanup.** §7.6 declares 30d TTL; lifecycle policy
  implicit. Trigger: real customer count > 0.

## Source-of-truth docs (Drive)

| Doc | Drive id |
|---|---|
| `INDEX.md` | `1JWf242kE1TDrl6NWUuYN4lX1yK3xfzXy` |
| part-1 (orientation) | `1sjXS2X1QvkgkVTgbHjO6hyLISTdbzFuZ` |
| part-3a (architecture §7) | `1ajT11p17i_t8LhmGRFsU4ziWaBckveY7` |
| part-4 (risks/forks §9–13) | `1kRceKdF3UGjiV2DOLSxDeQIlfDiw6y-q` |

Folder: <https://drive.google.com/drive/folders/14YWPwtaht0a-VMGOHJw6UzuRAxs4WEMO>.
Persistent agent memory at
`~/.claude/projects/-Users-vladshusterman-Documents-pet-driftcheck/memory/`.
