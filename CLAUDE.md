# CLAUDE.md — stripe-truth

> Read this file first when picking up the project. Iteration log appends one
> short entry per iteration — git carries the diff, this file carries the why.

## Project pointer

Stripe-truth — $29/mo continuous Stripe-vs-app-DB drift detector for solo SaaS
founders. Free **Stripe Leak Audit** PDF as lead magnet, $29/mo monitor as
conversion. Wedge: **detection only**, never retry / dun / predict churn
(SaveMRR / Churnkey / Stunning lane). Soft-launch from 2026-04-25 (one-week
window); pursued in iterations, not day numbers.

## Source of truth (always read INDEX first)

| Doc | Drive id | When |
|---|---|---|
| `INDEX.md` | `1JWf242kE1TDrl6NWUuYN4lX1yK3xfzXy` | First |
| Master build plan part-1 (orientation) | `1sjXS2X1QvkgkVTgbHjO6hyLISTdbzFuZ` | Once at pickup |
| part-2a (D1–D4 playbook) | `1r-jM8ceTOiMliSeWogHYJvFoKNHYcznQ` | Per detector iteration |
| part-2b (D5–D8 playbook) | `18G461YGqxYs5mjTIo1sBNzEloDdCzDvw` | After detectors land |
| part-3a (architecture §7) | `1ajT11p17i_t8LhmGRFsU4ziWaBckveY7` | Keep open while coding |
| part-3b (launch §8) | `1k8dLaRG69sZGBw0UtjvwmBF-M-H6irdM` | Pre-launch |
| part-4 (risks/forks/kill rules §9–13) | `1kRceKdF3UGjiV2DOLSxDeQIlfDiw6y-q` | When something breaks |

Folder: <https://drive.google.com/drive/folders/14YWPwtaht0a-VMGOHJw6UzuRAxs4WEMO>.
Persistent agent memory at
`~/.claude/projects/-Users-vladshusterman-Documents-pet-stripe-truth/memory/`.

## Locked stack

Next.js 16 (App Router) + TS 5.5 strict, branded types · Drizzle over
`postgres-js` to Supabase Postgres (txn pooler, 6543, `prepare:false`) ·
Tailwind v4 + shadcn/ui (`base-nova`; `Button` uses `render` not `asChild`) ·
libsodium-wrappers sealed_box (base64 `ORIGINAL`) · Resend · Inngest cloud free
(v4 API: `createFunction({id, triggers}, handler)`) · Playwright on Railway
worker for PDF · Stripe Checkout for our billing.

`npm` is the package manager. `serverExternalPackages: ['libsodium-wrappers']`
required in `next.config.ts` (Next 16 otherwise bundles the WASM and crashes).

## Run

```
npm run dev               # Next.js + Turbopack on :3000
npm test                  # vitest run (unit + integration; 392 tests; needs `brew install stripe-mock` for shape-validation suite)
npm run typecheck         # tsc --noEmit
npm run test:e2e          # Playwright e2e (3 specs, 15 tests; needs dev server)
npm run test:e2e:install  # one-time: install chromium binary
npm run gen-keypair       # libsodium keypair → paste into .env.local
npm run db:generate       # diff schema → drizzle/<n>_*.sql
npm run db:push           # apply schema to Supabase
npm run seed              # insert one fake workspace row
```

## Conventions

- **Branded IDs** at trust boundaries (DB read, API parse). Constructors in
  `src/lib/types/brand.ts`.
- **`loggerSafe()`** before logging anything user-derived. Redacts
  `/key|token|secret|email|password/i` field names + `/^(sk|rk|pk)_(live|test)_/`
  values. `scrubString` for free-form bodies (Stripe IDs, emails, keys).
- **Dependency injection at function boundaries** — route handlers thin;
  orchestration logic in pure functions.
- **Vitest tests colocate** (`foo.ts` + `foo.test.ts`).
- **No commits unless explicitly asked** (per global CLAUDE.md).
- **Detector run order pinned** (§7.4): `D2 → D5 → D3 → D6 → D7 → D4 → D1`.

## Detector taxonomy (§7.4 / part-3a)

