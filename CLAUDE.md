# CLAUDE.md — stripe-truth

> Read this file first when picking up this project. It's a living log: each
> iteration appends to the **Iteration log** section so context is never lost.

## Project pointer

Stripe-truth — a $29/mo continuous Stripe-vs-app-DB drift detector for solo
SaaS founders. Free **Stripe Leak Audit** PDF as the lead magnet, $29/mo
monitor as the conversion. Wedge: **detection only**, never retry / dun /
predict churn (that's SaveMRR / Churnkey / Stunning lane). Soft-launch in a
deliberate one-week window from 2026-04-25; we are not religiously dividing
work by day numbers — we are pursuing the goal in iterations.

## Source of truth (always read INDEX first)

| Doc | Drive id | When to read |
|---|---|---|
| `INDEX.md` (always-open-first entry point) | `1JWf242kE1TDrl6NWUuYN4lX1yK3xfzXy` | Always read first |
| `MASTER-BUILD-PLAN-…-part-1-of-4.md` (orientation) | `1sjXS2X1QvkgkVTgbHjO6hyLISTdbzFuZ` | Once at project pickup |
| `MASTER-BUILD-PLAN-…-part-2a-of-4.md` (D1–D4 playbook) | `1r-jM8ceTOiMliSeWogHYJvFoKNHYcznQ` | Daily / per iteration |
| `MASTER-BUILD-PLAN-…-part-2b-of-4.md` (D5–D8 playbook) | `18G461YGqxYs5mjTIo1sBNzEloDdCzDvw` | After detectors land |
| `MASTER-BUILD-PLAN-…-part-3a-of-4.md` (architecture §7) | `1ajT11p17i_t8LhmGRFsU4ziWaBckveY7` | Keep open while coding |
| `MASTER-BUILD-PLAN-…-part-3b-of-4.md` (launch playbook §8) | `1k8dLaRG69sZGBw0UtjvwmBF-M-H6irdM` | Before launch |
| `MASTER-BUILD-PLAN-…-part-4-of-4.md` (risks, forks, kill rules §9–13) | `1kRceKdF3UGjiV2DOLSxDeQIlfDiw6y-q` | When something breaks |

Folder: <https://drive.google.com/drive/folders/14YWPwtaht0a-VMGOHJw6UzuRAxs4WEMO>.

Persistent agent memory at
`~/.claude/projects/-Users-vladshusterman-Documents-pet-stripe-truth/memory/`
(MEMORY.md indexes the per-topic files).

## Locked stack

Next.js 16 (App Router) + TypeScript 5.5 strict, branded types per ts-hero ·
Drizzle ORM over `postgres-js` against Supabase Postgres (transaction-mode
pooler, port 6543, `prepare:false`) · Tailwind v4 + shadcn/ui (`base-nova`
preset; `Button` uses `render` not `asChild`) · libsodium-wrappers
sealed_box (base64 `ORIGINAL` variant) for at-rest encryption · Resend for
email · Inngest cloud free tier for jobs (v4 API: `createFunction({id,
triggers}, handler)`) · Playwright on Railway worker for PDF · Stripe
Checkout for our own billing.

`npm` is the package manager — locked by §6 D1 hard-exit "`npm run dev`
boots". `serverExternalPackages: ['libsodium-wrappers']` is required in
`next.config.ts` (Next 16 will otherwise bundle the WASM and crash).

## Run

```
npm run dev          # Next.js + Turbopack on :3000
npm test             # vitest run
npm run typecheck    # tsc --noEmit
npm run gen-keypair  # libsodium keypair → paste into .env.local
npm run db:generate  # diff schema → drizzle/<n>_*.sql
npm run db:push      # apply schema to Supabase (D1 mode)
npm run seed         # insert one fake workspace row for end-to-end tests
```

## Conventions

- **Branded IDs** (`WorkspaceId`, `StripeAccountId`, etc.) at trust
  boundaries (DB read, API parse). Constructors live in
  `src/lib/types/brand.ts`.
- **`loggerSafe()`** before logging anything user-derived. Redacts
  `/key|token|secret|email|password/i` field names and
  `/^(sk|rk|pk)_(live|test)_/` value shapes.
- **Dependency injection at function boundaries** — route handlers stay
  thin; orchestration logic lives in pure functions you can unit-test.
- **Vitest tests colocate** next to source (`foo.ts` + `foo.test.ts`).
- **No commits unless the user explicitly asks.** Per the user's global
  CLAUDE.md.
- **Detector run order is pinned** (§7.4): `D2 → D5 → D3 → D6 → D7 → D4 → D1`.

## Detector taxonomy (§7.4 / part-3a)

| Code | Name | Needs CSV? |
|---|---|---|
| D1 | Webhook silent failure | yes (or partial-confidence without) |
| D2 | Webhook delivery failure | no (Stripe-only) |
| D3 | Subscription state mismatch | yes |
| D4 | Plan / price drift | yes (+ plan_code→price_id map) |
| D5 | Customer-existence drift | yes |
| D6 | Failed-payment / dunning drift | yes |
| D7 | Trial / period-end drift | yes |

`D8 metered-usage drift` deferred to V1.5.

## Iteration log

### Iteration 1 — Intake plumbing (the form posts a request, we store it)

**Drive pointers:** part-2a §6 D1; part-3a §7.1, §7.3, §7.5, §7.6, §7.9.

**Added:** Next 16 + TS strict + branded types + libsodium externalized in
`next.config.ts`; `loggerSafe()` redactor; Vitest config; sealed_box
encrypt/decrypt + `gen-keypair` script; Drizzle 10-table schema +
migration in `drizzle/0000_initial.sql`; CSV parser (fixed schema,
RFC 5322 email, BOM, Latin-1 fallback, 10 MB cap, `<5%` warn-and-continue
/ `≥5%` reject); Stripe restricted-key probe (3-call); in-memory token
bucket rate limiter (audit 5/hr/IP, signup 3/hr/email); landing v0 with
locked tagline + 4 dollar anchors + intake form; `POST /api/audit` +
`GET /api/healthz`; Inngest stub `audit.run.requested`; Supabase Storage
adapter with `.local-storage/` fallback; `.env.example`, `dev-seed`,
README.

**Fixed:** Vitest pinned to v3 (v4 needs Node 20.12+; you're on 20.10);
libsodium uses base64 `ORIGINAL` variant (interop with Buffer/standard
base64); `bigint` columns use `mode: "number"` (drizzle-kit can't
serialize BigInt literals, and JS Number safely covers up to 9 × 10¹⁵
cents); `users.email` is a `UNIQUE` constraint not a functional index on
`lower(email)` so Drizzle's `onConflictDoUpdate` accepts it (callers
lowercase before insert per §7.6); Inngest v4
`createFunction({id, triggers: [{event}]}, handler)` (2-arg signature);
shadcn modern Button uses `render={<a/>}` not `asChild`.

**Test count:** 54 (logger 13, sealed-box 5, csv 11, probe 10, rate-limit
5, intake 10).

**End state:** Form `/` → `POST /api/audit`. Probe runs, key encrypted,
CSV uploaded, DB rows inserted, `audit.run.requested` event fired. The
event handler is a no-op, so no audit actually runs yet.

**Next:** `runScan(workspaceId, auditRunId)` orchestrator + the D2
detector (webhook delivery failure) — chosen first because it's
Stripe-only (no CSV dependency), so we can prove the engine end-to-end
before pulling in CSV-coupled detectors. (Drive: part-3a §7.4 D2,
§7.5 Stripe API access pattern; part-2a §6 D2 morning block).

### Iteration 2 — `runScan` orchestrator + D2 detector (engine, first heartbeat)

**Drive pointers:** part-3a §7.4 D2 (algorithm), §7.5 (Stripe API access:
50 req/s token bucket, 90-day backfill, exponential backoff on 429,
`limit=100` cursor pagination); part-2a §6 D2 morning block
(orchestrator + dedupe key shape).

**Added:**
- `src/lib/recon/types.ts` — `Finding`, `StripeEvent`,
  `StripeWebhookEndpoint` shapes, and `buildDedupeKey()` per the spec's
  `hash(category, stripe_object_id, csv_row_external_id, normalized_value_pair)`.
- `src/lib/recon/stripe-client.ts` — `StripeClient` with `bottleneck`
  reservoir (50 req/s, refill 1s), `paginate<T>()` async generator,
  exponential-backoff retry on 429 (max 3, base 500 ms), URL-encoded
  `created[gte]` filter for `/events`.
- `src/lib/recon/detectors/d2-webhook-delivery.ts` — pure D2 detector.
  Computes a single workspace-wide `successRatio30d` (Master R2 caveat:
  Stripe `events` API doesn't expose per-endpoint delivery; PDF
  methodology footer documents this) and emits one finding per endpoint
  flagged. Severity: `high` when ≥1 high-severity event type didn't
  drain in ≥24h, otherwise `medium` when ratio < 0.95.
- `src/lib/recon/run-scan.ts` — orchestrator. Loads context → marks
  running → paginates endpoints + events → runs detectors →
  `persistFindings` → marks completed; on any throw, marks failed.
  Detector run order is in place; D5/D3/D6/D7/D4/D1 plug into the
  `findings: Finding[] = [...d2.findings]` line in subsequent iterations.
- `src/lib/recon/db-adapters.ts` — concrete Drizzle implementations of
  `loadContext`, `markRunning`, `markCompleted`, `markFailed`,
  `persistFindings` (writes both `drift_findings` and
  `webhook_endpoints_observed`).
- `src/lib/jobs/inngest.ts` — replaced the no-op handler. The
  `audit.run.requested` Inngest function now calls `runScan` with the
  real adapters + `decryptString` for the stored Stripe key.

**Fixed:** none — iteration 1 left a clean slate.

**Test count:** 70 (was 54). New: D2 detector (6), StripeClient
paginator (5), runScan (5).

**End state:** A submitted audit now actually *runs*. Inngest fires
`audit.run.requested` → handler decrypts key → paginates Stripe webhook
endpoints + last 90 days of events → D2 produces findings → rows land in
`drift_findings` and `webhook_endpoints_observed` → audit_run flips to
`completed`. **Only D2 is wired in**; D5/D3/D6/D7/D4/D1 are still TODO,
so a real audit only finds webhook-delivery issues today.

**Next:** D5 detector (customer-existence drift — first detector that
actually reads the CSV) per §7.4 D5. The detector is small but pulls in
two pieces of plumbing we don't have yet: (a) a `parseCsvFromStorage`
helper that downloads the encrypted CSV blob from Supabase Storage,
sealed-box-decrypts, and runs `parseCsv` (Drive: §7.6 + iteration 1
storage adapter); (b) an `IndexedCsv` data structure keyed by
lowercased email (§7.4 D5 algorithm). After that, D3 (subscription
state mismatch — needs `subscriptions?status=all`).

### Iteration 2.5 — `/simplify` pass (review + cleanup)

**Drive pointers:** none (purely internal; no spec changes).

**Added:** `src/lib/validation/patterns.ts` (shared `SIMPLE_EMAIL_RE`,
`RESTRICTED_KEY_RE`); `src/lib/errors/describe.ts` (shared `describeError`);
`audit_runs.error_message text` column.

**Fixed:**
- 4× `as never` casts removed: `drift_findings.{stripeValue,csvValue}` now
  `$type<unknown>()` on the schema; `workspaces.stripe_account_id` brand
  applied via constructor; `audit_runs.errorMessage` is a real column (no
  longer stuffed into `stripe_cursor`).
- **`csv_blob_ref` permanent-null bug** — intake adds
  `setAuditCsvBlobRef(auditId, path)` which the route wires to a one-shot
  `UPDATE audits SET csv_blob_ref = $1 WHERE id = $2` after upload. Test
  asserts the call.
- **Sequential Stripe pagination** in `runScan` → `Promise.all` over
  `listWebhookEndpoints` + `listEventsSince`. Free latency win, ~1 RTT
  saved per scan.
- **Two INSERTs without a transaction** in `persistFindings` →
  `db.transaction(...)`. Drift findings now also use
  `.onConflictDoNothing({ target: [auditRunId, dedupeKey] })` so Inngest
  retries don't duplicate rows.
- Duplicated regex patterns + `describe(err)` consolidated.
- Comment cull: deleted WHAT-narration in `intake.ts` (numbered step
  comments), `run-scan.ts` (header spec quote, TODO narration),
  `d2-webhook-delivery.ts` (algorithm restatement, self-describing
  JSDoc), `stripe-client.ts` (header + JSDoc), `csv/parser.ts` (header
  spec narration, library-behavior comment), `log/safe.ts` (header
  spec narration), `db/schema.ts` (header spec narration), `route.ts`
  (stale "drizzle-orm helpers" comment). Kept WHY (denormalisation
  rationale, retry-in-flight, master R2 caveat, severity rubric source,
  unique-constraint reason).
- Dead `void toAuditRunId` import in `db-adapters.ts` removed.

**Deferred (will revisit when load justifies):** zod-validated `env.ts`
(consistency, not correctness); `RunScanDeps` collapse to two interfaces
(abstraction earns its keep for tests); token-bucket Map eviction
(months of headroom); CSV streaming (10 MB cap); Inngest step splitting
(idempotent insert is enough until cron lands D5); DB pool bump.

**Test count:** 70 (unchanged — no behavior changes; only one new
assertion added inline to the CSV happy-path intake test).

**End state:** Same as iteration 2 (D2 detector wired end-to-end), with
correctness, idempotency, and parallelism patched.

**Next:** D5 detector — customer-existence drift. Plumbing required:
`parseCsvFromStorage(blobRef)` (download from Supabase Storage →
sealed-box decrypt → `parseCsv`) + `IndexedCsv` keyed on lowercased
email + `external_customer_id`. (Drive: §7.4 D5, §7.6 CSV schema, §7.5
Stripe `/v1/invoices?status=paid` for the "paid in last 90d" filter.)

### Iteration 3 — D5 customer-existence drift (engine reads the CSV)

**Drive pointers:** part-3a §7.4 D5 (algorithm), §7.5 (Stripe `/v1/invoices`
+ `/v1/subscriptions` access pattern), §7.6 (CSV schema). Plan agent review
captured in `Decisions locked` of the iteration plan.

**Added:**
- `src/lib/storage/csv.ts` — `downloadEncryptedCsv(blobRef)` mirroring the
  upload's Supabase + local-fs fallback (accepts both full
  `csv-uploads/...` and relative `{ws}/{audit}.csv.enc` shapes).
