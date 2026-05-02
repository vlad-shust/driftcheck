# Iteration 13 — PDF polish + Email handoff

## Goal

Close the "we'll email you a PDF" promise on the status page. Ship the deferred
PDF sections (top-5 + CTA + per-finding deep-link page) and the Resend-backed
email pipeline so a free audit run actually lands in the user's inbox.

This is the lead-magnet step. The PDF + email together are the founder's first
emotional contact with the product — they convert (or don't) into the $29/mo
monitor.

## Scope

In:
- PDF top-5 highlights section (after cover, before findings table)
- PDF per-finding deep-link page (one per top-5 finding)
- PDF CTA block (continuous monitor upgrade, full page not footer)
- Email pipeline: Resend, HTML + plain-text, idempotent send
- Schema: persist `emailed_to_user_at` (column already exists)
- Status page: drop "we'll email" copy once email lands
- Background `pdf_resend` job for delivery retries
- Expired-link page (user clicks 7d email URL after 7d)
- User-facing finding-name rename (drop `Dx —` prefix)

Out:
- Marketing email sequences / drips
- Inbound reply handling beyond "support@" forwarding
- DKIM/SPF/DMARC setup (assumed pre-configured)
- Localization (USD / English only)
- Email open/click tracking pixels
- DESIGN.md extraction (defer; tokens captured implicitly in audit-report.tsx)
- Resend bounce webhook + `workspaces.email_bounced_at` (V1.5 with dashboard)

## What already exists (reuse, don't reinvent)

- Brand color `#1E3A8A`, Inter font stack, severity badge palette, hero tile
  pattern, 4-cell metadata grid pattern, methodology footer pattern — all in
  `src/lib/pdf/audit-report.tsx`
- A4 / 18mm margin / 10.5pt body / `@page` print rules
- `formatDollars`, `truncate`, `sortForTable`, `groupByCategory`,
  `countBySeverity` helpers — already exported from audit-report.tsx; reuse
- Status-page polling state machine (pending/running/completed/failed)
- `setAuditRunPdf`, `markCompleted` adapters; new pipeline plugs in after
  `setAuditRunPdf`

PDF additions MUST reuse existing CSS classes (`.hero`, `.cell`, `.badge`,
`.findings-table`, `.methodology`). New surfaces only get new CSS where
content type genuinely differs (per-finding diff panel, CTA block).

## Information architecture

### Email body (top-to-bottom, reading order)
1. Wordmark `{{BRAND}}` (small, brand color, top-left)
2. Headline "Your audit is ready." (26px, dark)
3. Hero tile: estimated leakage $ (42pt) + "directional, severity-weighted"
4. Body: "We found N things worth looking at. Top 5 on page 2; full list on
   page 6."
5. CTA button "Download your audit (PDF)" + 7-day expiry note
6. Methodology line ("How we got the numbers")
7. Footer: account last-4, reply-to support, "one-time send" promise

### PDF cover (existing — no changes)

### PDF top-5 highlights page (new, page 2)
1. Section title "What we'd fix first." (18pt)
2. 5-row table: severity badge | one-line explanation | $ impact |
   `<a href="#finding-N">page N →</a>` (same-PDF anchor link)
3. Sort: severity rank then dollar desc (same as findings table)
4. Empty state: if findings.length === 0, suppress entire page (skip to
   findings page which already handles 0-findings empty state)
5. Each per-finding page gets `id="finding-1"`...`id="finding-5"` on the
   `<section>`. Playwright PDF respects HTML anchors in Preview/Chrome/Acrobat.

### PDF per-finding page (new, pages 3-7)
1. Page header: wordmark + "finding N of 5"
2. Severity badge + finding-type name (founder-facing, no `Dx —`)
3. One-sentence explanation in plain English
4. $ impact tile (right-aligned, mirrors hero pattern)
5. Identifiers row: 2-cell grid (Stripe / Your app)
6. "Side by side" diff panel: 2-cell with field-level kv rows; mismatched
   values highlighted (`#fef3c7` background)
7. "How we found it" panel: 2-3 sentences specific to *this* row, not
   detector mechanics
8. Page footer: finding-type name + severity + page number

### PDF CTA page (new, last page)
1. Headline "Catch the next one before it costs you." (or similar)
2. Three value props (one-line each): nightly scans, Slack alerts,
   acknowledged/dismissed state across runs
3. Price: "$29/month, cancel anytime, no long-term contract"
4. Primary button: "Start the monitor" → `{{BRAND_URL}}/monitor`
5. Footer: "or just re-run the audit anytime — it stays free"

### PDF findings table (existing — moves to page 6, no design change)

## State coverage

| Surface              | Loading        | Empty (0 findings)        | Partial-errors                  | Error path                                         | Already-handled            |
| -------------------- | -------------- | ------------------------- | ------------------------------- | -------------------------------------------------- | -------------------------- |
| Email                | n/a (async)    | "Nothing to flag" variant | "Your audit ran light" variant  | bounce → log; cron retries 3x then stops + alerts  | "Already sent" (idempotent) |
| Status page (running)| spinner        | n/a                       | n/a (running)                   | "Failed" card with errorMessage                    | n/a                        |
| Status page (done)   | n/a            | "All checks ran clean"    | amber `details` block (existing) | n/a                                                | "Also sent to your inbox" tag |
| PDF cover            | n/a            | $0 hero, supportive copy  | warn block (existing)           | PDF generation fails → status flips to `failed`, email NOT sent | n/a |
| PDF top-5            | n/a            | suppress page             | suppress if 0 findings          | n/a (renders from same Finding[])                  | n/a                        |
| PDF per-finding      | n/a            | suppress (0 findings)     | n/a                             | missing CSV row → "no app match" placeholder       | n/a                        |
| Expired-link page    | n/a            | n/a                       | n/a                             | "this email link expired (7d). Re-run audit from {{BRAND_URL}}." Static page; no auto-resend. | n/a |

### PDF generation failure (currently silent)

Plan calls out this gap: today, `runScan`'s PDF step catches and swallows
errors so the audit stays `completed` even with no PDF. With email in the
mix, that means we'd send "your audit is ready (no link)" — terrible.

Fix: PDF generation failure must either (a) flip the audit to `failed` with
an explicit `pdf_generation_failed` reason, OR (b) succeed the audit but
skip the email entirely and surface the issue on the status page.
Recommendation: (b). The user can still see findings on-page; they just
don't get an email until `pdf_resend` cron retries the whole step.

## User journey & emotional arc

| Step                        | User does               | User feels                        | Plan supports it via                                         |
| --------------------------- | ----------------------- | --------------------------------- | ------------------------------------------------------------ |
| Submits intake form         | Pastes rk_ + uploads CSV | anxiety (was this a good idea?) | (existing) instant ack, `/audits/[id]` redirect              |
| Watches status page         | Spinner                 | curiosity                         | (existing) "typical scan finishes <10 min"                   |
| Email arrives 8m later      | Sees inbox notif        | anticipation                      | Subject: "Your audit is ready" — not "report" or "results"   |
| Opens email                 | Reads headline + $       | shock OR relief                   | Hero $ tile is the emotional center; large, navy, centered   |
| Clicks Download PDF         | Tab opens PDF           | engagement                        | 7-day signed URL, no auth wall                               |
| Sees PDF cover              | Same $ + methodology    | grounding (this is real)          | Cover already shipped                                        |
| Hits top-5 page             | Reads "what we'd fix first" | urgency                       | Top-5 sorted by severity then $; "page N" deep-link          |
| Reads a per-finding page    | Sees Stripe vs app diff | clarity ("oh, THAT's what's wrong") | Plain-English `pf-explanation` + concrete row, not detector mechanics |
| Hits CTA page               | "Catch the next one"    | consideration                     | Full CTA page, not just footer line                          |
| 1 month later (no monitor)  | Forgets, drift accumulates | n/a                          | Zero-findings email variant cues "save baseline, run again"  |

5-second visceral: subject + sender. Test is "would I open this if I'd
forgotten I submitted?" Yes — "Your audit is ready" matches mental model.

5-minute behavioral: hero $ → top-5 → 1 detail page → close. PDF must
deliver this without making them read the full table.

5-year reflective: "I caught $X before it bled" — PDF is downloadable +
worth saving. Plan honors this with no auth wall, 7-day fresh link, 90-day
storage.

## AI slop blacklist check

Working from the shipped PDF tokens (deep navy, Inter, hero tile, severity
badges) the design clears most slop traps. Residual:

- Colored left-border tag on diff sides (`#1E3A8A` on Stripe side,
  `#94a3b8` on app side) — on the slop blacklist, but justified here as
  source-attribution, not decoration. Alternative: small inline label tag
  with `.stripe-tag` only. Decision: keep for visual scan speed; revisit if
  a reviewer flags it again.
- Avoid: any "Welcome to {{BRAND}}", "Unlock your...", emoji bullets, blob
  decorations, 3-column feature grids on the CTA page.

## Inngest function structure (refactor)

The current `auditRunRequested` handler wraps the whole scan + PDF in one
`step.run("recon-runScan", ...)`. That means a Resend hiccup (or PDF retry)
re-runs the 5-way Stripe pull. We restructure to 3 explicit steps:

```
auditRunRequested = createFunction({...}, async ({event, step}) => {
  // Step 1: recon — pure detector run, no side effects to PDF/email
  const result = await step.run("runScan", () => runScan(...));
  if (!result.ok) return result;

  // Step 2: PDF — retries independently of recon
  const pdfPath = await step.run("generate-pdf", () =>
    generateAndStorePdf(args)
  );
  if (!pdfPath) return; // PDF failed; email step skipped per plan

  // Step 3: email — retries independently of PDF
  await step.run("send-email", () => sendAuditEmail(args));
});
```

Required code changes:
- **Remove** `generateAndStorePdf` from `RunScanDeps` (`src/lib/recon/run-scan.ts`).
  `runScan` returns purely the recon result. PDF logic moves to the handler.
- **Update** existing tests at `run-scan.test.ts:1075-1107` (REGRESSION).
- **New**: `src/lib/jobs/generate-pdf-step.ts` exports `generateAndStorePdf`
  (extracted from current runScan internals).
- **New**: `src/lib/email/send.ts` exports `sendAuditEmail`.

### Email pipeline (Step 3)

Inside `step.run("send-email", ...)`:
1. Load audit run + workspace + user
2. Skip if `emailed_to_user_at IS NOT NULL` (visibility check, not
   correctness — Inngest persists step results so retries never reach
   here twice)
3. Mint a 7-day signed URL for the PDF
4. Render via react-email (single component → HTML + plain-text)
5. Call `resend.emails.send({ from, to, subject, html, text })`
6. On 4xx: log + return (do not throw — Inngest would retry a
   permanent failure)
7. On 5xx: throw (Inngest retries with exponential backoff, 4 attempts)
8. On success: set `emailed_to_user_at = now()`

### Idempotency
Inngest's `step.run` provides function-level idempotency natively. The
DB `emailed_to_user_at` flag is for app-code visibility (status page
"Also sent" tag). Both layers cooperate; neither is redundant.

### Template — react-email
Use `react-email` (via `@react-email/components` + `@react-email/render`).
A single `<AuditReadyEmail>` React component renders to BOTH HTML and
plain-text via `render(<Component/>, { plainText: true })`. Resend has
first-class react-email support. Eliminates HTML/text drift.

- Subject: "Your audit is ready" (no brand name — keeps below Gmail
  truncation, survives the brand rename)
- HTML: 600px max-width centered table; mobile (<480px) stacks; CTA
  button 100% width on mobile, inline-block on desktop
- Plain-text: same component, generated automatically
- From: `audits@{{BRAND_DOMAIN}}` (display name `{{BRAND}}`)
- Reply-to: `support@{{BRAND_DOMAIN}}`

### Subject-line variants per state
- Happy: "Your audit is ready"
- Partial-errors: "Your audit ran (with caveats)"
- Zero-findings: "Audit complete: nothing to flag"

### Failure path — Inngest native retries
- Resend 4xx: log + return (permanent — don't throw inside step.run)
- Resend 5xx or network: throw → Inngest retries with exponential
  backoff (4 attempts default). After exhaustion, the run continues
  without email; admin can re-trigger via a one-off script that calls
  `inngest.send({ name: 'audit.email.resend', data: { auditRunId } })`
  if/when we add a `auditEmailResend` handler.
- The `pdf_resend` enum value in `monitor_jobs` stays in schema for V1.5
  but no runner is built this iteration.

### Bounce handling
Deferred to V1.5 with the dashboard. No cron poller in iteration 13.

## Status page changes

Once email lands:
- In-progress states: drop "We'll email you a PDF link" copy (user is
  already here; they'll see the button)
- Completed state: when `emailed_to_user_at` is set, add small
  inline confirmation "Also sent to your inbox" next to the Download button

## Expired-link page

New route: `/audits/expired` (or `/r/expired`). Static. Copy:
"This download link expired after 7 days. Re-run your audit anytime at
{{BRAND_URL}}. The PDF was deleted from our storage 90 days after the run
per privacy policy."

Linked from email when sig-URL parser detects expired token.

## Schema

No new columns. `emailed_to_user_at` already in schema. The `pdf_resend`
enum value stays untouched (V1.5 will use it). No `monitor_jobs` writes
this iteration — Inngest native step retries replace the cron.

## Constants files

- **`src/lib/brand.ts`** — single source of truth. Exports:
  - `BRAND_NAME: string` (display name shown in wordmark + email From)
  - `BRAND_DOMAIN: string` (used for from-address, support@, URL)
  - `BRAND_URL: string` (canonical https URL, used in email links + CTA)
  - `SUPPORT_EMAIL: string` = `support@${BRAND_DOMAIN}`
  - `AUDITS_FROM_EMAIL: string` = `audits@${BRAND_DOMAIN}`
- **`src/lib/recon/finding-names.ts`** — exports `findingTypeName(category: DriftCategory): string`. Maps each enum value to founder-facing name:
  ```
  D1 → 'Silent webhook failure'
  D2 → 'Webhook delivery failure'
  D3 → 'Subscription state mismatch'
  D4 → 'Plan price drift'
  D5 → 'Ghost-active customer'
  D6 → 'Dunning drift'
  D7 → 'Trial / period drift'
  ```
  Exhaustive switch over `DriftCategory` enum so adding D8 (V1.5) is a compile error if name is missing.

## PDF runtime clarification

The plan calls for Playwright PDF generation. Per `src/lib/pdf/generate.ts:3-4`,
this currently runs **inline in the Inngest worker (Vercel functions)**, not
on a separate Railway worker. The CLAUDE.md "Playwright on Railway" entry
is forward-looking. Iteration 13 keeps the inline architecture; the Railway
migration is V1.5+ when Vercel cold-start cost or Chromium bundle weight
becomes a problem.

## Deferred decisions (logged in memory, don't re-litigate)

- **Brand rename in flight.** Mockups use `{{BRAND}}` / `{{BRAND_DOMAIN}}`.
  Route brand strings through `src/lib/brand.ts` constants file. Final
  domain blocks email send going live; PDF can ship with placeholder.
- **Drop D-codes from user-facing copy.** Internal taxonomy stays in DB.
  User-facing names per type: "Ghost-active customer" (D5), "Dunning drift"
  (D6), "Plan price drift" (D4), "Trial / period drift" (D7), "Webhook
  delivery failure" (D2), "Subscription state mismatch" (D3), "Silent
  webhook failure" (D1). Update `CATEGORY_LABEL` in audit-report.tsx.

## Tests (~28 additions / regressions)

### New code paths

- **`src/lib/email/send.ts`**:
  - `[★★★]` already-sent skip (idempotent)
  - `[★★★]` happy path (Resend 200, DB `emailed_to_user_at` written)
  - `[★★★]` Resend 4xx: returns without throwing
  - `[★★★]` Resend 5xx: throws (Inngest retries)
  - `[★★]`  PDF blob missing: skip + log
- **`src/lib/email/audit-ready.tsx`** (react-email component):
  - `[★★]`  happy variant (findings > 0, no partial errors)
  - `[★★]`  partial-errors variant
  - `[★★]`  zero-findings variant
  - `[★★]`  plain-text mirror via `render(..., { plainText: true })`
- **`src/lib/jobs/inngest.ts`** (3-step refactor):
  - `[★★★]` 3-step happy path: runScan → pdf → email all called in order
  - `[★★★]` runScan fails: pdf + email steps skipped
  - `[★★★]` pdf step fails: email step skipped
  - `[★★]`  email step retries on 5xx (mock Inngest test helper)
- **`src/lib/recon/finding-names.ts`**:
  - `[★★]`  exhaustive enum coverage (TS exhaustiveness check at compile time + runtime test for each enum value)
- **`src/app/audits/expired/page.tsx`**:
  - `[★]`   renders, links to `BRAND_URL`
- **`src/lib/brand.ts`**:
  - import-only, no test needed

### PDF additions to `audit-report.tsx`

- `[★★★]` top-5 page: 0 / 1 / 5 / 10+ findings (cap to 5; page suppressed at 0)
- `[★★★]` per-finding page (with CSV row): renders identifiers + diff + how-found
- `[★★★]` per-finding page (without CSV / D1 partial-confidence): different shape,
  no "Your app" column — covers the case the existing mockup doesn't show
- `[★★]`  CTA page renders
- `[★★]`  anchor IDs (`id="finding-1"`...`id="finding-5"`) on per-finding sections; top-5 row hrefs match

### Regressions (CRITICAL — non-negotiable)

These ARE existing tests that break with this iteration's changes:

- `[CRITICAL]` `run-scan.test.ts:1075-1107` — `generateAndStorePdf` removal from
  `RunScanDeps`. Tests must be deleted or moved to new `generate-pdf-step.test.ts`.
- `[CRITICAL]` `audit-report.tsx` `CATEGORY_LABEL` — change tests to use
  founder-facing names. (Also depends on whether existing tests assert
  on the old `D5 — ...` text.)
- `[CRITICAL]` `audit-status.tsx` snapshots — drop "we'll email a PDF" copy
  on running state, add "Also sent to your inbox" tag on completed state.

### User flows

- `[→E2E] [GAP]` Submit audit → status → email arrives → click PDF →
  hero $ → top-5 → click finding → per-finding page → close. Manual
  Playwright test at launch QA; not in this iteration's vitest scope.
- `[→E2E] [GAP]` Click expired email link (day-8) → lands on
  `/audits/expired` → CTA back to `BRAND_URL`. Manual at launch QA.
- `[→MANUAL] [GAP]` Mobile email render in iOS Mail / Gmail mobile /
  Outlook web. Defer to launch QA — no automated coverage.

## Risks

- Resend free-tier rate limit unknown; default Inngest function
  concurrency caps fan-out
- 7-day email link vs 90-day storage TTL: deliberate (PDF is the
  deliverable; expired-link page handles day-8+ clicks)
- Brand rename hard-blocks live email send (DNS, SPF, DMARC, from-address);
  PDF can ship before rename
- PDF generation in Inngest step is synchronous and runs INLINE in the
  Vercel function (not Railway). Cold-start ~3-5s + Chromium 150MB bundle.
  Vercel default 10s timeout fits 8-page PDFs but watch this — Railway
  migration is V1.5+
- Inngest step.run replay semantics depend on step results being
  serializable; PDF buffer (Uint8Array) is too large to return — `pdf`
  step returns `pdfPath` (string) and writes the buffer to Storage as a
  side effect

## Design debt (tracked, deferred)

These came up during /plan-design-review and don't gate iteration 13. Re-evaluate when a trigger fires.

- **DESIGN.md extraction.** Tokens currently live implicitly in
  `audit-report.tsx` CSS. Trigger: V1.5 dashboard adds 2nd surface family
  with same tokens.
- **Mobile-email cross-client QA.** This review specified responsive
  behavior (600px, mobile stack, full-width CTA) but didn't test Gmail /
  Apple Mail / Outlook Web rendering. Trigger: real bounce or render
  complaint from a paying user.
- **Per-finding page, partial-confidence variant.** D1's without-CSV path
  emits findings that have *only* a Stripe object and no app-row to
  diff. Current per-finding mockup assumes both sides exist. Trigger:
  D1-without-CSV finding lands in top-5 in real-customer data.
- **Top-5 / CTA / expired-link visual mockups.** IA spec is enough to
  implement; iterate visually if first build feels off. Trigger: PR review
  flags a layout problem.
- **Audit re-run discoverability.** Zero-findings email cues "save
  baseline, re-run later" but there's no fast re-run path — founder has to
  refill the form. Trigger: V1.5 dashboard.

## Approved Mockups

| Surface              | Mockup path                                                                                              | Direction                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Audit-ready email    | `~/.gstack/projects/vlad-shust-stripe-truth/designs/audit-email-20260502/email-mockup.html`              | 600px-wide; brand placeholder; 3 variants (happy/partial/zero) |
| Per-finding PDF page | `~/.gstack/projects/vlad-shust-stripe-truth/designs/per-finding-page-20260502/per-finding-mockup.html`   | A4; 2 variants (critical-no-Stripe, high-with-both); founder-facing names |

Top-5 page, CTA page, expired-link page: HTML mockups deferred — IA spec
above is enough to implement; iterate visually if first build feels off.

## Estimate

- Inngest 3-step refactor + remove generateAndStorePdf from runScan +
  fix existing tests (CRITICAL regressions): 0.5 day
- PDF additions (top-5 + per-finding + CTA + finding-name rename +
  brand.ts + finding-names.ts): 1.0 day
- Email pipeline (react-email component + Resend client + send.ts +
  Inngest step.run wiring): 0.75 day
- Expired-link page + status-page tweak + remaining tests: 0.5 day

~2.75 days end-to-end. Cron-drop saves ~1 day vs original plan;
3-step refactor + react-email add ~0.25 day. Net: roughly the same
elapsed time, materially better architecture and DRY profile.

Brand-rename blocks email going live but does not block this code
merging — `src/lib/brand.ts` placeholder values can ship and flip to
real values in a one-line PR after rename.

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | — | not run |
| Codex Review | `/codex review` | Independent 2nd opinion | 0 | — | not run |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | CLEAR (PLAN) | 6 issues, 3 architectural decisions locked, 0 critical gaps |
| Design Review | `/plan-design-review` | UI/UX gaps | 1 | CLEAR (PLAN) | score: 4/10 → 9/10, 11 decisions made |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | — | not run |

**UNRESOLVED:** 0 (3 architectural choices locked: Inngest 3-step refactor, cron-drop, react-email; 4 obvious fixes applied directly).
**VERDICT:** ENG + DESIGN CLEARED — ready to implement. Brand-rename blocks email going live but does not block code merging.