| Code | Name | Needs CSV? | Status |
|---|---|---|---|
| D1 | Webhook silent failure | yes (or partial-confidence) | ✅ |
| D2 | Webhook delivery failure | no | ✅ |
| D3 | Subscription state mismatch | yes | ✅ |
| D4 | Plan / price drift | yes (+ plan_code→price_id map) | ✅ |
| D5 | Customer-existence drift | yes | ✅ |
| D6 | Failed-payment / dunning drift | yes | ✅ |
| D7 | Trial / period-end drift | yes | ✅ |

`D8 metered-usage drift` deferred to V1.5.

## Current state (as of iteration 13)

- **Engine:** 7/7 detectors wired end-to-end. V1 detector coverage is complete.
- **PDF + email:** shipped this iteration — top-5, per-finding deep-link
  pages (3 variants), CTA upgrade page, react-email pipeline via Resend.
  Inngest function is **3 explicit steps** (recon → pdf → email).
- **Brand:** **Driftcheck** (`driftcheck.io`). Renamed from stripetruth.app
  on 2026-05-02. All user-visible strings route through `src/lib/brand.ts`
  — `BRAND_NAME`, `BRAND_DOMAIN`, `BRAND_URL`, `SUPPORT_EMAIL`,
  `AUDITS_FROM_EMAIL`. `BRAND_DOMAIN` env-overridable for staging.
- **Email send:** code-complete and gated on `RESEND_API_KEY` + DNS
  (SPF/DKIM/DMARC) for `driftcheck.io`. Set those in prod and email
  delivery flips on.
- **Tests:** 392 vitest passing + 15 Playwright e2e (3 specs). Includes stripe-mock shape-validation, full-chain CSV pipeline (golden findings), 10MB CSV perf canary (5s cap), `/api/healthz` real DB ping, and an error boundary on `/audits/[runId]`.
- **DB:** migrations `0000_initial`, `0001_workspace_unique`,
  `0002_audit_run_partial_errors` all applied to Supabase (verified
  2026-05-02). Schema is in sync with `src/lib/db/schema.ts`.
- **Migration mechanics:** drizzle-kit push uses prepared statements which the
  txn-mode pooler (6543) doesn't support. `DRIZZLE_DATABASE_URL` must point at
  the session pooler (5432) or direct connection; runtime app code keeps using
  `DATABASE_URL` on 6543 with `prepare:false`. See `drizzle.config.ts`.
- **Pipeline:** intake → encrypt → Supabase Storage upload → audit_run row →
  Inngest `audit.run.requested` → runScan (5-way parallel pull: endpoints,
  events, paid invoices, csv, subs) → D2/D5/D3/D6/D7/D4 → persistFindings
  (chunked, txn, idempotent on `(audit_run_id, dedupe_key)`) → markCompleted.
