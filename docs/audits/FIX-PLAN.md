# Fix plan — audit issues 2026-04-29

Order: pre-launch CRITICAL → HIGH → MEDIUM → post-launch LOW.
Each step is atomic. Tests must pass after each step.

Stack note: branded IDs at trust boundaries, `loggerSafe()` for any logging,
no `any` casts, vitest tests colocate next to source, ts-hero patterns.
One fix per step = one commit. Push cadence is "after each CRITICAL/HIGH" so
any deploy failure surfaces fast; MEDIUMs may batch.

## Pre-launch gate (must ship by 2026-06-25)

### Step 1 — R1: webhook_endpoints_observed onConflictDoNothing

- **Issue:** R1 (CRITICAL, 9/10) — `db-adapters.ts:141-154`
- **Root cause:** `webhook_endpoints_observed` insert lacks `onConflictDoNothing`; on Inngest retry the unique index `webhook_endpoints_ws_endpoint_run_idx (workspaceId, stripeEndpointId, auditRunId)` throws, the transaction rolls back, `audit_runs.status` stays `running`, Inngest retries forever.
- **Files to edit:**
  - `src/lib/recon/db-adapters.ts:141-154` — append `.onConflictDoNothing({ target: [webhookEndpointsObserved.workspaceId, webhookEndpointsObserved.stripeEndpointId, webhookEndpointsObserved.auditRunId] })` to the second insert. Tuple must match `schema.ts:295-299` exactly.
  - `src/lib/recon/db-adapters.test.ts` — NEW colocated test. Mock `getDb()` via DI (or use a Drizzle-pglite shim if one already exists in the repo; otherwise unit-test the SQL builder by snapshotting `.toSQL()` of the insert chain). Assert second `persistFindings` call with same `(workspaceId, stripeEndpointId, auditRunId)` triple does not throw.
- **Acceptance criteria:**
  - `npm test -- db-adapters` passes.
  - `npm test` total stays green (was 109, +1–2 new tests).
  - `npm run typecheck` clean.
- **Notes:** if `getDb()` is hard to inject, consider a thin refactor where `persistFindings` accepts `db` as a parameter and the inngest handler binds it; this preserves `gstack-review`'s "DI at function boundaries" rule. Existing `db.transaction(...)` semantics must be preserved — both inserts inside one tx.
- **Commit:** `fix: idempotent webhook_endpoints_observed insert (R1)`
- **Effort:** ~45min

### Step 2 — R2: Stop echoing PII in CSV warnings + tighten log projection

- **Issue:** R2 (CRITICAL, 9/10) — `csv/parser.ts:243` + `app/api/audit/route.ts:182` + `lib/log/safe.ts`
- **Root cause:** `parseCsv` puts raw email values inside `ParseWarning.message` (free-text); `loggerSafe()` only redacts on field names + Stripe-key value shapes, so `{ message: 'not a valid email shape: "ghost@x.io"' }` logs verbatim. `route.ts:182` logs the entire `outcome` object containing those warnings on intake failure.
- **Files to edit:**
  - `src/lib/csv/parser.ts:243, 265, 279, 293, 305, 320` — replace every `${rawValue}` interpolation in `ParseWarning.message` with structural-only text. The `row` and `field` already locate the issue. Examples:
    - `:243` → `message: "not a valid email shape"`
    - `:265` → `message: 'unknown status, treating as "active" for join'` (drop `${rawStatus}`)
    - `:279`, `:293` → `message: "not a parseable ISO/epoch date"`
    - `:305` → `message: "not a boolean"`
    - `:320` → `message: "not an integer"`
  - `src/lib/csv/parser.test.ts` — update any tests asserting against the verbose message text; assert the new structural messages instead.
  - `src/app/api/audit/route.ts:180-192` — replace the `loggerSafe({ email, outcome })` blanket projection with a structured one that only logs `kind`, `status`, and counts (drop `outcome.detail`/`outcome.errors` from logs; they still flow into the response body for the user).
  - `src/lib/log/safe.test.ts` — add a regression test: input `{ kind: "csv_malformed", errors: [{ row: 7, field: "email", message: 'not a valid email shape: "evil@x.io"' }] }` passed to `loggerSafe()` and assert the bare email substring `"evil@x.io"` does not appear anywhere in the redacted output. (This locks in the producer-side fix; it will fail today, pass after the parser change.)
