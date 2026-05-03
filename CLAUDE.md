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
npm run dev          # Next.js + Turbopack on :3000
npm test             # vitest run
npm run typecheck    # tsc --noEmit
npm run gen-keypair  # libsodium keypair → paste into .env.local
npm run db:generate  # diff schema → drizzle/<n>_*.sql
npm run db:push      # apply schema to Supabase
npm run seed         # insert one fake workspace row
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
- **Tests:** 301 passing (vitest).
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
| 15 | Pre-launch bug-fix sweep + theme-persistence + footer redesign (single-iter span, two phases). **Phase A — bug-fix sweep (9 closed):** A1 critical — email zero-variant CTA pointed at nonexistent `/monitor` route (billing is V1.5); replaced `<Link href="${BRAND_URL}/monitor">$29/mo</Link>` with reply-to-be-notified copy in `audit-ready.tsx`; tests assert no `/monitor`, no `$29`. A2/A2+ email + PDF brand color `#1E3A8A` → `#3D3D85` (DC indigo per DESIGN.md); `audit-ready.tsx` and `audit-report.tsx` synced; removed unused `Link`/`BRAND_URL` imports + `methodLink` style. A3 audit-status `toLocaleString(undefined,…)` → `formatDollars` (one-line locale fix; PDF/email/UI now agree). A4 FOUC: added `data-theme="light"` to `<html>` server-side (default). A5 **double-send risk** re-diagnosed — original code rethrew on `markEmailSent` failure → Inngest replayed step → re-sent email; wrapped in try/catch + critical log + return success (Inngest step idempotency relies on the DB flag, but a re-send is worse than a missing flag). A6 `mintPdfUrl` null → mailed `about:blank`; now returns `{ ok: true, skipped: "no-pdf-url" }` (mirrors existing `no-pdf` / `no-recipient` skip pattern). A7 intake-form added explicit `accepted_no_id` case in `mapError` for 202+missing-auditRunId. A8 `.env.example`: `audits@stripetruth.app` → `audits@driftcheck.io`. A9 privacy/terms pages `BRAND_COLOR` `#1E3A8A` → `#3D3D85`. **Phase B — theme persistence + footer (UX follow-on):** Footer redesigned to share FAQ's `1fr 1.5fr` 64px-gap grid via `.dc-container` (was `1fr auto` with own padding/max-width — collapsed to ~486px wide centered; now matches FAQ row 392→1528 verified via playwright); top hairline echoes FAQ row dividers. Pre-paint inline script in `<head>` reads `localStorage["driftcheck-theme"]` (or `prefers-color-scheme`) → sets `data-theme` BEFORE render; mirrors `ThemeToggle` logic. Privacy + Terms restyled chrome to dc tokens (`bg-white text-slate-*` → inline `var(--dc-text)` / `var(--dc-muted)` / `var(--dc-hairline)`, h1/h2 use `var(--dc-serif)`); they now flip with theme on navigation. `html[data-theme] body { background: var(--dc-bg); }` added to kill white peek-through below `.dc-page` wrapper (overscroll, page bottom). Footer close-out italic *"Detection. Not retries..."* removed per founder pref; colophon redesigned: dropped disjointed "© 2026 · Built solo / Read-only Stripe key", replaced with editorial publisher line `© 2026 DRIFTCHECK` + caption `Independent · Audit-only`. Footer bottom padding tuned 96 → 144 → 48 (close-out gone, less needed). Terms JSX whitespace bug fixed: SWC stripped post-`{BRAND_NAME}` spaces (rendered "Driftcheckreads" / "Driftcheckto" / "Driftcheckon"); patched 3 spots with explicit `{" "}` token. **Verified end-to-end via playwright:** dark theme persists across `/` → `/privacy` → `/terms` navigation with no white flash. Operational handoff (DNS for `driftcheck.io` + `RESEND_API_KEY` + `INNGEST_SIGNING_KEY` in Vercel) remains the only blocker to live email send. | 301 |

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