- **Total leakage rollup:** `computeTotalLeakageCents` groups by
  `stripeObjectId` and takes max impact per group (so D6 + D7 firing on the
  same sub don't double-count). D2 endpoint findings keep simple Σ semantics.

## Locked decisions (carry into future detectors)

1. **Subscription window:** 90d `created[gte]` pull reused across D3/D6/D7/D4.
   Long-tenured `past_due` subs accepted as miss; cron will catch.
2. **CSV match order:** `byExternalCustomerId` first, lowercased `byEmail`
   fallback (`IndexedCsv.findCustomer`). D5 is email-only per §7.4.
3. **Multi-row CSV:** `findCustomer` returns `ParsedRow[]`; detectors iterate.
   Parser warns on duplicate keys.
4. **Dedupe key (H4):** `(category, stripeObjectId, csvRow.externalId)` plus a
   static field marker. No bucketed numerics (mrr, deltaDays) so re-scans
   collide deterministically and V1.5 ack/dismiss state survives.
5. **Leakage heuristics** in `src/lib/recon/heuristics.ts`:
   `pastDue 0.65 · silentWebhook 0.30 · periodDrift 0.20 · planDrift 0.10`.
6. **Severity:** D5 critical/high (ghost active vs one-time); D3 critical
   (leaked service) / high (phantom paying); D6/D7/D4 high.
7. **Run partial-failure model:** D2 inputs required (`Promise.all`); CSV +
   invoices + subs degraded (`allSettled`). Failures recorded in
   `audit_runs.partial_errors jsonb`; markCompleted threads them through.
8. **Plan map:** auto-derive — modal `price.id` per `planCode` when sample ≥ 3
   AND modal share ≥ 0.70. Audit-scoped (`audits.plan_code_to_price_id_map`).
   Empty map skips `setAuditPlanMap` (preserves any future manual override).

## Design System

Always read `DESIGN.md` before making any visual or UI decision in this repo.
All font choices, colors, spacing, layout patterns, and aesthetic direction
are defined there — do not deviate without explicit user approval.

The system is **editorial-statement / audit-document**:
warm off-white `#FAF8F3` paper bg · single indigo `#3D3D85` accent ·
firebrick `#A12C2C` reserved for loss · Source Serif 4 display ·
Geist Sans body · Geist Mono for every dollar amount and Stripe ID
(global `font-variant-numeric: tabular-nums`) · 1px hairlines instead of
shadows · 0–2px border-radius. No gradients, no illustrations, no
icon-in-circle grids.

In QA, flag any code that doesn't match `DESIGN.md`.

## Iteration log

| # | Shipped | Tests |
|---|---|---|
| 1 | Intake plumbing — Next 16 + branded types + libsodium + Drizzle 10-table schema + CSV parser + Stripe probe + rate limiter + landing v0 + `POST /api/audit` + Inngest stub | 54 |
| 2 | `runScan` orchestrator + D2 (webhook delivery). StripeClient with Bottleneck reservoir + paginate + 429 backoff. End-to-end heartbeat. | 70 |
| 3 | D5 (customer-existence). CSV download + decrypt + `IndexedCsv` (byEmail + byExternalCustomerId). 4-way parallel phase 1 in runScan. | 91 |
| 4 | D3 (sub state mismatch). `listSubscriptionsCreatedSince` paginator. 5-way parallel pull. | 105 |
| 5 | Audit fixes (`/gstack-cso` + `/gstack-review` 2026-04-29): 14 commits. Idempotent webhook insert, PII-stripped logs, `x-vercel-forwarded-for` IP, 5xx retry + Retry-After, MAX_CSV_BYTES at trust boundary, prod env asserts, CSP/HSTS, workspaces unique idx, partial-failure model. Migration `0001`. | 129 |
| 6 | D6 (failed-payment / dunning). `is_payment_failed` CSV column. mrr × 0.65. | 142 |
| 7 | D7 (trial / period-end drift). 24h tolerance. mrr × 0.20. Single detector covers `trial_end` + `current_period_end`. | 152 |
| 8 | P0 review-fix sweep (6 closed): D7 Basil API fix (`items[0].current_period_end`), `markRunning` idempotency on retry, 413 pre-formData size guard, `partial_errors` column + `scrubString`, Bottleneck per-attempt slot acquisition, NULLS NOT DISTINCT on workspaces idx. Migration `0002`. | 165 |
| 9 | P1 correctness sweep (7 closed): cross-detector double-count fixed via `computeTotalLeakageCents`, csv-index multi-valued maps, parseDate sanity range `[2020, 2100)`, persistFindings chunking (Postgres bind cap), ghost fan-out cap (10), crypto-random opaque IP, VERCEL=1 prod assertion, per-email rate-limit reordered post-probe-success. | 187 |
| 10 | Informational sweep (5 closed) + test gap fill: `heuristics.ts` consolidated, header trims, `parseRetryAfter` un-exported, dedupe-key stability fix (no bucketed numerics). | 193 |
| 11 | D4 (plan/price drift). `derivePlanMap` auto-modal (≥3 sample, ≥0.70 share). mrr × 0.10. Stores derived map back to `audits.plan_code_to_price_id_map` on non-empty. | 210 |
| 12 | D1 (webhook silent failure) — final detector. With-CSV path: 9 state-changing event types (sub.{created,updated,deleted,trial_will_end} + invoice.payment_{succeeded,failed} + customer.{created,deleted} + checkout.session.completed) joined to CSV via `findCustomer`; 3 critical cases per spec (cancelled-Stripe-but-active-app, paid-Stripe-but-no-user, trial-converted-still-flagged) + high default. Without-CSV path: per-event partial-confidence on `pending_webhooks > 0` older than 24h, severity medium. mrr × 0.30 with-CSV; 0 without. Reuses events list pulled for D2 — no new paginator. | 236 |
| 13 | PDF top-5 + per-finding (3 variants: both-sides / no-Stripe / no-CSV) + CTA upgrade page; founder-facing finding names (drop `Dx —` prefix); `src/lib/brand.ts` constants + `src/lib/recon/finding-names.ts` exhaustive enum mapping; `src/lib/util/format-dollars.ts`. Inngest function refactored from single step to **3 explicit steps** (recon → generate-pdf → send-email) so each retries independently; `generateAndStorePdf` removed from `RunScanDeps`. Email pipeline (react-email + Resend SDK) with HTML + plain-text mirror, 3 subject variants (happy / partial / zero), idempotent on `emailed_to_user_at`, env-gated send (`RESEND_API_KEY`), Inngest native 4× retry on 5xx, no-op in test/dev. Status page drops "we'll email" copy + adds "Also sent to your inbox" tag. New `/audits/expired` static page. **Brand `{{BRAND_TBD}}`** placeholder live; rename + DNS lock are the live-send blockers. Cron + bounce webhook deferred to V1.5 (Inngest retries cover transient failures). | 300 |
| 14 | Editorial-statement design system landed via `/design-consultation` + `/design-html`. `DESIGN.md` written (warm paper bg `#FAF8F3`, indigo `#3D3D85` accent, firebrick `#A12C2C` for loss only, **Source Serif 4** display + Geist Sans body + Geist Mono for all numbers/IDs, hairlines instead of shadows, 0–2px radius). Initial proposal used Fraunces but its display italic read as a different typeface than the upright; swapped to Source Serif 4 (Adobe's editorial-financial serif, Pitchbook/Bloomberg lineage) on 2026-05-03 — italic harmonizes with upright as same family. Italic-to-upright gap bumped 0.04em → 0.22em so the close-out reads as a deliberate beat. Marketing landing rebuilt: `src/app/page.tsx` + `src/app/intake-form.tsx` (markup only — onSubmit handler, mapError, 4 fields, /api/audit + /audits/[runId] wiring all preserved verbatim). New tokens scoped under `--dc-*` in `globals.css` (separate from existing shadcn vars to avoid clashes). Two new client islands: `src/components/dc/ledger-panel.tsx` (live ticker, 4s, respects `prefers-reduced-motion`) + `src/components/dc/theme-toggle.tsx` (data-theme on `<html>`, persists in localStorage). Source Serif 4 added to `layout.tsx` via `next/font/google` with opsz axis 8–60. Audit-status page (`src/app/audits/[runId]/`) and expired-link page restyled — chrome + four polling states (loading/pending/running/failed/completed) on the new system, polling logic preserved verbatim. Footer rethought 2026-05-03: dropped wordy methodology paragraph + negative-framed "No retries / No dunning / No churn predictions" wedge; replaced with editorial-statement signature — Source Serif italic close-out *Detection. Not retries. Not dunning. Not churn predictions.* + small mono colophon. Internal footer hairline removed (FAQ section's `border-bottom` is the only divider). Pretext deferred (`tsconfig.allowJs:false` blocks vendor import; CSS-driven layout sufficient for this page since no heights are sibling-coupled). All routes still 200 (`/`, `/audits/expired`, `/audits/[runId]`, `/privacy`, `/terms`, `/api/healthz`); typecheck clean; 300 vitest tests pass. | 300 |
| 15 | Pre-launch sweep + theme/footer/UX polish (multi-step iteration; commits iter15.0 → iter15.5). **Phase A bug-fix sweep (9 closed):** A1 critical — email zero-variant CTA pointed at nonexistent `/monitor`; replaced with reply-to-be-notified copy. A2/A2+ email + PDF brand color `#1E3A8A` → `#3D3D85` (DC indigo per DESIGN.md). A3 audit-status `toLocaleString(undefined,…)` → `formatDollars` (locale fix). A4 FOUC: `data-theme="light"` default on `<html>`. A5 double-send risk: `markEmailSent` failure no longer rethrows (would re-send on retry). A6 `mintPdfUrl` null → `skipped:"no-pdf-url"` (was `about:blank`). A7 intake-form explicit `accepted_no_id` case. A8 `.env.example` brand domain. A9 privacy/terms color sync. **Phase B theme + footer:** pre-paint `<head>` script reads `localStorage["driftcheck-theme"]` before render → kills navigation flash. Privacy/Terms restyled to dc tokens. `html[data-theme] body { background: var(--dc-bg) }` to kill white peek-through. Footer redesigned to share FAQ `1fr 1.5fr` 64px-gap grid via `.dc-container` (verified 392→1528 match). Terms JSX whitespace bug — SWC stripped post-`{BRAND_NAME}` space; patched with `{" "}`. **Phase C UX polish (iter15.1–15.5):** file-input through 3 designs (heavy box → inline link → pill button + stacked hint), settled on `.dc-attach__btn` with `+ ATTACH CSV` mono caps + indigo hover; hero copy `"Stripe says one thing. Your database says another. An audit, not a fix."` (was "...locked out. We find the gap." — broadened from D5-only scenario to all 7 detectors); display type clamp(44,6.6vw,80) → clamp(40,5vw,60), max-width 16ch → 24ch, opsz 60 → 48 — H1 height 458→277px. Footer close-out italic dropped + colophon redesigned `© 2026 DRIFTCHECK / Independent · Audit-only`. **Standing rule added** (auto-memory): each `git push` requires fresh explicit ask even within session. | 301 |
| 17 | **Pre-launch reliability hardening (3 of 4 critical items; Sentry deferred).** (H1) `/api/healthz` was a stub returning `{ok:true}` blindly — uptime monitors would report healthy while DB was unreachable. Replaced with `SELECT 1` ping via drizzle, returns `200 {ok:true, db:"ok", db_latency_ms, ts}` on success or `503 {ok:false, db:"down", error, ts}` on failure. `Cache-Control: no-store` so monitors can't cache stale "ok". 4 unit tests (DB mocked at `getDb` boundary, like T3 polling test). (P1) 10MB CSV perf test — generates 119k-row / 9.5MB CSV at test time (deterministic, no fixture committed), runs through full chain `parseCsv → buildIndexedCsv → 5 random findCustomer lookups → detectD3 against 100 hand-built subs`. **5-second wall-clock cap** is the canary for tracked risk **I15** (csv-parse OOM on row-dense CSVs). Empirical result: **418ms** — risk validated as overkill but the canary is in place. (E1) `error.tsx` boundary on `/audits/[runId]` — Next 16 convention catches render-time errors from `audit-status.tsx` (poll throws, snapshot shape mismatch). Editorial card with reset() button + mailto fallback to support. SSR smoke test via `renderToStaticMarkup` (vitest config is `node` env, no DOM; full RTL setup heavier than this small component warrants). Vitest `include` pattern extended to `*.tsx`; `tests/e2e/**` excluded so vitest doesn't try to load Playwright specs. **Discovered + fixed:** iter15's `audit-ready.test.tsx` (8 tests) was never running pre-iter17 because vitest only matched `.ts` — it's now active and the assertions were patched to strip React's `<!-- -->` SSR comment markers before substring matching. Sentry remains the one critical item deferred per user. | 392 (+15 e2e) |
| 16 | **Pre-launch test hardening for 100% confidence.** 5 vitest test files + 3 Playwright e2e specs + GitHub Actions CI = +74 vitest tests + 15 e2e. Closes 7 coverage gaps the audit found. (T1) FormData wire-format contract — `route.integration.test.ts` mocks `processAuditIntake`, asserts every IntakeForm field name (`email`/`stripeKey`/`csv`/`source`) reaches the route handler verbatim + maps each outcome kind to right HTTP status (9 tests). (T2) CSV multi-row + missing-column per detector — `csv-validation.test.ts` exercises D3/D6/D7 with same external_id × 2 rows, D5 with empty CSV, D6 with `isPaymentFailed=undefined`, D7 with `currentPeriodEnd=undefined` row-skipped, D6 with `mrrCents=undefined` → $0 finding (no crash), `findCustomer` id-first fallback chain pinned (18 tests). (T3) Polling endpoint — `audit-runs/[id]/route.test.ts` covers all 4 client states, 404 on non-UUID + 404 on miss, signed-URL TTL pin (5min), signed-URL throw doesn't fail poll, `Cache-Control: no-store` (11 tests). (T4) Inngest 3-step pipeline contract — `audit-pipeline.integration.test.ts` exercises recon→pdf→email; pdf failure → `skipped:"no-pdf"` (no broken-link email); email idempotent — second call sees `emailedToUserAt` set → `skipped:"already-sent"`; pdf retries independently of email step (6 tests). (T5) CSV parser edge cases — `parser.edge-cases.test.ts` pins CRLF, mixed CRLF+LF, quoted headers, embedded commas/newlines, RFC 4180 escaped quotes, empty-body throws, header-only throws, missing required header, BOM in cell values stripped, column-order independence (17 tests). (T6) Playwright e2e — 3 specs / 15 tests: `landing.spec.ts` pins hero copy, all 4 form fields, HTML5 validation, file-attach UI states, FAQ row count, footer-FAQ alignment via boundingBox; `theme.spec.ts` pins dark theme persisting `/`→`/privacy`→`/terms` with no flash; `expired.spec.ts` pins editorial-statement card. (T7) `playwright.config.ts` chromium single-worker, webServer auto-starts dev unless `PLAYWRIGHT_BASE_URL` set; `npm run test:e2e` + `test:e2e:install` scripts. (CI) `.github/workflows/ci.yml` — typecheck + lint + vitest, then e2e on chromium with stub libsodium keys. **Verdict: 375 vitest + 15 e2e all green.** Includes a 7-test full-chain CSV pipeline integration (real fixture file → parser → IndexedCsv → D3/D5/D6/D7 → golden findings) and a 5-test stripe-mock integration that spawns Stripe's official mock server (`brew install stripe-mock`) and verifies `StripeClient` decodes real-shape API responses for all 4 list methods. CI installs stripe-mock from GitHub releases. Note: full intake→completed happy-path E2E deferred — Playwright `route()` only intercepts browser-side calls and the Stripe probe runs server-side; T1+T4 cover the contract from the unit layer. | 375 (+15 e2e) |

Iterations 2.5 / 3.5 / 4.5 were `/simplify` cleanup passes (no behavior change,
no test count change material to history). Skipped here.

## Tracked Risks

Each item is a known limitation with a defined revisit trigger. None block V1.

- **H3 — workspace upsert auth-rotation.** Conflict on
  `(owner_user_id, stripe_account_id)` overwrites `stripe_key_encrypted`. Any
  rk_ key for the victim's Stripe account can replace the stored key. V1 is
  audit-only so blast radius bounded. **Trigger:** V1.5 dashboard ships — must
  precede recurring monitor runs. Mitigation: email verification before mutate.
- **I14 — `collect()` materializes paginators.** ~hundreds of MB peak heap
  worst-case. **Trigger:** real-customer heap pressure observed; convert
  detectors to `AsyncIterable`.
- **I15 — `csv-parse/sync` OOM on row-dense 10MB CSVs.** **Trigger:** a paying
  customer trips it; switch to streaming or add row-count cap.
- **I16 — CSP `'unsafe-inline'`.** Deferred until Tailwind v4 + Next 16 inline
  output audit. **Trigger:** V1.5 dashboard ships — tighten with nonce-based.
- **I17 — `source` form field unconstrained.** Currently flows only into
  `event_log`. **Trigger:** field starts driving a downstream consumer.
- **I18 — storage path branded types.** `uploadEncryptedCsv` accepts raw
  string; future caller could pass user input → path traversal. **Trigger:**
  any refactor of the storage abstraction.
- **I19 — `IntakeFailure` incomplete vs wire format.** Missing `bad_form` /
  `not_configured` / `csv_too_large`. **Trigger:** OpenAPI / SDK generation.
- **I20 — orphan blob cleanup.** Failed `createAuditRun` after successful CSV
  upload leaves an orphan blob. §7.6 declares 30d TTL; lifecycle policy
  implicit. **Trigger:** real customer count > 0 — add periodic purge.

## Tracked CVEs

- **CVE-2023-44270** (postcss < 8.4.31, transitive via `next@16.2.4`). Moderate.
  No runtime exploit path (build-time only on our own sources). Track upstream
  for the Next bump; revisit if Next stays pinned past V1.5.