- **Acceptance criteria:**
  - `npm test` green.
  - `grep -n "rawEmail\|rawStatus\|cpeRaw\|caRaw\|itRaw\|mcRaw" src/lib/csv/parser.ts` shows no interpolation of those vars inside `ParseWarning.message` literals.
  - `npm run typecheck` clean.
- **Notes:** Producer-side fix (parser) is the load-bearing one — it prevents future logs *anywhere* in the codebase from leaking the value, not just route.ts. Consumer-side projection is defense in depth. Don't remove `loggerSafe()` from the call site; keep it as the outermost wrapper.
- **Commit:** `fix: scrub PII from CSV parse warnings + tighten intake log projection (R2)`
- **Effort:** ~40min

### Step 3 — S1: Trust only platform-authoritative forwarded-for headers

- **Issue:** S1 (HIGH, 9/10) — `app/api/audit/route.ts:25-29`
- **Root cause:** `clientIp()` reads attacker-spoofable `x-forwarded-for` first hop without proxy-chain validation. Per-IP rate limit (5/hr in `AUDIT_BUCKET`) becomes a no-op when combined with email rotation.
- **Files to edit:**
  - `src/app/api/audit/route.ts:25-29` — replace `clientIp()` body. New behavior:
    1. Prefer `x-vercel-forwarded-for` (Vercel writes after stripping client headers) when `process.env.VERCEL === "1"`.
    2. Fall back to `x-real-ip` only when explicitly trusted.
    3. If nothing parseable, return a unique-ish opaque token so anonymous traffic doesn't pool into one bucket (fail-closed).
  - Optionally introduce `src/lib/http/client-ip.ts` exporting `getClientIp(req): string` — keeps the route handler thin per CLAUDE.md DI rule and is unit-testable.
  - `src/lib/http/client-ip.test.ts` — NEW. Cover: Vercel header preferred when `VERCEL=1`; spoofed `x-forwarded-for` ignored when `VERCEL=1`; fallback returns a non-shared "unknown" token.
- **Acceptance criteria:**
  - `npm test -- client-ip` passes.
  - Manually re-verify by curling locally with `--header "X-Forwarded-For: 9.9.9.9"` and confirming the rate-limit bucket key changes only on legitimate header sources (dev-mode behavior preserved).
  - `npm run typecheck` clean.
- **Notes:** Stay simple — we deploy on Vercel, so the primary path is `x-vercel-forwarded-for`. Defer multi-host `TRUSTED_PROXY_IPS` parsing until a non-Vercel deploy target lands. Add a one-line `.env.example` entry only if the env-var path ships.
- **Commit:** `fix: rate limiter reads trusted forwarded-for header (S1)`
- **Effort:** ~1h

### Step 4 — R3: Retry stripe 5xx + network errors, honor Retry-After

- **Issue:** R3 (HIGH, 9/10) — `src/lib/recon/stripe-client.ts:140-160`
- **Root cause:** `fetchWithBackoff` retries only on HTTP 429 with fixed exponential delay. Three failure modes go un-retried: network errors (ECONNRESET, ETIMEDOUT, ENOTFOUND), HTTP 5xx (Stripe regional incidents), and `Retry-After` header is ignored on 429.
- **Files to edit:**
  - `src/lib/recon/stripe-client.ts:140-164` — restructure `fetchWithBackoff`:
    - Wrap `fetchFn(url, ...)` in `try/catch`; on caught error, retry up to 3 with `500 * 2 ** attempt` backoff, otherwise rethrow.
    - Treat `resp.status === 429 || (resp.status >= 500 && resp.status < 600)` as retryable.
    - Add `parseRetryAfter(value: string | null): number | null` helper. Honor `Retry-After` (seconds, integer) when present; clamp to 30s ceiling.
  - `src/lib/recon/stripe-client.test.ts` — add three tests: 503-then-200 retries; network error retries; 429 with `Retry-After: 1` sleeps ~1s (use `vi.useFakeTimers()`).
- **Acceptance criteria:**
  - `npm test -- stripe-client` passes including 3 new tests.
  - `npm run typecheck` clean.
  - Existing 429-without-header test still passes (the fallback `500 * 2**attempt` branch covers it).
- **Notes:** Don't break the existing 429 retry test (`stripe-client.test.ts:43-59`). The `Retry-After` clamp is important: Stripe could return seconds in the hundreds during a major incident — surface a labeled error past the third retry instead. ts-hero: avoid `any`; type as `number | null`.
- **Commit:** `fix: retry stripe 5xx + network errors with Retry-After (R3)`
- **Effort:** ~1h

