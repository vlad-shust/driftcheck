# Audit issues — consolidated 2026-04-29

Consolidated from `cso-2026-04-29.md` + `review-2026-04-29.md`.
14 issues total. Pre-launch (2026-06-25) gate: 9 issues.

Disjoint verified: both reports reference `src/app/api/audit/route.ts` but at different line ranges and root causes (cso: lines 18-21 IP parsing, 41-42 CSV size; review: lines 99-108 workspace insert, 151-155 PII logging). No findings merged.

## Issues

### S1 — `clientIp()` blindly trusts `x-forwarded-for` first hop
- **Severity:** HIGH · **Confidence:** 9/10 · **Source:** cso
- **Where:** `src/app/api/audit/route.ts:18-21`
- **Category:** rate-limit-bypass
- **Effort:** ~1h
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** Per-IP rate limit (5/hr) is fully bypassable by spoofing `X-Forwarded-For`. Combined with email rotation, attacker can flood intake — pollutes users/workspaces tables and burns Stripe API quota on probe calls.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 1

### S2 — CSV size cap (`MAX_CSV_BYTES = 10 MB`) never enforced at the trust boundary
- **Severity:** MEDIUM · **Confidence:** 9/10 · **Source:** cso
- **Where:** `src/app/api/audit/route.ts:41-42`
- **Category:** dos-input-validation
- **Effort:** 1-line
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** `MAX_CSV_BYTES` is exported from `parser.ts` but never referenced; route reads `csvFile.arrayBuffer()` in full before validation. Memory-exhaustion DoS surface, partially mitigated by Vercel platform body cap.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 2

### S3 — Production hosting can silently fall back to local-disk CSV storage
- **Severity:** MEDIUM · **Confidence:** 8/10 · **Source:** cso
- **Where:** `src/lib/storage/csv.ts:30-44`
- **Category:** infra-config
- **Effort:** <30min
- **Pre-launch required:** yes
- **Depends on / paired with:** R6 (both touch the upload-failure path)
- **Summary:** If Supabase env vars are missing, adapter silently writes encrypted CSV to `.local-storage/` and returns 202 OK. On serverless prod, blob is lost on cold start; downstream detectors silently skip CSV-dependent checks. Fix: assert at startup in production.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 3

### S4 — Inngest webhook signature verification is not enforced at startup
- **Severity:** MEDIUM · **Confidence:** 7/10 · **Source:** cso
- **Where:** `src/app/api/inngest/route.ts`
- **Category:** infra-config
- **Effort:** <30min
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** TENTATIVE. App does not assert `INNGEST_SIGNING_KEY` is present at startup. If missing in prod (rotation accident), unsigned POSTs may trigger `audit.run.requested` for arbitrary workspace/audit pairs against victim Stripe accounts. Verify inngest@4.2.5 prod behavior + add startup assertion.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 4

### S5 — No HTTP security headers (CSP, HSTS, X-Content-Type-Options, etc.)
- **Severity:** MEDIUM · **Confidence:** 8/10 · **Source:** cso
- **Where:** `next.config.ts:1-7`
- **Category:** sec-headers
- **Effort:** <30min
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** No `headers()` block defines CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy. Defense-in-depth gap: any future XSS would have unrestricted exfil paths to read Stripe restricted keys from the intake form DOM.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 5

### S6 — `postcss` moderate CVE in transitive dep tree
- **Severity:** LOW · **Confidence:** 9/10 · **Source:** cso
- **Where:** `package-lock.json` (transitive: next 16.2.4 → postcss)
- **Category:** dep-cve
- **Effort:** 1-line
- **Pre-launch required:** no
- **Depends on / paired with:** —
- **Summary:** UNVERIFIED. `npm audit --omit=dev` reports 3 moderates chaining to postcss ≤8.4.30 (CVE-2023-44270). No exploit path: we don't process user-supplied CSS. Track but don't block; upgrade or pin via overrides.
- **Reference:** see `docs/audits/cso-2026-04-29.md` Finding 6

### R1 — `webhook_endpoints_observed` insert is not idempotent on Inngest retry
- **Severity:** CRITICAL · **Confidence:** 9/10 · **Source:** review
- **Where:** `src/lib/recon/db-adapters.ts:141-154`
- **Category:** idempotency
- **Effort:** 1-line
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** Schema declares `uniqueIndex("webhook_endpoints_ws_endpoint_run_idx")` but the insert lacks `onConflictDoNothing`. On any Inngest retry, the second attempt throws unique-violation, transaction rolls back, `audit_runs.status` stays `running`, Inngest retries forever. Fix: add `onConflictDoNothing` targeting the existing index columns.
- **Reference:** see `docs/audits/review-2026-04-29.md` R1

### R2 — `loggerSafe()` does NOT redact CSV-parser warning messages that echo PII
- **Severity:** CRITICAL · **Confidence:** 9/10 · **Source:** review
- **Where:** `src/app/api/audit/route.ts:151-155` + `src/lib/log/safe.ts:35-49`
- **Category:** logging-pii
- **Effort:** <30min
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** `parseCsv` emits `ParseWarning.message` containing raw email values; `loggerSafe()` only matches sensitive field names and Stripe-key value shapes, not free-text message contents. Every malformed-CSV upload leaks bystander emails to app logs (GDPR/CCPA exposure). Fix at producer (no raw values in messages) and at consumer (structured projection, not the whole `outcome`).
- **Reference:** see `docs/audits/review-2026-04-29.md` R2