- `src/lib/csv/from-storage.ts` — `loadCsvFromStorage(blobRef, deps)` pure
  orchestration over injected `download` / `decryptBytes` / `parse`.
- `src/lib/recon/csv-index.ts` — `IndexedCsv` with `byEmail` (lowercased)
  and `byExternalCustomerId` maps + `totalRows`. Last-write-wins on dup
  keys.
- `src/lib/recon/types.ts` — `StripeCustomer`, `StripeInvoice`,
  `StripeSubscription` shapes + `expandedCustomer()` helper for the
  `expand[]=data.customer` arrival path.
- `src/lib/recon/stripe-client.ts` — `listPaidInvoicesSince(epoch)`
  (`/invoices?status=paid&created[gte]=…&expand[]=data.customer`) and
  `listSubscriptionsForCustomer(id)`
  (`/subscriptions?customer=…&status=all&limit=10`).
- `src/lib/recon/detectors/d5-customer-existence.ts` — pure `detectD5`
  detector. Aggregates paid 90d cents per Stripe customer, joins on
  lowercased email, emits `critical` for ghosts with active sub
  (`active`/`trialing`/`past_due`) and `high` for one-time-only ghosts.
  `dollarImpactCents = sum(paid 90d)` (no annualisation; severity bit
  encodes ongoing-vs-one-time, PDF cover projects later). Skips silently
  when Stripe customer has no email (can't join). `classifyGhostStatus`
  exported for the orchestrator's per-ghost lookup.
- `runScan` restructured into phases: phase 1 parallel
  `[endpoints, events, invoices, csv]`; phase 2 compute ghost set
  (paid customer ∉ csv.byEmail); phase 3 N+1 `?customer={id}` sub
  lookups for ghosts only (concurrent via `Promise.all`). D2 always
  runs; D5 only runs if `csvBlobRef !== null`.
- `db-adapters.ts` — `loadContext` now returns `csvBlobRef`; new
  `buildLoadCsv(decryptBytes)` factory that returns a `loadCsv` adapter
  bound to the inngest handler's keys.
- `inngest.ts` — wires the new deps (`loadCsv`, the two new Stripe
  paginators) into `runScan`.

**Fixed:** none — clean build on top of iteration 2.5.

**Test count:** 91 (was 70). New: storage round-trip (2), from-storage
(1), csv-index (4), D5 detector (9, including `classifyGhostStatus`
table-tests), StripeClient additions (2), runScan D5 cases (3).

**Decisions locked (from Plan agent review):**
1. Dollar impact = 90d-paid sum (no `×4` annualisation).
2. Per-ghost subs lookup, not bulk (N+1 with N small; bulk
   `subscriptions?created[gte]=t-90d` would miss long-tenured subs —
   the modal ghost case).
3. Dedupe key includes `paidUsd` bucket (`Math.floor(cents/100)`) so
   re-payments crossing $1 boundaries create new findings instead of
   colliding via `onConflictDoNothing`.
4. `loadCsv` adapter takes injected `decryptBytes`; env reads stay in
   the inngest handler.

**End state:** A submitted audit *with a CSV* now finds both webhook
delivery problems (D2) and customer-existence drift (D5). Inngest fires
`audit.run.requested` → handler decrypts key → 4-way parallel pull
(endpoints, events, paid invoices, encrypted CSV) → ghost set computed →
per-ghost sub lookup → D2+D5 findings inserted (transactional, idempotent
on retry via `dedupe_key`). For audits without a CSV, D5 is skipped
silently and only D2 runs.

**Next:** D3 — subscription state mismatch. Drive: §7.4 D3. Reuse
`IndexedCsv.byExternalCustomerId` (added now for this reason) +
`StripeClient.paginate` for `/subscriptions?status=all&created[gte]=…`.
Same orchestrator splice point. The detector keys on
`external_customer_id` first, falls back to lowercased email
(§7.4 D3 verbatim). Severity is direction-dependent: Stripe-active +
CSV-canceled = `critical` (leaked service); Stripe-canceled +
CSV-active = `high` (phantom paying user).

### Iteration 3.5 — `/simplify` pass (review + cleanup)

**Drive pointers:** none — pure cleanup.

**Fixed:**
- **Ghost-set duplication** — `run-scan.ts` was re-walking `invoices` to
  compute the ghost set, duplicating `aggregatePaidByCustomer` from the
  D5 detector. The duplicate path was missing the `customer.deleted`
  filter (silent bug risk). Fix: exported `aggregatePaidByCustomer` +
  `AggregatedCustomer` from the detector; orchestrator now does a single
  aggregation pass and passes `aggregates` into `detectD5`. The detector
  signature changed from `{invoices, ...}` → `{aggregates, ...}`. Tests
  call `aggregatePaidByCustomer(invoices)` first.
- **Inline `expandedCustomer` re-derivation** in `run-scan.ts:173-177`
  vanished as part of the fusion above.
- **`csv-index.ts` double-lowercase** — `parseCsv` already lowercases
  `email`; the index trusted that invariant defensively. Dropped the
  redundant `.toLowerCase()`; documented the invariant on
  `ParsedRow.email`.
- **`ACTIVE_SUB_STATUSES`** typed `ReadonlySet<StripeSubscription["status"]>`
  (was `ReadonlySet<string>`) so a typo would now fail to compile.
  `classifyGhostStatus` arg type tightened the same way.
- Comment cull: WHAT-narration in `run-scan.ts` phase header,
  `fetchGhostSubStatus` JSDoc (function renamed +
  shrunk), `buildLoadCsv` JSDoc trimmed to one line, `aggregatePaidByCustomer`
  inline comment now cites §7.4.
- Obsolete "case-insensitive" csv-index test deleted (the contract is
  now "parser pre-lowercases", which `csv/parser.test.ts` already
  enforces).

**Deferred (revisit when load justifies):**
- `RunScanDeps` regroup into `{ db, csv, stripe, crypto }` — touches
  every test + the inngest wiring; defer until D3/D6 add more deps.
- Inngest single `step.run` block — bigger refactor; revisit when cron
  schedules land (D5+ in the build plan).
- `?status=active&limit=1` micro-optimisation — current `?status=all&limit=10`
  is one call covering the typical case; the multi-call alternative
  trades bytes for round-trips. Keep current.
- `makeDeps` test bag split into `FixtureKnobs` + `Partial<RunScanDeps>` —
  defensible either way; keep flat for now.

**Refuted:** Promise.all-over-Bottleneck pattern is correct; customer-id
keying in `aggregatePaidByCustomer` is correct (CSV ghost check uses
`agg.email`); `expandedCustomer` is not a hot-path concern; 30 MB CSV
peak heap is fine on Node serverless; `node:path` doesn't apply to
bucket-prefix stripping.

**Test count:** 91 (was 91). Net: −1 obsolete test, +1 aggregator-skips-deleted test.

**End state:** same as iteration 3 — D2 + D5 wired end-to-end — with
duplicated ghost-walking removed and one silent `deleted=true` bug
risk eliminated.

**Next:** D3 (subscription state mismatch). Reuses the new
`IndexedCsv.byExternalCustomerId` (added in iteration 3 for this).
Drive: §7.4 D3.

### Iteration 4 — D3 subscription state mismatch

**Drive pointers:** part-3a §7.4 D3 (algorithm + direction-locked severity
rubric); §7.5 (`/v1/subscriptions?status=all&created[gte]=…&expand[]=data.customer`).

**Added:**
- `src/lib/recon/stripe-client.ts` — `listSubscriptionsCreatedSince(epoch)`
  paginator (status=all, customer expanded so the email-fallback lookup
  in D3 doesn't need a follow-up call per row).
- `src/lib/recon/detectors/d3-subscription-state.ts` — pure detector. CSV
  lookup tries `byExternalCustomerId` first (works when the founder uses
  Stripe's customer id as their internal id) then falls back to lowercased
  `byEmail`. Two direction-locked findings per §7.4:
    - Stripe `active` + CSV `canceled` → `critical` (leaked service:
      paying customer locked out of the app — refund liability)
    - Stripe `canceled` + CSV `active` → `high` (phantom paying user:
      ongoing access without billing — revenue leak)
  All other status combos (trialing/past_due/paused/incomplete) defer to
  V1.5; the D6 detector covers the dunning-specific direction.
- `runScan` phase 1: subs pull added to the parallel fan-out, conditional
  on `csvBlobRef !== null` (D3 only emits when there's a CSV row to
  compare). 5-way `Promise.all` now: endpoints, events, invoices, csv,
  subs. D3 splices into the `findings` array after D5.
- `inngest.ts` wires `listSubscriptionsCreatedSince` through
  `buildStripeClient`.

**Decisions locked:**
1. **D3 dollar impact = 0 in V1.** §7.4 leaves the formula unspecified;
   severity bit alone carries the urgency. PDF cover headline excludes
   D3 from the leakage total but lists D3 findings under "data integrity"
   later.
2. **V1 only handles `active`↔`canceled`.** Other combos generate noise
   without clear remediation; revisit when the dashboard ships ack/dismiss
   in V1.5.
3. **Subs pull is conditional on CSV.** D3 (and D6/D7/D4 later) all need
   CSV to do anything; pulling subs without one would burn Stripe budget
   for no findings.
4. **Lookup order: external_customer_id → email.** Spec verbatim. The
   email fallback handles the common case where founders use their own
   internal user id (not Stripe's customer id) for `external_customer_id`.

**Test count:** 105 (was 91). New: D3 detector (10), Stripe paginator
URL filter (1), runScan D3 cases (3).

**End state:** A real audit with a CSV now produces D2 + D5 + D3
findings. The orchestrator's findings array is `[...d2, ...d5, ...d3]`
and `audit_runs.total_leakage_cents` accumulates `critical` + `high`
dollar impacts (D3 contributes 0 in V1; D2 contributes 0;
D5 contributes the 90d-paid sum per ghost).

**Next:** D6 — failed-payment / dunning drift. Drive: §7.4 D6. Reuses
the subscriptions list from D3's pull (filter to
`status ∈ {past_due, unpaid}`); detector fires when CSV `status=active`
without a `is_payment_failed` flag. Dollar impact:
`monthly_amount × p_churn_at_3_failed_attempts (heuristic 0.65)` per the
spec. The subs created window may need to widen (past_due subs are often
older than 90d) — flag for design review at the start of the iteration.

### Iteration 4.5 — `/simplify` pass (review + cleanup)

**Drive pointers:** none — pure cleanup.

**Fixed:**
- **`IndexedCsv.findCustomer(customerId, email)`** — id-first, email-fallback
  join used by D3 (and D6/D7 when they land). D5 keeps `byEmail` direct
  because §7.4 specifies email-only matching for that detector. Replaced
  D3's private `lookupCsvRow` helper with the shared method.
- **`URLSearchParams` in `stripe-client.ts`** — extracted a private
  `listPath(resource, params)` helper. Replaced 4 endpoints' hand-rolled
  `%5Bgte%5D`/`%5B%5D` literals with structured params; `URLSearchParams`
  encodes brackets identically so all existing URL-substring tests pass
  unchanged.
- **`buildMockStripeClient(overrides?)` test helper** — hoisted in
  `run-scan.test.ts`. Replaced 3 ad-hoc 5-method mocks with override-only
  calls. D6/D7 won't compound the duplication.
- **Comment cull**: `d3-subscription-state.ts` header trimmed to
  "leaked-service / phantom" framing + spec ref; dollar-block comment
  shrunk to one line; `Direction` type alias inlined into `compareStatus`'s
  return type. `run-scan.ts` Phase 1 narration trimmed to the WHY (CSV
  gating). `d3-subscription-state.test.ts` and `run-scan.test.ts`
  narrative comments deleted.
- **`stripe-client.ts:listSubscriptionsForCustomer` comment drift** —
  comment said "limit=1" but path used `limit=10`; updated comment to
  reflect the actual code (covers the typical multi-sub case;
  `classifyGhostStatus` short-circuits on first active-tier status).

**Deferred:**
- Phase 1 fan-out throttling (50 req/s reservoir starvation by events
  list) — defer to 1K-audit load.
- Memory streaming on subs/invoices/events arrays (~70 MB worst case
  at 10K subs) — defer; converting detectors to AsyncIterable input is a
  one-line change when needed.
- `csvDependent<T>(fn, fallback)` helper for the conditional-on-CSV
  ternary — defer until D6/D7 add more sites.

**Refuted:**
- D3/D5 customer-set "overlap" — disjoint by detector contract (D3 fires
  only when csvRow exists; D5 only when it doesn't).
- `byExternalCustomerId.get` wasted on internal-id workspaces — 50ns;
  fine forever.
- Per-finding `stripeValue`/`csvValue` jsonb allocation — gated by strict
  `active`↔`canceled` mismatch (<1% of subs).
- Stripe URL `%5Bgte%5D` literal-encoding — Stripe accepts both forms;
  URL constructor normalises identically.
- `buildFinding` shared helper across D2/D3/D5 — would save ~3 lines per
  call; per-detector payloads diverge enough to keep inline.

**Test count:** 109 (was 105). New: `findCustomer` (4 cases on `IndexedCsv`).

**End state:** same as iteration 4 — D2 + D5 + D3 wired end-to-end —
with the join helper consolidated, URL building unified, and test mocks
de-duplicated.

**Next:** D6 (failed-payment / dunning drift). Drive: §7.4 D6. Reuses
`subscriptions` from D3's pull (filter to `status ∈ {past_due, unpaid}`)
and `IndexedCsv.findCustomer`. ⚠️ Design check at iteration start: D3's
`created[gte]=t-90d` window may miss long-tenured `past_due` subs — pull
window may need to widen for D6.

### Iteration 5 — audit fixes (`/gstack-cso` + `/gstack-review` sweep)

**Drive pointers:** none — driven by local audits, not the spec.

**Audited:** `/gstack-cso` daily mode + `/gstack-review` against
`b50c8e5..428c4de`. Outputs: `docs/audits/cso-2026-04-29.md` (6
findings), `docs/audits/review-2026-04-29.md` (8 findings),
`docs/audits/ISSUES.md` (consolidated, 0 overlap), `FIX-PLAN.md`
(14 atomic steps).

**Fixed (commits `7d915f5..dd766d8`):**
- R1 (CRIT) — `webhook_endpoints_observed` insert now `onConflictDoNothing`;
  Inngest retries no longer deadlock the audit forever.
- R2 (CRIT) — CSV parser warnings stripped of raw input echoes;
  intake failure logs project to structural fields only. PII stops at
  the response body, never reaches stdout.
- S1 (HIGH) — `getClientIp()` (new `src/lib/http/client-ip.ts`) reads
  `x-vercel-forwarded-for` in prod, never trusts spoofable
  `x-forwarded-for`. Per-IP rate limit now enforces.
- R3 (HIGH) — `fetchWithBackoff` retries 5xx + network errors,
  honors `Retry-After` (clamped 30s).
- S2/S3/S4/S5 (MED) — `MAX_CSV_BYTES` enforced at trust boundary;
  Supabase env required in prod (`src/instrumentation.ts`);
  `INNGEST_SIGNING_KEY` asserted at startup; CSP/HSTS/etc. headers in
  `next.config.ts`.
- R5 (MED) — `workspaces` unique on `(owner_user_id, stripe_account_id)`;
  intake upserts (silent-key-rotation default per FIX-PLAN). Migration
  `drizzle/0001_workspace_unique.sql` (not yet applied to dev DB).
- R6 (MED) — `IntakeDeps.persist` split into `upsertWorkspace` +
  `createAuditRun`; CSV upload now precedes `audit_run` row creation,
  so failed uploads no longer leave orphan pending runs.
- R4 (MED) — `runScan` phase 1a/1b split: D2 inputs `Promise.all`
  (required), CSV+invoices+subs `Promise.allSettled` (degraded).
  D2 produces findings even when CSV decrypt or sub list fails.
  New optional `RunScanResult.partialErrors` for V1.5 dashboard surface.
- R7 (LOW) — `paginate<T>` capped at 1000 pages with labeled error.
- R8 (LOW) — misleading short-circuit comment on subs lookup corrected.
- S6 (LOW) — postcss CVE tracked (no exploit path; see Tracked CVEs).

**Test count:** 129 (was 109). New: db-adapters idempotency (2),
csv-parser PII regression (1), client-ip (4), stripe-client retries (3),
storage prod-assert (2), workspace upsert (1), intake post-upload-create (1),
runScan graceful degradation (3), paginate runaway guard (1), log/safe
PII regression (1), misc (1).

**End state:** Audit pipeline clean. Working tree green. Migration
`drizzle/0001_*.sql` queued for dev push. 14 fix commits not yet pushed.

**Next:** D6 (carries forward; design checks now resolved).

### Iteration 6 — D6 failed-payment / dunning drift detector

**Drive pointers:** part-3a §7.4 D6 (algorithm + trigger). Plan agent's
spec verification recorded in `.claude/plans/continue-development-according-to-linear-hartmanis.md`.

**Added:**
- `src/lib/csv/parser.ts` — `is_payment_failed` added to `OPTIONAL_FIELDS`;
  `ParsedRow.isPaymentFailed?: boolean`. Boolean parsed via existing
  `parseBool` helper (mirrors `is_trial`). Soft warning on malformed
  values; missing/blank → undefined; column absent → undefined.
  Fixture `tests/fixtures/sample-app-db.csv` extended: ~5% of rows
  populated with `true`, rest blank. Commit `a6bb925`.
- `src/lib/recon/detectors/d6-failed-payment.ts` — pure D6 detector.
  Filters Stripe subs to `status ∈ {past_due, unpaid}`, joins CSV via
  `IndexedCsv.findCustomer`, fires `high` when CSV `status === "active"`
  and `!isPaymentFailed`. Suppresses when app already knows. Dollar
  impact: `Math.round((csv.mrrCents ?? 0) * 0.65)` per spec heuristic
  `CHURN_PROB_AT_PAST_DUE`. Commit `4f6b7fa`.
- `src/lib/recon/run-scan.ts` — D6 splices after D3 inside the
  `if (indexedCsv && invoices && subscriptions)` gate. Reuses the
  `listSubscriptionsCreatedSince(t-90d)` result already pulled for D3
  — no new Stripe paginator. Commit `acf72b5`.

**Decisions locked (user-confirmed via AskUserQuestion before plan):**
1. **Subscription window:** reuse 90d pull, accept misses on long-tenured
   past_due subs (cron will catch). No new `listSubscriptionsByStatus`
   paginator.
2. **CSV trigger:** `is_payment_failed` is the suppress signal. When the
   column is missing on the row (or column not in the CSV at all), D6
   treats it as "not flagged" and fires.
3. **Dollar impact formula:** `mrrCents × 0.65`, hardcoded constant.
   `mrrCents` missing → impact 0, finding still emitted (severity carries
   the urgency).
4. **Severity:** single `high` tier. Mirrors D3 phantom-paying-user.

**Test count:** 142 (was 129). New: parser is_payment_failed (4),
D6 detector (7), runScan D6 cases (2).

**End state:** D2 + D5 + D3 + **D6** wired end-to-end. A submitted audit
with a CSV now produces D2 + D5 + D3 + D6 findings. `total_leakage_cents`
rolls D6's `high` impacts into the same aggregator as D5's critical
ghosts and D3's leaked-service rows.

**Next:** D7 — trial / period-end drift. Drive: §7.4 D7. Detector triggers
when CSV `current_period_end` disagrees with Stripe sub
`current_period_end` beyond a tolerance (TBD per spec). Reuses existing
`listSubscriptionsCreatedSince` pull — no new Stripe paginator likely.

### Iteration 7 — D7 trial / period-end drift detector

**Drive pointers:** part-3a §7.4 D7. Spec parameters resolved via user
AskUserQuestion (24h tolerance, single-detector trial+cpe scope,
mrr×0.20 churn heuristic).

**Added:**
- `src/lib/recon/types.ts` — `StripeSubscription` extended with
  optional `current_period_end?: number` and `trial_end?: number | null`
  (epoch seconds). Existing detectors unaffected (fields ignored).
- `src/lib/recon/detectors/d7-period-end-drift.ts` — pure D7 detector.
  For trialing subs uses `trial_end` (falls back to `current_period_end`
  if `trial_end` is null); for non-trialing uses `current_period_end`.
  Skips silently when neither side has the date. Tolerance:
  `|stripeRef − csv.currentPeriodEnd| ≤ 24h` → suppress; beyond → fire
  `high` finding. Dollar impact: `Math.round(mrrCents × 0.20)` per
  `CHURN_PROB_AT_PERIOD_DRIFT`. Commit `1a69fb2`.
- `src/lib/recon/run-scan.ts` — D7 splices after D6 inside the
  CSV-gated block. No new Stripe paginator; reuses
  `listSubscriptionsCreatedSince(t-90d)` already pulled for D3/D6.
  Commit `18a140f`.

**Decisions locked (user-confirmed via AskUserQuestion before plan):**
1. **Tolerance:** 24h. Catches real drift, ignores clock skew + the
   webhook-to-DB propagation gap.
2. **Scope:** trial-end and period-end in one detector. Detector dispatches
   on `sub.status === "trialing"` to choose which Stripe field to
   compare. CSV side has only `currentPeriodEnd`, so it's the fixed RHS.
3. **Dollar impact:** `mrrCents × 0.20`, hardcoded constant. Lower than
   D6's 0.65 because period-end drift is data-integrity / refund-dispute
   risk, not active leakage.
4. **Severity:** single `high` tier. Matches D6's pattern; rolls into
   `total_leakage_cents`.

**Test count:** 152 (was 142). New: D7 detector (8), runScan D7 cases (2).

**End state:** D2 + D5 + D3 + D6 + **D7** wired end-to-end. With D1 and
D4 still pending, the engine now covers 5 of the 7 detectors. Audit
pipeline still blocked from production by the un-applied
`drizzle/0001_workspace_unique.sql` migration (R5 fix).

**Next:** D4 — plan / price drift. Drive: §7.4 D4. Detector triggers
when Stripe sub price-id doesn't match the workspace's `plan_code →
price_id` map. Requires a NEW workspace-scoped configuration table /
intake field for the plan-code map (CLAUDE.md detector taxonomy:
"yes (+ plan_code→price_id map)"). Plus extending `StripeSubscription`
to surface `items.data[].price.id`. Likely the largest detector
iteration so far — splits into a config-table sub-iteration + the
detector itself.

<!-- Future iterations append below this comment. -->

### Iteration 8 — P0 review-fix sweep

**Drive pointers:** none — driven by `/gstack-review` against
`c904ad8..HEAD` (`docs/audits/` not regenerated this iteration; review
findings live in the agent's last-message report). Six P0 findings
closed: C1, C2, C5, C6, C7, C9.

**Fixed:**
- **C1 — D7 broken on Basil API version.** Stripe API 2025-03-31
  (Basil) deprecated subscription-level `current_period_end` and moved
  it to `items.data[].current_period_end`. With `STRIPE_API_VERSION=
  2025-08-27.basil` pinned in `.env.example`, D7 was silently producing
  zero findings on every non-trialing sub. `StripeSubscription` extended
  with `items.data[]`. Paginators expand `data.items`. `stripeReferenceMs`
  reads `items[0].current_period_end` first, falls back to top-level for
  legacy versions. Two regression tests cover Basil shape and items-takes-
  precedence ordering. Commit `bb21147`.
- **C5 — `markRunning` corruption on Inngest retry.** Was unconditional
  UPDATE; reset terminal-state runs back to `running` on retry, then
  runScan re-executed against a fresh 90-day Stripe window, clobbering
  `findings_count` and `total_leakage_cents`. Now filters on `status=
  'pending'` and returns boolean; `runScan` short-circuits with `ok=true`
  when the row was already terminal. Commit `27c6307`.
- **C7 — DoS: `req.formData()` reads body before size check.** Added
  Content-Length pre-check in `route.ts` rejecting >MAX_CSV_BYTES + 64KB
  envelope margin with 413 immediately. Existing post-formData
  `csvFile.size` check stays as defense-in-depth. Commit `c48db90`.
- **C2 — `partialErrors` silent corruption.** loadCsv-fail / partial-
  Stripe-fail audits were marked `completed` with no DB record of the
  degradation. Added `audit_runs.partial_errors jsonb` (migration
  `0002_audit_run_partial_errors.sql`); `markCompleted` threads the array
  through. New `scrubString` in `log/safe.ts` strips Stripe IDs (cus_/
  sub_/in_/evt_/...), restricted/secret keys, and emails — defense
  against PII embedded in Stripe error bodies via `body.slice(0, 200)`.
  Commit `a0afa90`.
- **C9 — Stripe retries bypass Bottleneck reservoir.** `limiter.schedule()`
  held one slot for the entire `fetchWithBackoff` call (up to 4 attempts),
  letting sustained 5xx push real req/s past Stripe's 100/s live cap.
  Each attempt now re-acquires a slot; retry sleeps happen between
  schedules. Commit `7b68de5`.
- **C6 — Workspace unique idx NULL handling.** Postgres treats NULLs as
  DISTINCT in unique indexes by default; `workspaces.stripe_account_id`
  is nullable, and `dev-seed.ts` inserts without it. Two seed runs would
  both succeed, breaking R5 idempotency. Added `NULLS NOT DISTINCT`
  (Postgres 15+, Supabase default) to migration `0001_workspace_unique.
  sql`. `dev-seed` now supplies `acct_seed_placeholder` + `onConflictDo
  Update`. Schema comment flags the SQL-level modifier (Drizzle's
  `uniqueIndex` doesn't expose NULLS NOT DISTINCT yet). Commit `8275fed`.

**Test count:** 165 (was 152). New: D7 Basil shape (2), markRunning
idempotent transitions (2), route 413 size guard (2), `scrubString` (4),
`partialErrors` persistence + scrub (1), C9 retry-acquires-slot (1).

**End state:** Five P0 production-grade bugs closed. D7 now functional
on Basil. Audit pipeline still blocked from prod deploy by the two un-
applied migrations (`0001_workspace_unique.sql` + `0002_audit_run_
partial_errors.sql`); both are queued for the next `npm run db:push` run
the user does locally.

**Next:** Iteration 9 — P1 correctness fixes (cross-detector double-
count, csv-index multi-valued maps, parseDate sanity range,
persistFindings chunking, ghost-sub fan-out cap, client-ip crypto, rate-
limit timing). 8 commits, ~4h.

### Iteration 9 — P1 correctness sweep

**Drive pointers:** none — review-driven (C3, C4, C8, C10, C11 + H1, H2).

**Fixed (commits `c00d48f..9a17130`):**
- **C3 — Cross-detector leakage double-count.** D6 + D7 firing on the
  same sub previously summed `mrr * 0.65 + mrr * 0.20 = 0.85 * mrr` into
  `total_leakage_cents` — PDF cover headline systematically inflated.
  New `src/lib/recon/leakage.ts:computeTotalLeakageCents` groups by
  `stripeObjectId` and takes max impact per group; D2 endpoint findings
  (no stripeObjectId) keep simple Σ semantics. 6 unit tests + 1 runScan-
  level integration. Commit `c00d48f`.
- **C4 — csv-index last-write-wins.** `Map<key, ParsedRow>` overwrote on
  duplicate emails, so multi-sub customers (one user, N rows) silently
  lost N-1 of those rows from D3/D6/D7. Now `Map<key, ParsedRow[]>`;
  `findCustomer` returns all matches; detectors iterate. Parser emits
  duplicate-key warnings so founders see when a CSV has accidental vs
  intentional dups. Test count rises substantially across 5 files.
  Commit `03c99bd`.
- **C8 — `parseDate` ambiguity.** A 10-digit numeric internal user-ID
  (e.g. 1234567890) parsed as 2009-02-13 epoch. D7 then compared vs ~2026
  Stripe values, generating a 16-year drift "high" finding for every row.
  `parseDate` now rejects results outside `[2020-01-01, 2100-01-01)` —
  malformed-row warning fires instead. Commit `d291eec`.
- **C10 — `persistFindings` no chunking.** Single bulk INSERT of all
  findings would overflow Postgres's 65,535 bind-parameter cap at ~5,460+
  rows × 12 columns, failing the entire audit at persist time. Now chunks
  into batches of 1000 inside the existing transaction. New
  `src/lib/util/chunk.ts` (also reused in 9.5). Commit `8daaa60`.
- **C11 — `fetchSubStatusForCustomers` unbounded fan-out.** 1000+ ghost
  customers allocated 1000 concurrent async iterators; Bottleneck rate-
  limited the actual fetches but in-flight iterator memory scaled with
  ghost count. Now `chunk(customerIds, 10)` → sequential `Promise.all`
  per batch. Test asserts max-in-flight ≤ 10. Commit `fd271f9`.
- **H1 — `client-ip` crypto + VERCEL assertion.** `Math.random().to
  String(36)` was not crypto-random despite the comment claim; replaced
  with `node:crypto.randomBytes(8).toString('hex')` (16 hex chars, 64
  bits entropy). New startup assertion in `instrumentation.ts` requires
  `VERCEL=1` in production so a non-Vercel deploy fails to boot rather
  than silently losing rate limiting (every request would otherwise hit
  `opaqueUnknown` and bypass the bucket). Commit `4a9d330`.
- **H2 — Per-email rate-limit griefing.** Attacker with victim's email
  + any well-formed-but-fake `rk_` key could burn the victim's 3/hr
  signup bucket via probe-failure spam. Reordered intake so per-email
  bucket consumption happens AFTER probe success only. IP bucket still
  runs first (right gate for unauthenticated flood). Commit `9a17130`.

**Test count:** 187 (was 165). New: leakage (6), runScan C3 + C11 (2),
csv-index multi-valued (5), parser duplicate-key + date-sanity (6),
detector multi-row (1), chunk util (4), persistFindings chunking (1),
client-ip format update (in-place), intake H2 (1), instrumentation
assertion (untested — covered in Iter 10 test fill).

**End state:** Audit pipeline correctness materially upgraded. Cross-
detector leakage no longer inflated. Multi-sub customers fully covered
by D3/D6/D7. Date misparsing eliminated. Postgres-cap and memory-
pressure failure modes closed. Rate-limit and randomness boundaries
hardened. Migrations 0001 + 0002 still un-applied; `db:push` queued.

**Next:** Iteration 10 — informational sweep + test gap fill (stale
comments, dead exports, magic-number consolidation, dedupe key cleanup,
plus 16+ tests for previously-uncovered branches). 3 commits, ~2h.

### Iteration 10 — informational sweep + test gap fill

**Drive pointers:** none — review-driven cleanup (I1, I2, I3, I5, H4 +
I7-I12 test gaps).

**Fixed (commits `344da00..7f3aee5`):**
- **I3 — heuristics consolidated.** New `src/lib/recon/heuristics.ts`
  exports `CHURN_PROBS = { pastDue: 0.65, periodDrift: 0.20 }`. D6 + D7
  import from it. Single source of truth for the PDF cover.
- **I5 — D6/D7 header trims.** Removed WHAT-narration restating algorithm
  visible in function bodies. One-line spec refs.
- **I2 — `parseRetryAfter` no longer exported.** Used only inside
  `stripe-client.ts`; not part of any public surface.
- **I1 — stale comments updated.** `run-scan.ts` JSDoc + inline comments
  now mention D5/D3/D6/D7 (was D5/D3-only).
- **H4 — dedupe key stability.** D6 dropped `mrrCents` from the
  normalizedValuePair; D7 dropped the `deltaDays` bucket. Identity is
  now `(category, sub.id, csvRow.externalId)` + a static field marker —
  stable across re-scans (CSV repricing, drift bucket-boundary crossings)
  so V1.5 dashboard ack/dismiss state survives re-runs.
- **I7 — D6 null-email + id-miss skip path** test added (regression
  guard against `findCustomer` returning truthy on missing match).
- **I8 — D7 negative-direction drift + 24h+1ms boundary** tests added
  (regression guards for `Math.abs` and `<=` boundary).
- **I12 — `instrumentation.register` test file** added covering NODE_ENV
  no-op, S4 INNGEST_SIGNING_KEY assertion, H1 VERCEL=1 assertion.

**Test count:** 193 (was 187). New: D6 null-email skip (1), D7 negative
drift + boundary (2), instrumentation register (3).

**End state:** All P0 + P1 + informational cleanup from the
`/gstack-review` 2026-04-30 audit complete. 18 commits across iterations
8/9/10 closing 23 of 28 findings. Five deferred items captured below
under Tracked Risks; revisit pre-V1 launch (2026-06-25).

**Next:** D4 — plan / price drift detector. Per `CLAUDE.md` taxonomy:
needs `plan_code → price_id` map per workspace. New schema work
(workspace-scoped JSONB column or separate config table) + intake-side
ingestion flow. Likely the largest detector iteration so far; warrants a
brief design pass before coding.

## Tracked Risks (deferred from `/gstack-review` 2026-04-30 audit)

Each item is a known limitation with a defined trigger for revisiting.
None block V1 launch on their own; all are accepted trade-offs against
shipping pressure.

- **H3 — workspace upsert auth-rotation.** Conflict on
  `(owner_user_id, stripe_account_id)` overwrites `stripe_key_encrypted`.
  An attacker possessing ANY rk_ key for the victim's Stripe account can
  replace the workspace's stored key. V1 is audit-only (no recurring
  access) so blast radius is bounded. Mitigation: email verification
  before mutating an existing workspace's encrypted key. **Trigger:**
  V1.5 dashboard ships — must precede recurring monitor runs.
- **I14 — `collect()` materializes paginators in memory.** Worst case
  100k rows × 2-5KB each = several hundred MB peak heap on a busy
  workspace. **Trigger:** real-customer heap pressure observed; convert
  detectors to consume `AsyncIterable` directly.
- **I15 — `csv-parse/sync` OOM risk on row-dense 10MB CSVs.** 500k short
  rows could OOM a 1024MB Vercel Lambda. **Trigger:** a paying customer
  trips it — switch to streaming `csv-parse` or add a row-count cap.
- **I16 — CSP `'unsafe-inline'`.** Neutralizes the primary XSS-mitigation
  value of CSP. Acknowledged in `next.config.ts` as deferred until the
  Tailwind v4 + Next 16 inline output audit. **Trigger:** V1.5 dashboard
  ships — tighten with nonce-based CSP.
- **I17 — `source` form field unconstrained.** No length cap, no
  charset allowlist. Currently flows only into `event_log`. **Trigger:**
  the field starts driving a downstream consumer that's sensitive to
  control characters or length.
- **I18 — storage path branded types.** `uploadEncryptedCsv` accepts
  raw `string` for workspaceId/auditId; callers always pass branded UUID
  types but a future caller could pass user input → path traversal.
  **Trigger:** any refactor of the storage abstraction.
- **I19 — `IntakeFailure` incomplete vs wire format.** The discriminated
  union is missing the three route-only error codes (`bad_form`,
  `not_configured`, `csv_too_large`). **Trigger:** OpenAPI spec or SDK
  generation.
- **I20 — orphan blob cleanup.** Failed `createAuditRun` after successful
  CSV upload leaves a Supabase Storage blob with no DB reference.
  Spec §7.6 declares 30-day TTL but lifecycle policy is implicit on the
  reference. **Trigger:** real customer count > 0 — add a periodic purge
  job.
- **postcss CVE-2023-44270.** Tracked in the existing CVE section below.

## Tracked CVEs

- **CVE-2023-44270** (postcss < 8.4.31, transitive via `next@16.2.4`).
  Moderate severity. No exploit path in this codebase (we don't parse
  attacker-controlled CSS at runtime; postcss runs at build time on our
  own sources). Track upstream for the Next.js bump that pulls a fixed
  postcss; revisit if Next stays pinned past V1.5 launch.