### Step 5 — S2: Reject oversized CSV before allocation

- **Issue:** S2 (MEDIUM, 9/10) — `app/api/audit/route.ts:48-50`
- **Root cause:** `csvFile.arrayBuffer()` is awaited in full before any size guard, so a 500 MB upload allocates 500 MB before validation. `parser.ts:143` already enforces `MAX_CSV_BYTES` but only post-decode.
- **Files to edit:**
  - `src/app/api/audit/route.ts:7,48-50` — import `MAX_CSV_BYTES` from `@/lib/csv/parser`; before `arrayBuffer()`, return `413 csv_too_large` if `csvFile.size > MAX_CSV_BYTES`.
  - No new test file — the route handler doesn't have colocated tests today (intake.test.ts tests the pure orchestrator). Add a comment in `route.ts` explaining the boundary guard is upstream of `parser.ts`'s defense-in-depth check.
- **Acceptance criteria:**
  - `npm test` green (no new tests).
  - `npm run typecheck` clean.
- **Notes:** `csvFile.size` is the spec-mandated size accessor on `File`/`Blob` and is O(1); no allocation. Keep the parser-side check (`parser.ts:143`) — it's still the right defense-in-depth.
- **Commit:** `fix: reject oversized CSV before reading body (S2)`
- **Effort:** ~10min

### Step 6 — S3: Fail-closed on missing Supabase credentials in production