### R3 — `fetchWithBackoff` only retries on HTTP 429, not 5xx or network errors
- **Severity:** HIGH · **Confidence:** 9/10 · **Source:** review
- **Where:** `src/lib/recon/stripe-client.ts:140-160`
- **Category:** error-handling
- **Effort:** ~1h
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** Three failure modes go un-retried: HTTP 5xx (Stripe regional incidents), network errors (ECONNRESET/ETIMEDOUT/ENOTFOUND), and 429 ignores `Retry-After` header. A 30-second blip = audit fails. Fix: catch network errors with backoff, treat 5xx as retryable, honor `Retry-After`.
- **Reference:** see `docs/audits/review-2026-04-29.md` R3

### R4 — `runScan` `Promise.all` is all-or-nothing; D2 fails when CSV fails
- **Severity:** MEDIUM · **Confidence:** 8/10 · **Source:** review
- **Where:** `src/lib/recon/run-scan.ts:102-113`
- **Category:** error-handling
- **Effort:** ~1h
- **Pre-launch required:** yes
- **Depends on / paired with:** —
- **Summary:** `Promise.all` rejects on first rejection. CSV decrypt failure tanks the entire audit even though D2 (Stripe-only) is independent. Fix: `Promise.allSettled` with graceful degradation, or split into Stripe-only + CSV+subs blocks so CSV failures only skip D3/D5.
- **Reference:** see `docs/audits/review-2026-04-29.md` R4

### R5 — `workspaces` insert has no app-level dedup; double-submit creates orphan workspaces
- **Severity:** MEDIUM · **Confidence:** 8/10 · **Source:** review
- **Where:** `src/app/api/audit/route.ts:99-108` + `src/lib/db/schema.ts:97-114`
- **Category:** data-integrity
- **Effort:** ~1h
- **Pre-launch required:** yes
- **Depends on / paired with:** R6 (workspace upsert enables persist-after-upload)
- **Summary:** No unique constraint on `(ownerUserId, stripeAccountId)`; intake unconditionally `INSERT`s a workspace per submit. Refresh/double-click/retry → N workspaces, N audits, dashboard shows duplicates. Fix: add uniqueIndex + switch to `onConflictDoUpdate`.
- **Reference:** see `docs/audits/review-2026-04-29.md` R5

### R6 — Failed CSV upload leaks half-completed audit/run rows
- **Severity:** MEDIUM · **Confidence:** 7/10 · **Source:** review
- **Where:** `src/app/api/audit/intake.ts:165-181`
- **Category:** data-integrity
- **Effort:** ~1h
- **Pre-launch required:** yes
- **Depends on / paired with:** R5 (workspace upsert), S3 (storage failure path)
- **Summary:** If `encryptCsv`/`uploadEncryptedCsv` throws after `persist()` succeeds, audit_run row stays `pending` forever; `fireAuditRequested` is never called. Each retry creates a new orphan. Fix: persist after upload, or rollback on failure (cleaner: hold off persist until encrypted CSV is in storage).
- **Reference:** see `docs/audits/review-2026-04-29.md` R6

### R7 — `paginate<T>` has no max-iterations guard
- **Severity:** LOW · **Confidence:** 6/10 · **Source:** review
- **Where:** `src/lib/recon/stripe-client.ts:45-66`
- **Category:** defensive-coding
- **Effort:** 1-line
- **Pre-launch required:** no
- **Depends on / paired with:** —
- **Summary:** `while (true)` with cursor pagination has no ceiling. If Stripe ever returns a stuck cursor, loops forever consuming quota. Fix: cap at ~1000 pages and throw a labeled error past it.
- **Reference:** see `docs/audits/review-2026-04-29.md` R7

### R8 — `fetchSubStatusForCustomers` collects all subs per ghost before classifying
- **Severity:** LOW · **Confidence:** 7/10 · **Source:** review
- **Where:** `src/lib/recon/run-scan.ts:171-190`
- **Category:** perf
- **Effort:** 1-line
- **Pre-launch required:** no
- **Depends on / paired with:** —
- **Summary:** Loop pre-collects all sub statuses then classifies; misleading comment claims short-circuit behavior the code lacks. Microscopic perf impact (limit=10 per call). Fix: drop the misleading comment or short-circuit on first active status.
- **Reference:** see `docs/audits/review-2026-04-29.md` R8

## Pre-launch gate (2026-06-25)

These MUST ship before production traffic:
- R1 (CRITICAL — idempotency deadlock)
- R2 (CRITICAL — PII in logs)
- S1 (HIGH — rate-limit bypass)
- R3 (HIGH — Stripe retry resilience)
- S2 (MEDIUM — DoS via CSV size)
- S3 (MEDIUM — silent storage fallback in prod)
- S4 (MEDIUM — Inngest signing key startup assertion)
- S5 (MEDIUM — security headers)
- R4 (MEDIUM — partial-failure degradation)
- R5 (MEDIUM — workspace dedup)
- R6 (MEDIUM — orphan audit rows on upload failure)

## Post-launch / polish

- S6 (LOW — postcss CVE, no exploit path)
- R7 (LOW — paginate max-iterations guard)
- R8 (LOW — sub-status short-circuit)

## Dependency graph

```
R5 ──┬──► R6   (workspace upsert enables persist-after-upload)
S3 ──┘        (S3 hardens the storage failure path R6 must handle)
```

All other issues are independent and can land in parallel.