- **Issue:** S3 (MEDIUM, 8/10) — `src/lib/storage/csv.ts:21-30,39-67`
- **Root cause:** `getSupabase()` returns `null` when env vars are missing, falling back to `.local-storage/`. On Vercel that disk evaporates on cold start; encrypted CSVs vanish silently.
- **Files to edit:**
  - `src/lib/storage/csv.ts` — add `export function requireSupabaseInProd(): void` that throws when `process.env.NODE_ENV === "production" && getSupabase() === null`.
  - `instrumentation.ts` — NEW file at repo root (Next 16 server lifecycle hook). Export `register()` that calls `requireSupabaseInProd()`.
  - `next.config.ts` — confirm `instrumentationHook` does not need explicit enabling in Next 16 (it's enabled by default; if not, add `experimental: { instrumentationHook: true }`).
  - `src/lib/storage/csv.test.ts` — add a test asserting `requireSupabaseInProd()` throws when `NODE_ENV=production` + envs absent. Restore `process.env` between tests.
- **Acceptance criteria:**
  - `npm test -- storage/csv` passes.
  - `npm run typecheck` clean.
  - `npm run build` succeeds in dev; deploy-time misconfig now fails the boot in prod.
- **Notes:** S3 is paired conceptually with R6 in ISSUES.md (both touch upload-failure path), but this fix is independent and lands first.
- **Commit:** `fix: assert Supabase storage configured in production (S3)`
- **Effort:** ~30min

### Step 7 — S4: Assert INNGEST_SIGNING_KEY at startup

- **Issue:** S4 (MEDIUM, 7/10) — `app/api/inngest/route.ts` + `lib/jobs/inngest.ts`
- **Root cause (verified):** `inngest@4.2.5/components/InngestCommHandler.cjs:1378-1404` already throws `"No signing key found..."` when `client.mode === "cloud"` and the key is missing. `Inngest.cjs:222-228` shows `mode` defaults to `"cloud"`. **So the library is fail-closed per request** — but failures surface as 500s on every delivery, not at deploy time. Startup assertion turns this into a deploy-fail-fast signal.
- **Files to edit:**
  - `instrumentation.ts` (extending Step 6's file) — add `if (process.env.NODE_ENV === "production" && !process.env.INNGEST_SIGNING_KEY) throw new Error("INNGEST_SIGNING_KEY required in production");`
- **Acceptance criteria:**
  - `npm test` green.
  - `npm run typecheck` clean.
  - With `NODE_ENV=production INNGEST_SIGNING_KEY=` unset, `npm run build && npm start` aborts at boot.
- **Notes:** Single substep — verification done above resolves the TENTATIVE flag.
- **Commit:** `fix: require INNGEST_SIGNING_KEY at startup in production (S4)`
- **Effort:** ~10min (after Step 6 lands)

### Step 8 — S5: Add HTTP security headers

- **Issue:** S5 (MEDIUM, 8/10) — `next.config.ts:1-7`
- **Root cause:** No CSP/HSTS/X-Content-Type-Options/Referrer-Policy/Permissions-Policy. Defense-in-depth gap.
- **Files to edit:**
  - `next.config.ts` — add `async headers()` returning the six headers from `cso-2026-04-29.md` Finding 5 recommendation. Use `'unsafe-inline'` for `script-src`/`style-src` until Tailwind v4 + Next 16 inline-script audit completes.
  - Test plan: no unit test (static config). Manual `curl -I` shows the headers; `npm run build && npm start` doesn't break SSR.
- **Acceptance criteria:**
  - `npm run build` succeeds.
  - `npm test` green.
  - Manual `curl -I` lists all six headers on `/` and `/api/audit`.
- **Notes:** CSP `connect-src 'self' https://api.stripe.com` allows the probe call. Future tightening (nonces, `frame-src` for Checkout) is V1.5.
- **Commit:** `fix: add CSP, HSTS, and core security headers (S5)`
- **Effort:** ~20min

### Step 9 — R5: Workspace upsert (lands BEFORE R6)

- **Issue:** R5 (MEDIUM, 8/10) — `app/api/audit/route.ts:99-108` + `db/schema.ts:97-114`
- **Root cause:** `workspaces` has no unique constraint on `(ownerUserId, stripeAccountId)`; intake unconditionally inserts. Refresh/double-click/retry creates orphan workspaces.
- **Files to edit:**
  - `src/lib/db/schema.ts:113-117` — add `uniqueIndex("workspaces_owner_acct_idx").on(t.ownerUserId, t.stripeAccountId)` to the `workspaces` table indices array.
  - `drizzle/0001_workspace_unique.sql` — generated via `npm run db:generate`.
  - `src/app/api/audit/route.ts:99-110` — switch the `workspaces` insert to `.onConflictDoUpdate({ target: [workspaces.ownerUserId, workspaces.stripeAccountId], set: { stripeKeyEncrypted: args.encryptedKey } })` returning the existing row's id.
  - `src/app/api/audit/intake.test.ts` — add a test mocking `persist` to be called twice with the same email + stripeAccountId; assert idempotent return.
- **Acceptance criteria:**
  - `npm run db:generate` produces migration `0001_*.sql` capturing only the new unique index.
  - `npm test` green; `npm run typecheck` clean.
- **Notes:** **Open question (flag at PR review):** the upsert sets `stripeKeyEncrypted` to the new value (= silent key rotation). Default to bumping per review report; user may want to override. **Migration safety:** `CREATE UNIQUE INDEX` will fail if existing rows already violate it — run `npm run db:push` against dev DB first; dedup if needed before prod.
- **Commit:** `fix: workspace upsert prevents duplicate rows (R5)`
- **Effort:** ~1h

### Step 10 — R6: Persist audit_run after CSV upload succeeds

- **Issue:** R6 (MEDIUM, 7/10) — `src/app/api/audit/intake.ts:156-198`
- **Root cause:** `persist()` (creates audit_run as `pending`) runs before `encryptCsv` + `uploadEncryptedCsv`. If upload throws, audit_run row stays `pending` forever and `fireAuditRequested` never fires.
- **Files to edit:**
  - `src/app/api/audit/intake.ts:156-198` — restructure to "upload before persist": split `IntakeDeps.persist` into `upsertWorkspace` (returns `{ workspaceId }`) and `createAuditRun` (returns `{ auditId, auditRunId }`). Sequence: upsert workspace → encrypt + upload CSV → create audit_run with csvBlobRef populated → fireAuditRequested. Remove `setAuditCsvBlobRef` (redundant once csv_blob_ref is set at insert time).
  - `src/app/api/audit/route.ts:85-150` — wire the new two-step DI. Remove the `eq`-based UPDATE inside route.ts.
  - `src/app/api/audit/intake.test.ts` — update mocks; add "upload-fails-then-no-audit-run" test.
- **Acceptance criteria:**
  - `npm test -- intake` green.
  - `npm run typecheck` clean.
  - Manual: induce upload failure; verify no audit_run row appears in DB.
- **Notes:** Largest blast radius — `IntakeDeps` shape changes. Run full test suite. If the refactor grows unwieldy, split deps refactor as a prep commit.
- **Commit:** `fix: create audit_run after CSV upload succeeds (R6)`
- **Effort:** ~1.5h

### Step 11 — R4: Graceful degradation on partial fan-out failure

- **Issue:** R4 (MEDIUM, 8/10) — `src/lib/recon/run-scan.ts:101-113`
- **Root cause:** `Promise.all` rejects on first rejection. CSV decrypt failure tanks entire audit even though D2 is independent.
- **Files to edit:**
  - `src/lib/recon/run-scan.ts:96-145` — split into two phases: (1a) `Promise.all([endpoints, events])` — required, throws bubble up; (1b) `Promise.allSettled([invoices, indexedCsv, subscriptions])` — log partial failures, set `indexedCsv = null` on rejection so D5/D3 skip silently. D2 always runs; D5/D3 run only when CSV+invoices+subs all succeeded.
  - `src/lib/recon/run-scan.test.ts` — add tests: CSV `loadCsv` rejects → D2 still produces findings; `listPaidInvoicesSince` rejects → D5 skipped, D2 runs; endpoints/events Stripe failure → audit fails (current behavior).
- **Acceptance criteria:**
  - `npm test -- run-scan` green; 3 new tests pass.
  - `npm run typecheck` clean.
- **Notes:** **Open question:** partial-failure errors are log-only in this plan. Stash detail on a new optional `RunScanResult.partialErrors?: string[]` field for V1.5 dashboard surface. Don't widen schema this iteration.
- **Commit:** `fix: degrade gracefully when CSV-dependent pulls fail (R4)`
- **Effort:** ~1h

## Post-launch / polish

### Step 12 — R7: max-pages guard on Stripe paginator

- **Issue:** R7 (LOW, 6/10) — `src/lib/recon/stripe-client.ts:45-66`
- **Files to edit:**
  - `src/lib/recon/stripe-client.ts:45-66` — replace `while (true)` with `for (let page = 0; page < 1000; page++)` and throw labeled error on overflow.
  - `src/lib/recon/stripe-client.test.ts` — test mocking `fetchFn` to always return `has_more: true`; assert paginator throws after 1000 pages.
- **Commit:** `fix: cap paginate at 1000 pages with labeled error (R7)`
- **Effort:** ~15min

### Step 13 — R8: Fix misleading short-circuit comment (doc-only)

- **Issue:** R8 (LOW, 7/10) — `src/lib/recon/stripe-client.ts:86-88`
- **Files to edit:**
  - `src/lib/recon/stripe-client.ts:86-88` — rewrite comment to describe actual behavior (no short-circuit at the iteration level; `classifyGhostStatus` short-circuits internally after collection).
- **Commit:** `docs: fix misleading short-circuit comment on subs lookup (R8)`
- **Effort:** ~5min

### Step 14 — S6: Track-only TODO for postcss CVE

- **Issue:** S6 (LOW, 9/10) — `package-lock.json` (transitive: next 16.2.4 → postcss)
- **Files to edit:**
  - `CLAUDE.md` — append a "Tracked CVEs" subsection with one line documenting CVE-2023-44270.
- **Commit:** `docs: track postcss CVE (S6)`
- **Effort:** ~5min

## Unresolved questions

1. **R5 upsert semantics (Step 9):** on `(ownerUserId, stripeAccountId)` conflict, should we bump `stripeKeyEncrypted` to the newly-submitted value (= silent key rotation) or leave the existing key untouched and just return the row id? Plan defaults to bumping (matches review report); fix agent should confirm before merging.
2. **R4 error surfacing (Step 11):** partial-failure errors are log-only in this plan. Should they also write to `audit_runs.error_message` (currently used only for full-failure cases) so the dashboard can show "CSV unavailable; D2 ran"? Plan stashes them on a new optional `RunScanResult.partialErrors` field for V1.5 — but if dashboard rendering is in scope before launch, surface now.
3. **S1 trusted proxies (Step 3):** Vercel-only for V1. Worth shipping `TRUSTED_PROXY_IPS` env-var path now, or defer to when a non-Vercel deploy target lands? Plan defers.

## Total estimated effort

≈ **9.5 to 11 hours** of focused engineering.

Pre-launch (Steps 1–11): ~9 hours.
Post-launch polish (Steps 12–14): ~25 minutes.

## Suggested commit cadence

- **Push after each CRITICAL** (Steps 1, 2): own deploy cycle so any regression surfaces clean.
- **Push after each HIGH** (Steps 3, 4): same reasoning, lower urgency.
- **Batch the MEDIUMs** into 2 push groups: {5, 6, 7, 8} (config/headers/asserts) and {9, 10, 11} (data-integrity sequence — must land in order).
- **Polish** (Steps 12–14): single push, post-launch.

Per CLAUDE.md "no commits without explicit ask" — fix agent commits each step but only pushes when the user signals.
