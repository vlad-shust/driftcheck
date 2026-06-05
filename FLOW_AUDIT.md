# Driftcheck — Exhaustive User-Flow Audit

> Generated 2026-06-05 by a 47-agent fan-out. Every interactive element, auth/subscription state, dead-end, and gap — with a connected target flow.

## 0. The three reported bugs (root-caused)

- **B1 — auth state not reflected on landing.** `src/app/page.tsx:213` hardcodes the "Sign In" link; the server-component landing never reads the session. A logged-in user returning to `/` always sees "Sign In".
- **B2 — no way to run an audit from /account.** `src/app/account/account-view.tsx` offers only a text link to the homepage; there is no audit CTA.
- **B3 — monitor UI shown with no monitor.** `/account` always renders the Continuous-monitor + Re-upload-CSV dashboard even when `sub == null` ("Setting up your subscription…").

## 1. Executive summary

The marketing surface, the auth surface, and the subscription surface each render in isolation and never read the other two — so the product lies about state at every handoff. The landing nav (server component) ignores the session and always shows "Sign In"; /account ignores whether a subscription exists and always renders the full "Continuous monitor" chrome (headline "Setting up your subscription…", an "armed" next-scan dot, a CSV re-upload form); and neither the landing nor /account exposes a real "run an audit" button, so the only forward path is prose links to "/". The result is a loop: a logged-in user returning to "/" sees a logged-out nav, has no way to start an audit from their dashboard, and is shown monitor controls for a monitor they may not own.

**Root problem.** Each page derives its UI from its own local view-model instead of from the two pieces of global truth it should branch on — `getCurrentUser()` (is there a session?) and the subscription's live status (is there an active/trialing/past_due monitor?). The landing never calls getCurrentUser; /account computes everything from `hasAudit`/`isStub` and never gates monitor UI on `sub`. Auth state and subscription state are real, server-readable signals that simply aren't wired into the JSX, so the nav and the monitor block desync from reality the moment a user has a session or lacks a subscription.

## 2. Target flow (the fix)

| State | Ideal experience | Single primary CTA |
|---|---|---|
| Logged-out landing (/) | Editorial pitch + pricing cards. Nav reads the (absent) session and shows 'Sign In'. Pricing cards open the audit intake modal directly — no detour. | Run the audit (opens AuditModal from the pricing card) |
| Run audit (AuditModal on /) | User picks a tier, pastes a read-only Stripe key (+ CSV on the $20 tier), email is entered once. Cancel from Stripe Checkout returns with email/key/tier preserved. | Start the audit → Stripe Checkout |
| Pay (Stripe Checkout) | Hosted Checkout for the one-time audit fee; on success the run is created server-side and the user is routed to the live run. | Pay $12.99 / $20 |
| Results (/audits/[runId]) | Findings + at-risk total. The monitor CTA is auth-and-subscription aware: 'Start nightly monitoring — $29/mo' only when the owner has no live sub; 'Manage your subscription →' when they already do. | Start nightly monitoring — $29/mo (→ /upgrade?audit_run=<runId>&email=<owner>) |
| Sign in (/signin) | OTP/Google. Already-authed visitors go straight to next (=/account). The code step only claims a code was sent when one actually was, and offers Resend. | Email me a code |
| Account — no subscription (/account, sub==null) | No monitor chrome. A clear 'You're not subscribed to the monitor' state. If an audit exists: primary 'Start the monitor — $29/mo' (→ /upgrade with the latest run). If no audit: primary 'Run an audit'. The misleading 'Setting up your subscription…' copy appears ONLY in the genuine post-checkout window (?welcome=1). | Start the monitor — $29/mo  (or 'Run an audit' when no audit exists) |
| Account — live monitor (/account, sub active/trialing/past_due) | Monitor status + armed next-scan + CSV re-upload (the real monitor controls), Manage billing, audit history. A secondary 'Run a new audit' action is always present so a subscriber can rebaseline without bouncing through '/'. | Manage billing → (Stripe portal); secondary: Run a new audit |

**Nav fix (B1).** B1 — make the landing nav auth-aware in src/app/page.tsx. (1) Add the import near line 11: `import { getCurrentUser } from "@/lib/auth/identity";`. (2) Inside the async `Home` component, before the `return` (the component already has `export const dynamic = "force-dynamic"`, so reading cookies is safe), add: `const user = await getCurrentUser();`. (3) Replace the hardcoded link at src/app/page.tsx:213 — `<Link className="dc-nav__signin" href="/signin">Sign In</Link>` — with: `{user ? (<Link className="dc-nav__signin" href="/account">Account</Link>) : (<Link className="dc-nav__signin" href="/signin">Sign In</Link>)}`. This gives a returning logged-in user a one-click path to /account and makes a fresh sign-out visibly change the nav. (Note: this landing `Home` component is further up the same file; the nav block shown at 204-217 is inside a separate gated component — apply the same conditional to the `<Link href="/signin">` in whichever nav `Home` actually renders. Both nav blocks in page.tsx must branch on `user`.)

**Account fix (B2 + B3).** B2+B3 in src/app/account — gate the monitor on real subscription state and always expose an audit CTA.\n\nStep 1 (compute a single truth flag). In src/app/account/account-view.tsx, after `const sub = snapshot.subscription;` (line 79) add: `const hasLiveMonitor = sub != null && !sub.cancelAtPeriodEnd && (sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due' || sub.status === 'unpaid');` and `const pendingCheckout = welcome;` (the only honest signal of an in-flight checkout is the post-Stripe ?welcome=1; `welcome` is already a prop, account-view.tsx:62).\n\nStep 2 (B3 — hide monitor chrome when there is no monitor). Gate the entire statement block and §01 on `hasLiveMonitor`. Wrap account-view.tsx:198-261 and account-view.tsx:264-371 so they render only when `hasLiveMonitor`. When `!hasLiveMonitor`, render in their place a single 'No monitor yet' card: headline `Monitor inactive.` (NOT 'Setting up your subscription…') with detail `You're not subscribed to nightly monitoring.` — UNLESS `pendingCheckout`, in which case keep the existing `Setting up your subscription… / Stripe hasn't finished propagating your checkout.` copy (account-view.tsx:33,211). This stops the never-subscribed and canceled cases from being told their subscription is 'setting up' and removes the false 'armed' next-scan dot (account-view.tsx:234-259) and the meaningless CSV re-upload form for non-subscribers.\n\nStep 3 (B2 — always offer a real audit CTA). In the new 'No monitor yet' card, render a primary button: when `snapshot.hasAudit && snapshot.latestAuditRunId` → `<Link className=\"dc-btn\" href={`/upgrade?audit_run=${snapshot.latestAuditRunId}&email=${encodeURIComponent(user.email)}`}>Start the monitor — ${'$'}{MONITOR_PRICE_USD}/mo →</Link>` (the /upgrade page requires a valid audit_run UUID, upgrade/page.tsx:61,76); when no audit → `<Link className=\"dc-btn\" href=\"/#pricing\">Run an audit →</Link>`. Additionally, ADD a secondary `Run a new audit →` Link (to `/#pricing`) inside the §01 head (account-view.tsx:268-286) so it is present in the `hasLiveMonitor` branch too — replacing reliance on the bare prose 'homepage' text links at account-view.tsx:192 and 281. `MONITOR_PRICE_USD` is already imported (account-view.tsx:14).\n\nStep 4 (consistency — the no-workspace short-circuit). In src/app/account/page.tsx:100-125, the 'Your trial is starting…' block has the same false-checkout framing; gate it the same way — only show 'propagating your checkout' when `sp.welcome === '1'`, otherwise render 'Run your first audit' with a `<Link href=\"/#pricing\">` primary CTA — so a no-workspace OTP/Google user isn't trapped in a futile refresh loop with only a support mailto.

**Principles so this never recurs.**
- Pages branch on global truth, not local view-models. Any page whose chrome depends on who is logged in MUST call getCurrentUser(); any page whose chrome depends on the product the user owns MUST read the subscription. hasAudit/isStub describe data, not entitlement, and must never stand in for auth or subscription state.
- One canonical 'is the monitor live?' predicate. Define `hasLiveMonitor` (active|trialing|past_due|unpaid, not cancelAtPeriodEnd) in one place and gate ALL monitor UI — status headline, armed next-scan dot, CSV re-upload — on it. No monitor control renders for a workspace without a live subscription.
- Optimistic 'setting up…' copy is reserved for a proven in-flight checkout (a fresh ?welcome=1 / recent checkout marker), never used as the default for sub==null. Never-subscribed and canceled states get their own honest, distinct copy.
- Every state that tells the user to do something must contain the control to do it. 'Run your first audit', 'request a fresh code', 'Try again' — each instruction needs a co-located button/link, never prose pointing at '/'. No dead-end instructions.
- A primary 'run an audit' CTA is reachable from every authenticated surface (/account, /upgrade), with the user's email prefilled, so a signed-in user never has to bounce to the marketing page and re-enter known details.
- Auth-dependent and subscription-dependent pages stay force-dynamic and read cookies/DB at request time, so the rendered nav and monitor block can never be cached into a stale auth/subscription state.
- CTAs are entitlement-aware in both directions: hide 'Start the monitor / Start trial' from users who already have a live sub (offer 'Manage billing' instead), and hide 'Manage billing' from users with no sub — so the page never offers an action that duplicates or contradicts the user's actual subscription.

## 3. State matrix

Dimensions: **auth** (out (no dc_session cookie / getCurrentUser()=null), in (valid dc_session → User row)) · **subscription** (none (no subscriptions row → getSubscriptionForUser=null), trialing, active, past_due, canceled) · **audit** (none (no audits row for workspace → hasAudit=false), pending (audit_run queued, not completed → no completed run yet), running (scan in flight), completed (>=1 completed run → latestAuditRunId set), failed (run errored, no completed run)) · **workspace** (none (no workspaces row → NoWorkspaceError), stub (workspace exists, stripeKeyEncrypted falsy → isStub=true), real (workspace exists with stripeKeyEncrypted → isStub=false))

| Combination | Auth | Subscription | Audit | Landing nav shows (today) | /account shows | Problems |
|---|---|---|---|---|---|---|
| [ws:none] Cold visitor — never touched the product | out | none | none | Pricing · Sign In · ThemeToggle (correct here — user IS logged out) | Not reachable. /account page.tsx getCurrentUser()=null → redirect to /signin?next=/account | None. The one combo where the hardcoded 'Sign In' nav is actually correct. |
| [ws:none] Cold visitor returning from bad /upgrade link | out | none | none | Pricing · Sign In · ThemeToggle, plus invalid_audit banner only when ?from=upgrade&reason=invalid_audit. Note: /upgrade page-gate redirects with reason=no_audit, for which BANNER_COPY has NO entry → no banner shows. | Not reachable (redirect to /signin). | BANNER_COPY maps only 'invalid_audit'; the /upgrade page-gate bounce uses reason=no_audit → from=upgrade present but no banner copy → silent landing, user gets zero explanation for the bounce. |
| [ws:real] Logged-in, paid audit done, NO monitor — core B1+B2+B3 combo | in | none | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG: authenticated user with real workspace + completed audit still sees 'Sign In'; landing has no link to /account at all). | Subscription headline 'Setting up your subscription…' (sub=null, muted dot), detail 'Stripe hasn't finished propagating…', Manage-billing hidden. Next scan: armed dot + nextScanAt + 'Latest run: open report ↗'. CSV re-upload form renders (hasAudit && !isStub). Top findings + Audit history populated. | B1: nav says 'Sign In' — no path back to /account from '/'. B3: 'Continuous monitor / Setting up your subscription…' shown though NO subscription ever existed — implies a checkout is propagating when none is. B2: only re-engagement affordance is the CSV re-upload (re-scan existing CSV); no real 'run a NEW audit' button, and the idle homepage link is absent because hasAudit=true. |
| [ws:real] Logged-in monitor subscriber, trialing, audit on file | in | trialing | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG: trialing subscriber sees 'Sign In' on '/'). | Headline 'Trial active.' (accent dot), detail 'Trial ends <date>. After that, $29/mo…', Manage-billing visible. Next scan armed + latest-run link. CSV re-upload form renders. Findings + history as available. | B1 only. /account is the intended happy state, but the landing nav can't get the user there — returning trial users must already know the /account URL or dig through an email. |
| [ws:real] Logged-in active subscriber, audit on file | in | active | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG: paying customer sees 'Sign In'). | Headline 'Active subscription.' (good/green dot), detail 'Next bill: <date> — $29.', Manage-billing visible. Next scan armed + latest run link + last-scan subline (clean / N findings). CSV re-upload + findings + history. | B1: a paying customer landing on '/' has no 'Account' nav and is invited to 'Sign In' as if anonymous. |
| [ws:real] Logged-in subscriber past_due | in | past_due | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | Headline 'Payment past due.' (critical/red dot), Manage-billing visible (portal to fix card). Next scan still armed. CSV re-upload + findings + history render. | B1. Worse here: the user most needs to reach billing to fix a failed card, but the landing offers no 'Account' entry — they must Sign In then somehow know to go to /account. |
| [ws:real] Logged-in subscriber canceled | in | canceled | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | Headline 'Subscription canceled.' (muted dot). Manage-billing STILL shows (sub!==null) though canceled. renderSubLine: with currentPeriodEnd + cancelAtPeriodEnd=false → 'Next bill: <date> — $29' (misleading); else '$29/mo. Cancel any time…'. Next scan armed, CSV re-upload + history render. | B1. Content bug: a canceled sub with currentPeriodEnd but cancelAtPeriodEnd=false renders 'Next bill' as if still billing. B3-adjacent: monitor UI fully armed though the subscription is canceled. |
| [ws:stub] Logged-in, checkout done, audit not yet run — stub workspace | in | trialing | none | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | isStub=true (no stripeKeyEncrypted). Red alert: 'Your subscription is active, but the monitor has nothing to scan… email mismatch… run a fresh audit.' Headline 'Trial active.' Manage-billing visible. Next scan: 'Not armed' + 'Run your first audit to start the monitor.' CSV re-upload form HIDDEN (gated by !isStub). Findings/history absent. | B1. B2: only recovery is a text link to '/' inside the stub alert — no real audit button. The stub alert assumes an email mismatch, but this is also the normal 'paid before running an audit' path (per account-data.ts), so the copy may misdiagnose. |
| [ws:real] Logged-in, sub propagating (webhook race), sub still null | in | none | none | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | sub=null → headline 'Setting up your subscription…' (the ONE intended use — webhook still propagating right after checkout). Manage-billing hidden. Next scan 'Not armed' + 'Run your first audit…'. CSV re-upload hidden (hasAudit=false). No findings/history. | B1. This is the single legitimate 'Setting up your subscription…' case, yet it is INDISTINGUISHABLE from B3 (no-sub-ever) because both render sub=null identically — the UI can't tell 'propagating' from 'never subscribed'. |
| [ws:real] Logged-in, no sub, audit pending (paid entry audit queued) | in | none | pending | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | getLatestAuditId returns the audits row (exists before run completes) → hasAudit=TRUE, but getLatestCompletedRunId=null → 'Latest run: open report' HIDDEN; Next scan armed with nextScanAt + 'Nightly check · 06:00 UTC'. sub=null → 'Setting up your subscription…'. CSV re-upload renders (hasAudit && !isStub). topFindings query runs but returns []. | B1. B3: 'Setting up your subscription…' shown though no sub. Inconsistency: hasAudit=true (drives armed scan + CSV form) yet no completed run exists → armed monitor with nothing scannable, findings empty, and no in-progress link to /audits/[runId]. |
| [ws:real] Logged-in, no sub, audit running | in | none | running | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | Same as pending: audits row exists → hasAudit=true, no completed run → armed scan, no report link, sub=null → 'Setting up your subscription…', CSV form renders, findings empty. | B1, B3. /account cannot reflect 'a scan is running right now' — that live state exists only on /audits/[runId] via the polling AuditStatus island; account shows a statically 'armed' monitor instead. |
| [ws:real] Logged-in, no sub, latest audit FAILED | in | none | failed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | audits row exists → hasAudit=true; getLatestCompletedRunId=null (failed excluded). Next scan 'armed' + nextScanAt but NO report link. sub=null → 'Setting up your subscription…'. CSV re-upload renders. Audit history EMPTY (only completed runs listed) → the failed run is invisible. | B1, B3. A failed audit is completely invisible on /account — history excludes non-completed runs, no report link, yet the monitor reads 'armed'. No signal the audit failed unless the user kept the /audits/[runId] URL. |
| [ws:real] Logged-in active sub, audit failed/never-completed — armed-but-empty monitor | in | active | failed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | Headline 'Active subscription.' Manage-billing visible. If an audits row exists → armed scan + CSV form but no completed report link; history empty (no completed runs). Paying for a monitor that never produced a finding. | B1. A paying subscriber whose audit never completed sees an 'armed' nightly monitor with no completed baseline — silent under-delivery, no error surfaced anywhere on /account. |
| [ws:stub] Logged-in subscriber, Checkout email ≠ audit email — true merge case | in | active | none | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | isStub alert (red): active sub but monitor has nothing to scan, email-merge guidance + support mailto + homepage link. Headline 'Active subscription.', Manage-billing visible. Next scan 'Not armed'. CSV re-upload HIDDEN. No findings/history. | B1. B2: recovery is only a text homepage link. The user pays $29/mo for a monitor that scans nothing; the only fixes are emailing support or re-running an audit, neither offered as a real action button. |
| [ws:none] Logged-in, no workspace row at all (valid cookie, never created one) | in | none | none | Pricing · 'Sign In' · ThemeToggle (B1 BUG: authenticated user shown 'Sign In'). | loadAccountSnapshot throws NoWorkspaceError → page renders the 'Your trial is starting… Stripe is propagating your checkout' block + support mailto. No AccountView at all. | B1. The NoWorkspace block ALWAYS frames the empty state as 'trial is starting / Stripe propagating' — but a logged-in user with no workspace and no checkout sees a misleading 'trial starting' screen with no way forward except waiting/emailing support. |
| [ws:none] Logged-in via OTP/Google straight to /account, never audited or paid | in | none | none | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | NoWorkspaceError → 'Your trial is starting… Stripe is propagating your checkout.' Permanent dead-end (no workspace will appear without an audit/checkout). | B1. The user is told a trial is starting that will never start. No audit CTA here at all — the most severe B2 manifestation: a signed-in user literally cannot start anything from /account. |
| [ws:real] Logged-in, completed audit, findings present, no sub (post-paid-audit happy path) | in | none | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | §02 Top findings (N unacknowledged, severity-ranked) + §03 Audit history populated + latest-run report link + armed scan. But subscription header headline 'Setting up your subscription…' (sub=null) under the 'Continuous monitor' eyebrow. | B1. B3 at its starkest: a one-time paid-audit customer who never bought the monitor still sees the entire 'Continuous monitor / Setting up your subscription…' apparatus + CSV re-upload form, implying an active/forthcoming subscription that does not exist. |
| [ws:real] Logged-in subscriber, cancelAtPeriodEnd=true (canceling) | in | active | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | cancelAtPeriodEnd short-circuits subStatusMeta → headline 'Canceling at period end.' (muted), detail 'Access ends <date>. No further charges.' Manage-billing visible. Monitor armed, CSV form + findings + history present. | B1. Correct on /account, but again unreachable from the landing nav. |
| [ws:real] Logged-in subscriber UNPAID | in | past_due | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | For status 'unpaid': headline 'Subscription unpaid.' (critical dot), Manage-billing visible (subStatusMeta unpaid case). Monitor armed, CSV/findings/history per data. (Listed under past_due axis value; distinct Stripe status 'unpaid'.) | B1. Same billing-recovery friction as past_due — user can't reach the portal from '/'. |
| [ws:real] Sandbox preview (localhost dev only) | in | trialing | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG, dev). | /account/sandbox renders AccountView isSandbox=true: Sign-Out disabled, Manage-billing disabled, CSV input + submit disabled, sandbox notice strip with state-toggle links (trialing/active/past_due/canceling/clean). Gated on DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE. | B1 (dev). Sandbox is dev-only, not a prod risk, but it inherits the same B3 monitor-always-shown layout it is meant to preview. |
| [ws:real] Logged-in active sub, completed audit, ZERO findings | in | active | completed | Pricing · 'Sign In' · ThemeToggle (B1 BUG). | Headline 'Active subscription.' §02 Top findings section HIDDEN (findings.length===0). §03 Audit history still shows the clean run (findingsCount 0, '—' at-risk). Last-scan subline 'clean' if a completed monitor job exists. Armed scan + report link + CSV form. | B1. Clean account renders correctly, but the absent findings section plus present history can read as 'did it even run?' — there is no positive 'no leaks found' affirmation on /account (that exists only on /audits/[runId]). |

## 4. /account behavior by subscription state

| State | Monitor block shown? | Can run audit? | What the user sees | Problems |
|---|---|---|---|---|
| no-subscription / webhook-pending (sub==null, workspace exists) | YES | NO | A fully-rendered /account dashboard (NOT a "processing" placeholder — the noWorkspace short-circuit at page.tsx:100-125 only fires when the workspace itself is missing; a null subscription with an existing workspace renders the normal AccountView).

Top to bottom:
- Doc-meta strip "Driftcheck · driftcheck.io" / "Account" (account-view.tsx:94-99).
- Nav header: wordmark + brandmark linking to "/", the signed-in email as static text, and a "Sign Out" submit button (account-view.tsx:101-144).
- Optional notice strips: "Trial started…" if ?welcome=1 (165-170) — misleading here since no sub exists; "CSV uploaded…" if ?reuploaded=1 (171-175); an error strip if ?error=<code> mapping into ERROR_COPY (176-180). The isStub+sub alert (182-195) does NOT render because sub is null.
- Statement section "Continuous monitor" (198-261): muted status dot + headline "Setting up your subscription…" (from subStatusMeta, account-view.tsx:33), detail line "Stripe hasn't finished propagating your checkout. Refresh in a few seconds." (210-211). NO "Manage billing" button (gated on sub, 213-229). Right column "Next scan": if snapshot.hasAudit -> armed dot + next 06:00 UTC tick + scan sub-line + optional "Latest run: open report" link (234-249); else "Not armed" / "Run your first audit to start the monitor." (250-258).
- Section "§ 01 · Update the monitor" (264-371): headline + sub-copy branch on hasAudit. If hasAudit AND not isStub, a CSV re-upload form ("Re-upload your CSV" file input + "Stage for next scan" button + foot copy) plus a side dl. If no audit (or stub), only the heading/copy renders, pointing the user to the homepage via a Link.
- Section "§ 02 · Top findings" only if findings.length > 0 (374-395).
- Section "§ 03 · Audit history" only if auditHistory.length > 0 (398-447). | [B3] src/app/account/account-view.tsx:198-261 — the 'Continuous monitor' statement section renders unconditionally even when sub==null; subStatusMeta (account-view.tsx:33) emits headline 'Setting up your subscription…' + a muted dot + 'Stripe hasn't finished propagating your checkout' for ANY user with no subscription, not just genuine post-checkout webhook races. A signed-in user who never subscribed sees a permanent, false 'setting up your subscription' monitor UI.; [B3] src/app/account/account-view.tsx:264-371 — the '§ 01 · Update the monitor' section also renders unconditionally (gated only on snapshot.hasAudit, never on sub). With no active subscription there is no monitor to update, yet the section header, monitor copy, and (if hasAudit && !isStub) the CSV re-upload form all show — selling/implying a continuous monitor the user isn't paying for.; [B3] src/app/account/account-view.tsx:79,82 — sub is read once (const sub = snapshot.subscription) and only ever used to toggle the Manage-billing button (213) and the detail line (209-212); there is no top-level branch that swaps the whole monitor experience for an 'upgrade to enable the monitor' state when sub is null. The view conflates 'no subscription' with 'subscription still propagating'.; [B2] src/app/account/account-view.tsx:279-284 & 192 — the only path to start an audit from /account is a plain inline text Link to '/' ('Start one on the homepage'); there is no real 'Run an audit' action/button on the account page. reuploadCsvAction (actions.ts:90) re-uploads a CSV but explicitly does NOT trigger a scan and requires an existing Stripe key (actions.ts:95-99), so it is not an audit-start affordance.; [B2] src/app/account/account-view.tsx:250-258 — in the no-audit variant the 'Next scan' column says 'Run your first audit to start the monitor' but offers no button/link to actually do so; the instruction is a dead end on this page.; [B3-adjacent] src/app/account/account-view.tsx:165-170 — the ?welcome=1 'Trial started…' notice is purely query-param driven and not cross-checked against sub; with sub==null a stale/forged welcome=1 shows a 'Trial started' banner directly above a 'Setting up your subscription…' headline, contradicting each other.; [design] src/app/account/page.tsx:55-56 — ERROR_COPY has a 'webhook_pending' message ('Stripe is still propagating your checkout. Refresh in a few seconds.') but nothing in this render path ever sets ?error=webhook_pending for the sub==null case; the sub==null state instead leans on the statement detail line, so the dedicated copy is unused here.; [design] src/app/account/account-data.ts:156 — getSubscription is user-scoped via getSubscriptionForUser, so sub==null genuinely means 'this user has no subscription on any workspace', confirming the no-subscription case is indistinguishable from a transient webhook race in the UI — the view has no signal to tell them apart and defaults to the optimistic 'Setting up…' framing. |
| /account — stub workspace (no Stripe key) | YES | NO | Renders the full AccountView (NOT the no-workspace "Your trial is starting…" short-circuit, because a workspace row exists). isStub=true is computed at page.tsx:137 from snapshot.workspace.stripeKeyEncrypted being null/empty (nullable column, schema.ts:117). A stub workspace paid/started a sub before running an audit, so it has no audit row, no findings, no monitor jobs → hasAudit=false.

Top to bottom:
- dc-doc-meta strip: "Driftcheck · driftcheck.io" / "Account" (account-view.tsx:94-99).
- Nav header: Driftcheck wordmark linking to "/" (line 103-106), the signed-in email as static text (line 108-110), and a "Sign Out" submit button wired to signOutAction (line 127-140).
- Optional notices stacked: welcome banner if ?welcome=1 ("Trial started. N days, $X/mo after…", line 165-170); reuploaded banner if ?reuploaded=1 (line 171-175); error alert if ?error=… mapped via ERROR_COPY (page.tsx:39-57, view line 176-180).
- STUB-SPECIFIC ALERT (line 182-195) — only fires when isStub && sub: a red dc-notice--alert reading "Your subscription is active, but the monitor has nothing to scan. This happens when the email used at Stripe Checkout differs from the one on your audit. Email support@… and we'll merge the accounts. Or run a fresh audit at the homepage using the email <user.email>." If isStub is true but sub is null, this alert does NOT show.
- Statement header "Continuous monitor" (line 198-261): a status dot + headline from subStatusMeta(sub). Because subscription is user-scoped (getSubscriptionForUser, portal.ts:26-42), a stub workspace usually HAS a real sub → headline e.g. "Trial active."/"Active subscription." with matching tone, renderSubLine prints trial-end/next-bill copy (line 208-212, 453-464), plus a "Manage billing →" button wired to openCustomerPortalAction (line 223-227). If sub is null, headline degrades to "Setting up your subscription…" and no Manage button.
- "Next scan" column (line 232-260): because hasAudit=false, renders the idle branch — "Not armed" + sub-line "Run your first audit to start the monitor." No next-scan datetime, no "open report" link.
- "§ 01 · Update the monitor" section (line 264-371): heading is the hasAudit=false variant "Run your first audit to start the monitor." with sub-copy "The monitor scans against the CSV from your most recent audit. Start one on the homepage — it takes a couple of minutes." The CSV re-upload form is gated on (snapshot.hasAudit && !isStub) at line 288, so for a stub it is entirely absent — only the heading + paragraph render, no file input, no submit button.
- "§ 02 · Top findings" (line 374-395) and "§ 03 · Audit history" (line 398-447) sections are both omitted (findings.length===0 and auditHistory.length===0 for a stub). | src/app/account/account-view.tsx:198-261 — B3: The 'Continuous monitor' statement header always renders, even for a stub workspace with no monitor armed (hasAudit=false). For a stub the monitor literally has nothing to scan, yet the page still leads with monitor-status chrome (status dot + 'Trial active.'/'Active subscription.' + 'Manage billing'), framing a non-functional monitor as set up.; src/app/account/account-view.tsx:264-286 — B3: The '§ 01 · Update the monitor' section header + paragraph render unconditionally for a stub. Only the CSV form is gated (line 288); the section shell, eyebrow '§ 01 · Update the monitor', and copy still show, advertising a monitor that cannot run without a Stripe key.; src/app/account/account-view.tsx:33 — B3: When sub is null on a stub, the headline degrades to 'Setting up your subscription…' (subStatusMeta no-sub branch), implying a monitor is being provisioned when there may be no subscription at all.; src/app/account/account-view.tsx:288 — B2: The only path to provide a CSV / arm the monitor (the re-upload form) is gated behind (hasAudit && !isStub), so it is invisible to a stub. Combined with no audit-start button, a signed-in stub user has zero in-product way to start an audit.; src/app/account/account-view.tsx:192 & 281 — B2: The sole 'run an audit' affordance is a plain text Link to '/' ('the homepage' / 'Start one on the homepage'), not a real action button. There is no 'Run an audit' button on /account; the user must leave to the marketing landing and re-enter the paid intake flow.; src/app/account/actions.ts:95-98 — Reinforces B2: even if a stub user found the re-upload form, reuploadCsvAction hard-rejects a keyless workspace with redirect('/account?error=need_stripe_key'), confirming /account offers no way to onboard a Stripe key — that only happens via the external audit intake flow.; src/app/account/sandbox/page.tsx:109 & 257 — The stub state is not previewable in the dev sandbox: isStub is hardcoded false and a mock encrypted key is always set, so this broken B2/B3 surface is never exercised by the /account/sandbox QA harness.; src/app/account/account-view.tsx:182-195 — Stub alert correctness gap: the 'subscription is active, but monitor has nothing to scan' banner only fires when (isStub && sub). A stub workspace with sub===null gets NO explanatory banner, so a paying-but-mis-emailed user whose sub sits on a different/older record sees a bare 'Setting up your subscription…' header with no guidance. |
| trialing | YES | NO | A real signed-in user mid-trial (sub.status==="trialing", cancelAtPeriodEnd=false, stripe key present so isStub=false, hasAudit=true). Top to bottom:

DOC META BAR (account-view.tsx:94-99): "Driftcheck · driftcheck.io" left, "Account" right (no " · sandbox preview" since isSandbox=false).

NAV HEADER (101-144): Driftcheck wordmark + brandmark-book.png logo linking to "/" (home). Right side: a plain non-link <span> showing the user's email (108-110), and a "Sign Out" submit button inside a <form action={signOutAction}> (127-141).

NOTICES (165-195): If arrived via Stripe success (welcome=1) a status notice "Trial started. {MONITOR_TRIAL_DAYS} days, ${MONITOR_PRICE_USD}/mo after. No card required until day {MONITOR_TRIAL_DAYS}." (165-170). reuploaded notice only if ?reuploaded=1 (171-175). errorMsg alert only if ?error= present (176-180). The isStub-mismatch alert (182-195) does NOT show here because isStub=false.

STATEMENT HEADER — "Continuous monitor" (198-261): eyebrow "Continuous monitor"; headline with an accent-tone status dot reading "Trial active." (subStatusMeta -> {tone:"accent", headline:"Trial active."}, lines 39-41); detail line from renderSubLine: if trialEnd set -> "Trial ends {date}. After that, ${MONITOR_PRICE_USD}/mo until you cancel." (454-456). A "Manage billing →" submit button inside <form action={openCustomerPortalAction}> (223-228) opens the Stripe Customer Portal. Right column "Next scan": since hasAudit=true, an "armed" dot + next nightly tick datetime (fmtDateTimeUtc(nextScanAt)), a sub line scanSubLine ("Last scan {time} — clean/N findings" if a completed monitor job exists, else "Nightly check · 06:00 UTC"), and if latestAuditRunId exists a "Latest run: open report ↗" link to /audits/{latestAuditRunId} (241-248).

SECTION "§ 01 · Update the monitor" (264-371): heading "Re-upload your CSV anytime." and sub "The monitor re-checks every night and emails you only when something new drifts." Because hasAudit && !isStub (288), it renders the CSV re-upload <form action={reuploadCsvAction}>: a required file input #reupload-csv (.csv) and a "Stage for next scan →" submit button (342-347), plus form-foot copy, plus an aside (dc-intake-side) with "What scans" / "What you get" definition list.

SECTION "§ 02 · Top findings" (374-395): only if findings.length>0 — shows "{N} unacknowledged" and FindingRow list (category label, optional Stripe/CSV id, optional $amount, severity badge).

SECTION "§ 03 · Audit history" (398-447): only if auditHistory.length>0 — "N audit(s) on file", a table (Date / Findings / At risk / Report) with an "open report ↗" Link per completed run to /audits/{id}. | [high] src/app/account/account-view.tsx:264-371 (B2) — The '§ 01 · Update the monitor' section is the only audit-adjacent CTA and it ONLY re-uploads a CSV to the existing audit (reuploadCsvAction). There is NO button/action to start a NEW audit from /account. The view imports only openCustomerPortalAction, reuploadCsvAction, signOutAction (account-view.tsx:18-22) — no run-audit action exists.; [high] src/app/account/account-view.tsx:280-283 (B2) — When hasAudit is false the only path offered to run an audit is a plain text Link to the homepage ('Start one on the homepage'), not a real in-account 'Run an audit' button. For the trialing+hasAudit case there isn't even that — a trialing user with no prior audit on this workspace gets only the homepage text link.; [high] src/app/account/account-view.tsx:198-261 + 264-371 (B3) — The 'Continuous monitor' statement header AND the 'Update the monitor / Re-upload your CSV' section are rendered unconditionally with respect to subscription state. They are gated on hasAudit/isStub, NOT on whether a monitor/subscription actually exists. So the monitor UI shows even when sub==null.; [high] src/app/account/account-view.tsx:33 + 208-212 (B3) — When sub==null, subStatusMeta returns headline 'Setting up your subscription…' and the detail line falls back to 'Stripe hasn't finished propagating your checkout. Refresh in a few seconds.' (211) — i.e. the monitor block presents a perpetual 'setting up' state instead of being hidden when no monitor is set up. For trialing this shows 'Trial active.', but the structural bug (block not conditioned on sub presence) is the same code path.; [medium] src/app/account/account-view.tsx:108-110 — The signed-in email is rendered as a non-interactive <span> styled like a nav link (className='dc-nav__link'), which can read as a clickable link but does nothing.; [medium] src/app/account/account-view.tsx:489-519 — FindingRow rows in '§ 02 · Top findings' are not clickable; the only way to act on a finding is the separate 'open report' links. A user expecting to ack/dismiss a finding from /account cannot (dashboard ack/dismiss is still TODO).; [low] src/app/account/account-view.tsx:213-229 — 'Manage billing →' only renders when sub is truthy; if sub==null there is no billing CTA at all, leaving a user stuck in the 'Setting up your subscription…' header with no action besides Refresh (compounds B3). |
| active (active monitor subscription, real workspace with audit + stored Stripe key) | YES | NO | Inputs that define this state: sub.status="active", sub.cancelAtPeriodEnd=false, sub.trialEnd=null, sub.currentPeriodEnd set (~30d out), snapshot.hasAudit=true, isStub=false (workspace.stripeKeyEncrypted present), topFindings present, auditHistory present. welcome/reuploaded/errorMsg false/undefined in steady state.

Rendered top-to-bottom (account-view.tsx):
- Doc-meta strip: left "Driftcheck · driftcheck.io"; right "Account" (no " · sandbox preview" in prod) (lines 94-99).
- Header nav (dc-nav): wordmark logo image + "Driftcheck" linking to "/" (lines 103-106); a non-link span showing the signed-in email (user.email) (lines 108-110); a "Sign Out" submit button wrapped in a <form action={signOutAction}> (lines 126-141).
- No sandbox notice (isSandbox false), no welcome notice, no reuploaded notice, no error alert, no isStub alert (isStub false so block at 182-195 is skipped).
- Statement header section "Monitor status" (dc-acct-statement, lines 198-261):
  - Eyebrow "Continuous monitor" (line 200).
  - Headline with a GOOD-tone status dot + text "Active subscription." (subStatusMeta active branch, line 38; rendered 201-207).
  - Detail line via renderSubLine(sub): since active, not trialing, not cancelAtPeriodEnd, currentPeriodEnd present -> "Next bill: <date> — $29." (account-view.tsx:460-461).
  - "Manage billing →" submit button inside <form action={openCustomerPortalAction}> (lines 222-228).
  - Right column "Next scan": since hasAudit true, an "armed" dot + formatted nextScanAt datetime (UTC) (lines 236-239); scan-sub line scanSubLine = "Last scan <datetime> — <N> finding(s)" when lastMonitorJob completed, else "Nightly check · 06:00 UTC" (lines 83-90, 240); plus, since latestAuditRunId set, a link "Latest run: open report ↗" -> /audits/{latestAuditRunId} (lines 241-248).
- Section "§ 01 · Update the monitor" (dc-block--account, lines 264-371):
  - Heading "Re-upload your CSV anytime." (hasAudit true, line 271-272).
  - Sub "The monitor re-checks every night and emails you only when something new drifts." (line 277).
  - Because hasAudit && !isStub (line 288): a real <form action={reuploadCsvAction}> with a required file input (#reupload-csv, accept .csv) labeled "Re-upload your CSV", a "Stage for next scan →" submit button, and footer copy about replacing the scanned CSV (lines 325-353). Side panel <dl> with "What scans"/"What you get" definitions (lines 356-368).
- Section "§ 02 · Top findings" (rendered because findings.length>0, lines 374-395): heading "<N> unacknowledged"; sub about ranking; a list of FindingRow items — each shows the category label (e.g. "Subscription state mismatch"), an id chip (stripeObjectId · csvRowExternalId), optional "$<amount>" impact, and a severity badge.
- Section "§ 03 · Audit history" (rendered because auditHistory.length>0, lines 398-447): heading "N audits on file"; a table-like runlist with columns Date / Findings / At risk / Report; each row shows fmtDate, findings count, "$<leakage>" or "—", and an "open report ↗" link -> /audits/{id}.

There is NO standalone "run a new audit" button anywhere in this state — the only way to reach an audit flow is the homepage link in the wordmark, or (only when hasAudit is false) inline "homepage" text links which are NOT present here. | [high] src/app/account/account-view.tsx:264-371 — B2: No real 'run an audit' / 'run a new audit' action in the active state. The '§ 01 · Update the monitor' section only offers CSV re-upload (reuploadCsvAction) which restages the existing audit's CSV for the nightly monitor — it does not start a fresh audit run. A signed-in active user cannot initiate a new audit from /account; the only path off this page toward an audit is the wordmark Link to '/' (line 103) or the per-run report links.; [high] src/app/account/account-view.tsx:288-370 — B2 (cont.): The only inline 'homepage' text links that point a user toward starting an audit live in the hasAudit===false branches (lines 281-283 sub copy, and the false-branch heading 272-273). In the active state hasAudit is true, so even those weak text links are not rendered — leaving zero in-context affordance to run/re-run an audit.; [medium] src/app/account/account-view.tsx:198-261 — B3 (active variant): The entire 'Continuous monitor' statement block is gated only on rendering, not on whether a monitor is actually set up. In the active state a sub exists so it is appropriate here, but the block's visibility is driven purely by sub being non-null plus hasAudit — see related B3 defect at lines 33 & 209-211 where sub===null still renders this monitor UI with headline 'Setting up your subscription…'. The active state shares this always-on monitor scaffold; there is no capability/entitlement check distinguishing 'has monitor' from 'no monitor'.; [medium] src/app/account/account-view.tsx:263-371 — B3 (active variant): The '§ 01 · Update the monitor' / 'Re-upload your CSV' section is rendered for any user with hasAudit (line 288 gate is hasAudit && !isStub), independent of subscription presence. So the re-upload monitor UI is structurally decoupled from owning a monitor — confirming the B3 pattern that monitor UI shows when it shouldn't. In the active state it happens to be correct, but the gating logic itself is the bug.; [low] src/app/account/account-view.tsx:489-519 — Findings rows are display-only. There is no per-finding acknowledge/dismiss control even though the data model (acknowledgedAt/dismissedAt, queried in account-data.ts:209-213) and the runlist support it; a user cannot clear a finding from /account.; [low] src/app/account/account-view.tsx:103-106 — The wordmark is the sole navigation back to the audit/homepage flow and is not labeled as a way to start an audit, so it is not a discoverable 'run an audit' action (reinforces B2). |
| past_due | YES | NO | Signed-in account page for a past_due subscription. Nav has the Driftcheck wordmark linking home, the user email as plain text (account-view.tsx:108-110), and a working Sign Out button (account-view.tsx:127-140). The Continuous monitor header shows a critical firebrick dot plus headline Payment past due (account-view.tsx:41-42). The detail line falls through to the generic Next bill DATE 29 dollars line (account-view.tsx:460-461) with no dunning copy. A Manage billing button renders because sub is not null (account-view.tsx:223-227). | HIGH B3 account-view.tsx:264-371 - Section 01 Update the monitor is always rendered with no gate on subscription status; a past_due subscriber sees the full monitor + re-upload UI as if healthy. Conditions are only hasAudit and not isStub; sub.status is never consulted.; HIGH B2 account-view.tsx:281 and 192 - No real run-an-audit control; only bare homepage text links. No button, form, or server action to start or pay for a new audit, so canRunAudit is false.; HIGH account-view.tsx:460-461 - renderSubLine shows the generic Next bill line at 29 dollars with no past-due guidance; copy contradicts the Payment past due headline.; MEDIUM account-view.tsx:182-195 - isStub alert hardcodes that the subscription is active and fires for any non-null sub, so a past_due stub user is wrongly told it is active.; MEDIUM account-view.tsx:208-212 - No warning the monitor may stop if billing stays unpaid; only the generic Manage billing button.; LOW account-view.tsx:232-259 and account-data.ts:89-105 - Next scan shows armed + a real nightly tick for past_due whenever hasAudit, implying scanning continues; nextScanAt is from the clock, never sub.status. |
| canceled (real Subscription with status === "canceled", cancelAtPeriodEnd === false) | YES | NO | Doc-meta strip ("Driftcheck · driftcheck.io" / "Account"). Nav header (src/app/account/account-view.tsx:101-144): wordmark/logo link to "/", the signed-in email as static text (line 108-110), and a "Sign Out" submit button posting signOutAction (line 127-140). Then notice banners conditionally: welcome (if ?welcome=1), reuploaded (if ?reuploaded=1), errorMsg (if ?error=...), and isStub-warning ONLY if isStub && sub. For a normal canceled sub these are usually all absent.

Statement header section (line 198-261): eyebrow "Continuous monitor"; a muted status dot + headline "Subscription canceled." (from subStatusMeta case "canceled", line 45-46); detail line from renderSubLine(sub) — since status !== "trialing", cancelAtPeriodEnd === false, and currentPeriodEnd is set, it falls to line 460-461 and prints "Next bill: <date> — $29." which is FACTUALLY WRONG for a canceled subscription (it advertises a next bill that will never happen). A "Manage billing →" submit button (openCustomerPortalAction) renders because sub is truthy (line 213-228). Right column "Next scan": if snapshot.hasAudit, shows an "armed" green dot + next 06:00 UTC tick + last-scan sub-line + optional "Latest run: open report ↗" link — i.e. the monitor is presented as ARMED even though billing is canceled.

"§ 01 · Update the monitor" section (line 264-371): if hasAudit, headline "Re-upload your CSV anytime." + a real CSV re-upload <form action={reuploadCsvAction}> with a file input and "Stage for next scan" submit button, plus a side panel describing the nightly scan. This renders regardless of canceled status (gated only on hasAudit && !isStub).

"§ 02 · Top findings" (line 374-395): renders if topFindings.length > 0 — N unacknowledged findings rows. "§ 03 · Audit history" (line 398-447): renders if auditHistory.length > 0 — a run table with per-row "open report ↗" links. | [high] src/app/account/account-view.tsx:460-461 — B3: for a canceled subscription renderSubLine falls through to 'Next bill: <date> — $29.', advertising a charge that will never happen. canceled subs are not special-cased; only trialing and cancelAtPeriodEnd are handled.; [high] src/app/account/account-view.tsx:263-371 — B3: the '§ 01 · Update the monitor' CSV re-upload block renders whenever hasAudit && !isStub, with NO check on subscription.status. A canceled user is invited to 'Stage for next scan', implying an active monitor that billing no longer pays for.; [high] src/app/account/account-view.tsx:232-260 — B3: the 'Next scan' column shows an 'armed' green dot + next 06:00 UTC tick whenever hasAudit, regardless of canceled status — presents the monitor as live for a canceled subscription. (Whether the cron actually scans canceled subs is decided in the cron, not here; the UI unconditionally claims it is armed.); [high] src/app/account/account-view.tsx:374-447 (whole file) — B2: there is NO real 'run an audit' action anywhere on /account. The only path to start an audit is the text Link to '/' (account-view.tsx:282), which is rendered ONLY in the !hasAudit branch; a canceled user who HAS an audit gets no audit-start affordance at all — not even that link.; [medium] src/app/account/account-view.tsx:33,45-46 — B3-adjacent: subStatusMeta returns headline 'Subscription canceled.' but the rest of the page (monitor section, next-scan armed dot, manage-billing CTA) does not branch on this, so the canceled headline contradicts the still-active-looking monitor UI below it.; [medium] src/app/account/account-view.tsx:213-228 — 'Manage billing →' still renders for a fully canceled sub (sub is truthy). Reasonable to keep, but combined with the wrong 'Next bill' line it reinforces the false impression the subscription is still billing.; [low] src/app/account/sandbox/page.tsx:218-233 — the sandbox has no state=canceled case (only 'canceling'); the pure canceled rendering is unreachable via /account/sandbox, so this state is never visually QA'd through the sandbox. buildSubscription's switch is also non-exhaustive (no default), relying on the four listed states. |
| has-audit + active | YES | NO | Full /account dashboard for a signed-in user with an active subscription and at least one audit on file (sub.status==="active", snapshot.hasAudit===true, isStub===false, isSandbox===false).

CHROME (account-view.tsx:92-144): Document-meta strip "Driftcheck · driftcheck.io" / "Account". Nav header with Driftcheck wordmark+brandmark linking to "/", the signed-in email rendered as plain text (account-view.tsx:108-110), and a "Sign Out" submit button inside a form posting signOutAction (account-view.tsx:127-141).

NOTICES (account-view.tsx:165-195): If ?welcome=1, a trial-started notice. If ?reuploaded=1, "CSV uploaded…" notice. If ?error=<code>, an alert strip from ERROR_COPY. The isStub-alert at 182-195 does NOT show here (isStub is false).

STATEMENT HEADER (account-view.tsx:198-261, "Monitor status"): eyebrow "Continuous monitor"; headline = green/"good" status dot + "Active subscription." (subStatusMeta, account-view.tsx:37-38); detail line = renderSubLine(sub) → "Next bill: <date> — $29." (account-view.tsx:460-461); a "Manage billing →" submit button in a form posting openCustomerPortalAction (account-view.tsx:223-227). Right column "Next scan": armed dot + formatted next-nightly-tick datetime (06:00 UTC), a sub-line that is either "Last scan <dt> — clean/N findings" (if a completed monitor job exists) or "Nightly check · 06:00 UTC" (account-view.tsx:83-90,232-240), and — if latestAuditRunId exists — a "Latest run: open report ↗" link to /audits/<latestAuditRunId> (account-view.tsx:241-248).

UPDATE-THE-MONITOR SECTION (account-view.tsx:264-371, "§ 01 · Update the monitor"): heading "Re-upload your CSV anytime." + sub "The monitor re-checks every night and emails you only when something new drifts." Because hasAudit && !isStub, it renders the live re-upload form (account-view.tsx:325-353): a file input (accept .csv, required) labeled "Re-upload your CSV", a "Stage for next scan →" submit button posting reuploadCsvAction, a form-foot note, and a side <dl> ("What scans" / "What you get").

TOP FINDINGS (account-view.tsx:374-395, "§ 02 · Top findings"): shown only if topFindings.length>0 — "<N> unacknowledged" with FindingRow cards (category label, optional Stripe/CSV id, optional $amount, severity badge).

AUDIT HISTORY (account-view.tsx:398-447, "§ 03 · Audit history"): shown only if auditHistory.length>0 — "<N> audits on file" with a run list (date, findings count, at-risk dollars, "open report ↗" link to /audits/<id>). | B2 [high] src/app/account/account-view.tsx:264-371 — No real 'run a new audit' action on /account. The only audit-adjacent control is the CSV re-upload form, which stages a CSV for the next nightly monitor scan; it does NOT start an on-demand audit. To run a fresh audit the user must leave for the homepage. In this has-audit+active state there is not even a homepage Link in the rendered copy (the only links to '/' are the wordmark at :103 and the no-Stripe-key fallback prose at :281, which is NOT shown because isStub is false). So a signed-in active subscriber genuinely has no path from /account to start an audit.; B2 [high] src/app/account/actions.ts:16-17,90-146 — reuploadCsvAction is documented as deliberately NOT triggering an immediate scan ('ad-hoc re-runs are a V1.5 affordance'); it only inserts an audits row picked up by the nightly tick. There is no server action anywhere on this page that kicks off an audit/scan now, confirming canRunAudit is false.; B3 [medium] src/app/account/account-view.tsx:198-261 — The 'Continuous monitor' statement header is rendered unconditionally for every account state (it is not gated on having an active subscription). For has-audit+active this is correct, but the same block renders even when sub is null (headline 'Setting up your subscription…' via subStatusMeta at :33), so the monitor UI shows when no monitor exists. Pre-existing structural issue, just not triggered in this particular state.; B3 [medium] src/app/account/account-view.tsx:264-371 — The '§ 01 · Update the monitor' re-upload section is likewise rendered unconditionally (the <section> always renders; only the inner form is gated on hasAudit && !isStub at :288). It is not gated on an active subscription, so the re-upload affordance appears regardless of whether a monitor/subscription is actually active.; [low] src/app/account/account-view.tsx:374-395 — Top-findings cards render severity + amount but expose no acknowledge/dismiss control, even though the underlying query filters on acknowledgedAt/dismissedAt (account-data.ts:209-213) and the data model supports it. A user cannot clear a finding from /account.; [low] src/app/account/account-view.tsx:108-110 — The signed-in email is rendered as a plain <span>, not a link to a profile/settings area; there is no account-management surface beyond Stripe billing + sign out. |
| no-audit + signed-in (/account) | YES | NO | Auth passes and a non-deleted workspace exists, so the page.tsx:100-125 trial-starting screen is skipped. hasAudit=false, topFindings empty, auditHistory empty, isStub=true (no stripeKeyEncrypted), sub=null. Renders header nav (wordmark to /, plain-text email 108-110, Sign Out button 127-141). The Continuous monitor statement ALWAYS renders (198-261): headline "Setting up your subscription" (subStatusMeta null branch line 33), detail "Stripe has not finished propagating your checkout. Refresh in a few seconds." (211); no Manage billing button (gated on sub); the Next-scan column shows the idle branch "Not armed" + "Run your first audit to start the monitor." (250-258). The section-01 Update-the-monitor head ALWAYS renders (264-286): h2 "Run your first audit to start the monitor." with the word homepage linking to / (281-283); the CSV form body is NOT rendered (gated on hasAudit AND not-isStub). The stub-alert (182-195) is suppressed (needs isStub AND sub). Findings (374-395) and audit-history (398-447) sections are hidden. Net: a signed-in no-audit user sees misleading subscription-in-progress copy, a Not-armed scan column, and a monitor-update section whose only actionable element is a text link to /. There is no audit-start button anywhere on the page.</whatUserSees>
</invoke>
 | [B3] account-view.tsx:198-261 Continuous monitor statement renders unconditionally even when sub is null and no monitor exists; shows 'Setting up your subscription' + 'Stripe has not finished propagating your checkout' though no checkout happened.; [B3] account-view.tsx:33 subStatusMeta(null) returns 'Setting up your subscription', conflating webhook-propagating with never-subscribed; no-audit user misclassified as mid-checkout.; [B3] account-view.tsx:263-286 section-01 Update the monitor head renders unconditionally; relabels to 'Run your first audit' but still frames the page around a monitor the user lacks.; [B2] account-view.tsx:250-258 and 276-284 only audit-start paths are text links to /; the 'Run your first audit' copy at 255-257 has no link, 281-283 links only the word homepage. No Run-an-audit button on /account.; [B2] account-view.tsx:288-370 CSV re-upload form (the only submit affordance) is gated hasAudit AND not-isStub, so it never renders in the no-audit state; no upload/start entry point.; [B3-adjacent] account-view.tsx:182-195 stub explainer gated on isStub AND sub; with sub null it is suppressed, so no explanation for the 'Setting up'/'Not armed' empty state.; [edge variant] account-view.tsx:182-261 if the user subscribed before any audit (sub not null, isStub true) they get a real status headline, a Manage billing button (223-227), and the stub alert (182-195) pointing to /; still no audit-start button and the CSV form stays hidden, so even paying users cannot run an audit here (B2). |

## 5. Surface inventory — every interactive element

### landing (route /) `/`

Render states: Landing page loaded, not authenticated, all sections visible, no active modals · Landing page with modal open at 'key' tier (Stripe key only, 5 detectors) · Landing page with modal open at 'data' tier (key + CSV, all 10 detectors) · Landing page with modal open at 'data' tier with monitor_intent notice · Landing page returning from Stripe Checkout after payment cancellation (?audit_canceled=1&tier=key/data, modal auto-opens with payment_canceled notice) · Landing page returning from failed audit lookup (?from=upgrade&reason=invalid_audit, banner displayed below pricing head) · Modal form at key tier with no CSV field visible, email/key valid, submit enabled · Modal form at data tier with CSV field required and empty, submit disabled · Modal form at data tier with CSV attached but non-canonical headers, mapping table visible, submit blocked until all required fields mapped · Modal form with network or validation error displayed in error banner · Modal form during submission phase (encrypting → uploading → queueing) · Leak estimator with default values shown · Leak estimator with user-edited subscriber/plan values, animated count-up in progress · Dark theme active (persisted to localStorage) · Light theme active (default)

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home link (wordmark) | link | navigate to home | / | always visible in header | none |
| Pricing (nav anchor link) | link | scroll to pricing section | #pricing | always visible in nav bar | none |
| Sign In | link | navigate to sign-in page (BUG: always shows, even when logged in per B1) | /signin | always visible in nav bar (HARDCODED, no session check) | logged-in users are sent to /signin instead of /account |
| Theme toggle (light/dark) | toggle | toggle between light and dark theme, persists to localStorage | n/a | always visible in nav bar | none |
| Find my real number (hero CTA) | link | scroll to pricing section | #pricing | always visible below hero headline | none |
| Subscribers input field (leak estimator) | input | enter number of active subscribers to estimate annual leak | n/a | always visible in hero right column | none |
| Average plan price input field (leak estimator) | input | enter avg monthly plan price to estimate annual leak | n/a | always visible in hero right column | none |
| Source: Stripe (proof bar) | link | open external Stripe blog article | https://stripe.com/blog/how-we-built-it-smart-retries | always visible in proof bar, first cell | opens external site |
| See how each one works (proof bar) | link | navigate to detectors reference page | /detectors | always visible in proof bar, second cell | none |
| across all 10 detectors (how-it-works step 02) | link | navigate to detectors reference page | /detectors | always visible in 'How it works' step 02 body | none |
| Modeled on Stripe (leak estimator footer) | link | open external Stripe blog article | https://stripe.com/blog/how-we-built-it-smart-retries | always visible in leak estimator footer | opens external site |
| Modeled on Baremetrics (leak estimator footer) | link | open external Baremetrics blog article | https://baremetrics.com/blog/involuntary-churn | always visible in leak estimator footer | opens external site |
| Modeled on Paddle (leak estimator footer) | link | open external Paddle resources page | https://www.paddle.com/resources/reduce-voluntary-and-involuntary-churn | always visible in leak estimator footer | opens external site |
| Audit card (key-only, $12.99) | button | open audit modal at 'key' tier (Stripe key only, 5 detectors) | modal: dc-audit-modal opens with IntakeForm initialTier='key' | always visible in pricing grid, card 01 | none |
| Audit + Data card ($20) | button | open audit modal at 'data' tier (key + CSV, all 10 detectors) | modal: dc-audit-modal opens with IntakeForm initialTier='data' | always visible in pricing grid, card 02 | none |
| Monitor card ($29/mo) | button | open audit modal at 'data' tier with monitor_intent notice | modal: dc-audit-modal opens with IntakeForm initialTier='data', notice='monitor_intent' | always visible in pricing grid, card 03 (accent) | none |
| FAQ accordion item Q.01 (Is the Stripe key safe?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section, opens by default | none |
| FAQ accordion item Q.02 (Do I have to upload a CSV?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section | none |
| FAQ accordion item Q.03 (How long does it take?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section | none |
| FAQ accordion item Q.04 (What do I get?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section | none |
| FAQ accordion item Q.05 (Can I try it on test data first?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section | none |
| FAQ accordion item Q.06 (What does the Monitor actually do?) | accordion | toggle open/closed to show answer | n/a | always visible in FAQ section | none |
| Privacy (footer link) | link | navigate to privacy policy | /privacy | always visible in footer | none |
| Terms (footer link) | link | navigate to terms of service | /terms | always visible in footer | none |
| Invalid audit notice (conditional banner) | button | display error notice when returning from /upgrade with invalid_audit reason | n/a | only when ?from=upgrade&reason=invalid_audit is present in URL | none |
| Audit modal close button (X) | button | close the audit modal | modal closes, focus restored to triggering element | visible in modal header when modal is open | none |
| Modal overlay (click outside) | button | close the audit modal when clicking outside the dialog | modal closes | visible whenever modal is open | none |
| Tier toggle - Key only ($12.99) | radio | switch modal form to key-only tier, hide CSV field | n/a | always visible in modal form, inside IntakeForm | none |
| Tier toggle - Key + CSV ($20) | radio | switch modal form to data tier, show CSV field, require CSV | n/a | always visible in modal form, inside IntakeForm | none |
| Email input field (modal form) | input | enter email address for audit PDF delivery | n/a | always visible in modal form | form cannot submit without valid email |
| Stripe key input field (modal form, password type) | input | enter Stripe restricted read-only key (rk_live_* or rk_test_*) | n/a | always visible in modal form | form cannot submit without valid key matching pattern ^rk_(live|test)_.+ |
| Is the Stripe key safe? (details disclosure) | accordion | toggle disclosure to show key safety information | n/a | always visible in modal form key field | none |
| How to create a read-only key (30 sec) (details disclosure) | accordion | toggle disclosure to show step-by-step key setup instructions | n/a | always visible in modal form key field | none |
| Stripe → Create restricted key ↗ (key setup link) | link | open Stripe dashboard pre-filled to create a restricted key | https://dashboard.stripe.com/apikeys/create?name=Driftcheck%20Audit | visible inside 'How to create a read-only key' disclosure | opens external Stripe dashboard |
| CSV file input (data tier only) | file | attach CSV file via file picker or drag-drop | n/a | only visible when tier='data' (Audit + Data or Monitor flow) | required to submit data-tier audit; missing file shows submit-disabled state |
| CSV dropzone (drag-drop area) | dropzone | drop CSV file to attach (or click to open file picker) | n/a | only visible when tier='data' and no CSV is yet attached | required to submit data-tier audit |
| CSV change link (dropzone chosen state) | link | click to open file picker and replace selected CSV | n/a | visible in dropzone only after CSV is attached | none |
| CSV remove button (dropzone chosen state) | button | click to clear attached CSV and reset to dropzone empty state | n/a | visible in dropzone only after CSV is attached | data-tier submit will be disabled once CSV is removed |
| CSV dropzone error alert | button | display validation error (non-CSV file, file too large, etc.) | n/a | visible in dropzone when file validation fails | none |
| CSV mapping dropdown (each column) | dropzone | select target field for CSV column mapping | n/a | visible in mapping table after non-canonical CSV is attached | form submit disabled until all required fields are mapped |
| Submit button (modal form) | submit | submit audit intake; routes to /audits/{runId} or Stripe Checkout depending on key mode | /audits/{runId} (test/allowlisted) OR Stripe Checkout URL (live paid audits) | always visible at bottom of modal form; disabled if email/key/CSV missing or mapping incomplete | live-mode audits redirect to Stripe Checkout; user must complete payment to start scan |
| Error banner (form validation/network errors) | button | display error message (invalid key, CSV too large, network error, etc.) | n/a | visible in modal when form submission fails | none |
| Payment canceled notice (modal) | button | display notice when returning from Stripe Checkout after payment cancellation | n/a | visible in modal when ?audit_canceled=1&tier=... is in URL | user must resubmit and retry payment |
| Monitor intent notice (modal) | button | display notice explaining monitor starts with an audit + 14-day free trial | n/a | visible in modal when opened from Monitor pricing card (notice='monitor_intent') | none |

> 
CRITICAL BUG B1: The landing nav at src/app/page.tsx:205-216 hardcodes <Link href="/signin">Sign In</Link> and NEVER checks the session via getCurrentUser(). A logged-in user returning to "/" still sees "Sign In" instead of "Account". This is a server component, so the fix is straightforward: conditionally render either "Sign In" or "Account" link based on getCurrentUser().

MODAL STATE MANAGEMENT: The audit modal (src/app/audit-modal.tsx) is a single-mount client island listening for CustomEvent(dc:audit-open). Pricing cards dispatch the event with {tier, notice?} — this decouples server rendering from client interaction. The modal remounts the IntakeForm on each open (via openSeq counter) to clear prior session state (email, key, CSV, tier).

TIER-SPECIFIC GATING:
- "key" tier ($12.99): Email + Stripe key required; CSV field hidden and ignored; 5 detectors; can submit immediately after key validation.
- "data" tier ($20 or Monitor intent): Email + Stripe key + valid CSV mapping required; CSV field visible and mandatory; all 10 detectors; submit blocked until mapping is complete.

FORM SUBMIT ROUTING:
- rk_live_* key: redirects to Stripe Checkout (paid; audit queued behind payment). Returns via cancel_url with ?audit_canceled=1&tier=... to reopen modal with payment_canceled notice.
- rk_test_* key: free; redirects directly to /audits/{runId} after 202 response.
- Allowlisted keys: free; redirect to /audits/{runId}.

CSV HANDLING: Non-canonical headers trigger AI mapping suggestion (POST /api/intake/suggest-mapping). Suggestions pre-fill dropdowns at >70% confidence. Missing required fields block submit. Field samples (first ~3 values) displayed per column.

FOCUS MANAGEMENT: While modal is open, body scroll is locked, focus is trapped inside the dialog, Tab wrapping is enforced, Escape closes the dialog, and focus is restored to the triggering element on close.

DYNAMIC LABEL: Submit button label changes based on key mode:
- rk_live_* + data tier: "Pay $20 & run my audit"
- rk_live_* + key tier: "Pay $12.99 & run my audit"
- rk_test_*: "Run my free test audit"
- unknown/empty: "Run my Stripe audit"

LEAK ESTIMATOR: Two numeric inputs (subscribers, avg plan price) drive a reactive calculation: (subs × plan × 12 × 5%) → annual leak (displayed with animated count-up, respects prefers-reduced-motion, defaults: 100 subs, $25/mo).

ACCORDION BEHAVIOR: FAQ opens item 01 by default; multi-open allowed (clicking a button toggles that item's open state independently). Disclosure elements (<details>) inside the form also toggle independently (key-safety info, key-setup steps).

THEME TOGGLE: No React state (pure side-effect); reads/writes localStorage and flips html[data-theme], so no SSR hydration mismatch. Light is the hard default; dark is opt-in via user toggle.

VALIDATION ERRORS: Invalid key format, missing email, CSV validation failures (non-CSV type, >10 MB, malformed rows), and API errors all surface in the error banner with specific copy per error code (e.g., forbidden/write_scope → "That key is missing a read scope").

NETWORK ERRORS: CSV encryption/upload and presign/finalize fetch failures caught and displayed; user can retry.

PAYMENT FLOW: Live audits POST /api/audit/presign → receive intentToken + libsodiumPublicKey + signedUpload URL. Client encrypts CSV with sealed_box, PUT to signed URL. Then POST /api/audit with intentToken → 202 with checkoutUrl redirects to Stripe, or auditRunId redirects to results.


### audit-modal (route / (dialog)) `/`

Render states: modal-closed · modal-open-key-tier (CSV field hidden, submit disabled if email/key invalid) · modal-open-data-tier-no-csv (CSV field visible, dropzone shows 'Drop a CSV here', submit disabled) · modal-open-data-tier-csv-analyzing (dropzone shows chosen file, 'Analyzing your file...' spinner visible, submit disabled) · modal-open-data-tier-csv-analyzed-incomplete-mapping (mapping table visible, 'Still required: field1, field2' status, submit disabled) · modal-open-data-tier-csv-analyzed-complete-mapping (mapping table visible, 'All required columns mapped', submit enabled if email/key valid) · modal-open-with-error-banner (form error displayed, specific error code determines headline/body) · modal-open-with-payment-canceled-notice (payment_canceled banner visible at top of form body) · modal-open-with-monitor-intent-notice (monitor_intent banner visible at top of form body) · modal-open-submitting-encrypting (submit button shows 'Encrypting your CSV…', disabled, beam loader animates) · modal-open-submitting-uploading (submit button shows 'Uploading securely…', disabled, beam loader animates) · modal-open-submitting-queueing (submit button shows 'Queueing your audit…', disabled, beam loader animates)

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Close | button | Closes the modal and restores focus to the element that opened it | n/a | Modal is open; visible at top-right of modal header | none |
| Audit tier selection: $12.99 (Key only · 5 detectors) | radio | Switches to key-only tier; hides CSV field and pricing label updates to $12.99; CSV validation requirements drop | n/a | Always visible in form; checked when tier === 'key' | none |
| Audit tier selection: $20 (Key + CSV · 10 detectors) | radio | Switches to data tier; displays CSV file upload field and pricing label updates to $20; submit button requires CSV | n/a | Always visible in form; checked when tier === 'data' | none |
| Is the Stripe key safe? Read-only, enforced by Stripe | accordion | Toggles disclosure of Stripe key safety information and restrictions | n/a | Always visible; expandable in the Stripe key field section | none |
| Email | input | Text input (required); accepts email address; triggers form validation live; green check appears on valid input | n/a | Always visible; disabled while submitting | none |
| Stripe restricted key (read-only scopes) | input | Password input (required); regex pattern enforces rk_live_* or rk_test_* format; onChange detects key mode (live/test/unknown); triggers form validation live; green check appears on valid input | n/a | Always visible; disabled while submitting | none |
| How to create a read-only key (30 sec) | accordion | Toggles disclosure of step-by-step Stripe key creation instructions (3 steps with a clickable link to Stripe dashboard) | n/a | Always visible; expandable below Stripe key input | none |
| Open Stripe → Create restricted key ↗ | link | Opens Stripe dashboard in new tab to create a restricted key with pre-filled name parameter | https://dashboard.stripe.com/apikeys/create?name=Driftcheck%20Audit | Within the 'How to create a read-only key' accordion when expanded | none |
| Your customer list (CSV file input) | file | Opens file picker to select a .csv file (max 10 MB); accepts .csv, text/csv MIME types; on selection triggers CSV probe and AI column mapping if headers are non-canonical | n/a | Only visible when tier === 'data'; hidden (tabindex=-1, aria-hidden) when tier === 'key' | none |
| Drop a CSV here / Drop to attach (dropzone) | dropzone | Drag-and-drop target for CSV file; accepts only .csv files; validates file size and type; triggers acceptDroppedFile on valid drop; shows isDragging visual state | n/a | Only visible when tier === 'data' and csvFileName === null (no file yet selected) | User may drag non-CSV file, triggering error banner with specific rejection reason |
| CSV filename (chosen state) | button | Displays the uploaded CSV filename with a tooltip; purely informational | n/a | Visible when tier === 'data' and csvFileName !== null (file is attached) | none |
| change (CSV replace link) | link | Clicking opens file picker via htmlFor='csv' to replace the current CSV; does not clear the file, allows direct re-selection | n/a | Visible within dropzone when csvFileName !== null (file selected) | none |
| remove (CSV clear button) | button | Clears the selected CSV file, resets csvFileName to null, clears dropError, resets mapping to 'none', empties fileInputRef.value; disabled while submitting | n/a | Visible within dropzone when csvFileName !== null (file selected); disabled while submitting | none |
| CSV drop error alert | button | Displays error message when CSV validation fails (non-.csv file, too large, or parse failure); error also synced to global ErrorBanner | n/a | When tier === 'data' and dropError !== null; role='alert' with aria-live='assertive' | none |
| Analyzing your file… (spinner) | button | Displays loading state while CSV is being probed and AI mapping suggestions are being fetched; purely informational | n/a | When tier === 'data' and mapping.kind === 'analyzing' | none |
| Column mapping dropdown (each row) | dropdown | Select input for each CSV column to map it to canonical field names; options include '— don't import —' and all CANONICAL_FIELDS; required fields are marked; already-mapped fields are disabled elsewhere; onChange updates mapping state | n/a | When tier === 'data' and mapping.kind === 'active' (after CSV probe and AI suggestions complete); one dropdown per probe.header | User can leave required fields unmapped, blocking submit unless corrected |
| Column mapping badge (suggested/edited/unsure) | button | Displays badge label ('suggested', 'edited', or 'AI unsure — pick one') indicating mapping state relative to AI suggestions; purely informational | n/a | When tier === 'data', mapping.kind === 'active', and badge condition is met for that row | none |
| Column mapping status (All required columns mapped / Still required: field1, field2…) | button | Displays status of required field coverage; blocks submit if missing fields; role='status' for live updates | n/a | When tier === 'data' and mapping.kind === 'active' | none |
| Form error banner | button | Displays error details when form submission encounters errors (email_required, csv_too_large, network, auth_failed, stripe_error, etc.); role='alert'; maps error codes to user-friendly headlines and body text | n/a | When state.kind === 'error' | none |
| Submit button (Run my audit / Run my free test audit / Pay $12.99 & run my audit / Pay $20 & run my audit) | submit | Submits form; reads email, stripeKey, CSV file; for CSV: encrypts with sealed_box, PUTs to Supabase signed URL; POSTs /api/audit/presign then /api/audit with intentToken and optional mapping; redirects to /audits/{auditRunId} on success (202) or to Stripe Checkout if live key; label varies by keyMode and tier | /audits/{auditRunId} OR Stripe Checkout URL | Always visible; disabled when: submitting=true OR emailValid=false OR keyValid=false OR (tier==='data' AND (csvFileName===null OR mapping.kind==='analyzing' OR missingRequiredFields > 0)) | Live key triggers Stripe Checkout redirect; user must complete payment flow. Test-mode runs may be allowlisted and skip checkout. Network failures during CSV encryption/upload can strand the user in a loading state. |
| Payment canceled notice banner | button | Displays when user returns from Stripe Checkout with audit_canceled=1 query param; shows 'Payment canceled — nothing was charged' message; notice is removed from URL params to prevent re-trigger on refresh | n/a | When notice === 'payment_canceled'; role='alert' | none |
| Monitor intent notice banner | button | Displays when opening modal from the Monitor pricing card; shows 'Monitoring starts with an audit' message explaining that full audit must run before monitor subscription can be enabled | n/a | When notice === 'monitor_intent'; role='status' | none |
| Modal overlay (backdrop) | button | Clicking on the semi-transparent background outside the modal panel closes the modal (onMouseDown checks e.target === e.currentTarget) | n/a | Modal is open; entire viewport except the modal panel | none |
| Escape key | button | Pressing Escape closes the modal and restores focus to the element that opened it; handled at document.addEventListener('keydown') | n/a | Modal is open | none |
| Tab focus trap | button | While modal is open, Tab/Shift+Tab cycle focus within modal focusables only; focus is reclaimed if it escapes (onFocusIn, onFocusOut handlers); first Tab from last element cycles to first, Shift+Tab from first cycles to last | n/a | Modal is open | none |

> The audit modal surface includes the intake form (IntakeForm component) + all its child elements (CSV dropzone, column mapping table). Modal opens via CustomEvent dispatch from pricing card AuditTrigger elements on landing (/). Focus trap and body scroll lock are active while open. Form validation is live across email/key inputs with green check indicators. CSV field only appears on data tier (tier='data'). Stripe key format is validated with regex pattern '^rk_(live|test)_.+'. Column mapping is AI-assisted when CSV headers are non-canonical; missing canonical fields block submit. Submit label reflects keyMode (live/test/unknown) and tier. On 202 response, form redirects to /audits/{auditRunId} for test/allowlisted runs or Stripe Checkout for live runs. Error banner maps error codes to user-friendly messages. Notice banners ('payment_canceled', 'monitor_intent') are shown conditionally and cleared from URL on mount.

### landing-islands (route / (islands)) `/`

Render states: Landing page initial load - skeleton showing in LedgerPanel while fetching findings · Landing page with findings loaded - LedgerPanel shows real audit findings with 6-row visible window rotating every 7s · Landing page with findings loading paused - LedgerPanel rotation paused on hover · Modal closed - AuditModal not rendered (returns null) · Modal open at key tier - IntakeForm tier=key, CSV field hidden and disabled · Modal open at data tier - IntakeForm tier=data, CSV field visible and required · Modal with payment_canceled notice - Shows alert banner inside modal body · Modal with monitor_intent notice - Shows informational banner inside modal body · CSV dropzone empty state - Shows cloud icon + Drop a CSV here prompt · CSV dropzone dragging - Shows Drop to attach state with visual feedback · CSV dropzone chosen state - Shows checkmark + filename + change/remove actions · CSV dropzone error state - Shows error alert with validation message · CSV mapping flow analyzing - Shows spinner + Analyzing your file message · CSV mapping flow active - Shows IntakeMappingTable with column dropdowns and suggested badges · Form validation - Email field invalid (red border, no check), submit disabled · Form validation - Stripe key invalid (red border, no check), submit disabled · Form validation - All required fields valid (green checks visible), submit enabled · Form submission - Button shows loading state with sweep animation and phase label (Encrypting, Uploading, Queueing) · Form error state - Shows ErrorBanner with error headline + detail message · LeakEstimator after input - Animated count-up to new total (520ms duration, respects prefers-reduced-motion) · FAQ accordion items - First item (Q.01) open by default, others closed; multi-open supported · Theme toggle - Shows moon icon (☾) to switch to dark; sun icon (☀) to switch to light

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home | link | Navigate to home page | / | Always visible in nav header | none |
| Pricing | link | Scroll to pricing section (anchor link) | #pricing | Always visible in nav | none |
| Sign In | link | Navigate to sign in page | /signin | Always visible in nav (NOTE: B1 - hardcoded even when logged in) | Medium - does not check auth state per B1 bug |
| Toggle between light and dark theme | toggle | Switch theme; toggles html[data-theme] between 'light' and 'dark'; persists to localStorage | n/a | Always visible in nav header | none |
| Number of active subscribers (editable) | input | Type number; updates leak estimator calculation in real-time with 520ms count-up animation | n/a | Always visible in hero left column (LeakEstimator) | none |
| Average plan price per month (editable) | input | Type number; updates leak estimator calculation in real-time with 520ms count-up animation | n/a | Always visible in hero left column (LeakEstimator) | none |
| Stripe link (in leak estimator footer) | link | Open external link to Stripe blog article about smart retries | https://stripe.com/blog/how-we-built-it-smart-retries | Always visible in LeakEstimator footer | none |
| Baremetrics link (in leak estimator footer) | link | Open external link to Baremetrics article about involuntary churn | https://baremetrics.com/blog/involuntary-churn | Always visible in LeakEstimator footer | none |
| Paddle link (in leak estimator footer) | link | Open external link to Paddle resource about reducing churn | https://www.paddle.com/resources/reduce-voluntary-and-involuntary-churn | Always visible in LeakEstimator footer | none |
| LedgerPanel (Recent findings ledger) | accordion | Pause/resume auto-rotation of findings rows on hover; reads live findings from /api/landing/recent-findings; rotates every 7s when not hovered | n/a | Always visible in hero right column; loading skeleton shown while fetching; shows real audit findings or nothing (never sample data) | Low - silent failure on fetch, retries every 30s; if API fails ledger shows skeleton indefinitely |
| Find my real number | link | Scroll to #pricing section | #pricing | Always visible in hero CTA button | none |
| See how each one works (proof bar link) | link | Navigate to detectors page | /detectors | Always visible in proof bar section | none |
| Source: Stripe (proof bar link) | link | Open external link to Stripe blog | https://stripe.com/blog/how-we-built-it-smart-retries | Always visible in proof bar section | none |
| across all 10 detectors (inline link in how-it-works step 02) | link | Navigate to detectors page | /detectors | Always visible in 'How it works' step 02 | none |
| Detector card - D1: Stuck-event silent failure | link | Navigate to detectors page with anchor #d1 | /detectors#d1 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D2: Webhook delivery failure | link | Navigate to detectors page with anchor #d2 | /detectors#d2 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D3: Subscription state mismatch | link | Navigate to detectors page with anchor #d3 | /detectors#d3 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D4: Plan / price drift | link | Navigate to detectors page with anchor #d4 | /detectors#d4 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D5: Ghost customer | link | Navigate to detectors page with anchor #d5 | /detectors#d5 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D6: Dunning / payment-fail drift | link | Navigate to detectors page with anchor #d6 | /detectors#d6 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D7: Trial / period-end drift | link | Navigate to detectors page with anchor #d7 | /detectors#d7 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D8: Expired coupon still applied | link | Navigate to detectors page with anchor #d8 | /detectors#d8 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D9: Card expiring soon | link | Navigate to detectors page with anchor #d9 | /detectors#d9 | Always visible in detectors grid (DetectorCards) | none |
| Detector card - D10: Uncollected subscription | link | Navigate to detectors page with anchor #d10 | /detectors#d10 | Always visible in detectors grid (DetectorCards) | none |
| Q.01: Is the Stripe key safe? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel; default state is open | n/a | Always visible in FAQ section; first item open by default | none |
| Q.02: Do I have to upload a CSV? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel | n/a | Always visible in FAQ section | none |
| Q.03: How long does it take? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel | n/a | Always visible in FAQ section | none |
| Q.04: What do I get? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel | n/a | Always visible in FAQ section | none |
| Q.05: Can I try it on test data first? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel | n/a | Always visible in FAQ section | none |
| Q.06: What does the Monitor actually do? (FAQ accordion trigger) | accordion | Toggle open/closed state of accordion panel | n/a | Always visible in FAQ section | none |
| Audit (12.99, key only) - pricing card | button | Open AuditModal at key tier; dispatches CustomEvent dc:audit-open with tier=key | AuditModal (in-page dialog) | Always visible in pricing section; rendered as role=button div with rich content | none |
| Audit + Data (20, key + CSV) - pricing card | button | Open AuditModal at data tier; dispatches CustomEvent dc:audit-open with tier=data | AuditModal (in-page dialog) | Always visible in pricing section; rendered as role=button div with rich content | none |
| Monitor (29/mo, monitoring) - pricing card | button | Open AuditModal at data tier with notice=monitor_intent; dispatches CustomEvent dc:audit-open with tier=data notice=monitor_intent | AuditModal (in-page dialog) | Always visible in pricing section; rendered as role=button div with rich content | none |
| Close modal | button | Close AuditModal; restores focus to the element that opened it | n/a | When AuditModal is open; clicking overlay backdrop also closes it | none |
| Audit tier toggle - Key only (12.99) | radio | Set tier to key; hides CSV field in form | n/a | When AuditModal is open (IntakeForm inside modal) | none |
| Audit tier toggle - Key + CSV (20) | radio | Set tier to data; shows CSV field and makes it required | n/a | When AuditModal is open (IntakeForm inside modal) | none |
| Email input field | input | Enter email address; validates on blur; required field; enables submit button when valid along with Stripe key | n/a | When AuditModal is open (IntakeForm) | none |
| Is the Stripe key safe? (details toggle in form) | accordion | Toggle open/closed state of key safety details panel | n/a | When AuditModal is open (IntakeForm), always visible | none |
| Stripe restricted key input field | input | Enter read-only Stripe key (rk_live_ or rk_test_); masked as password; validates pattern and enables submit when valid; drives submitLabel text (test vs live pricing) | n/a | When AuditModal is open (IntakeForm) | none |
| How to create a read-only key (30 sec) (details toggle in form) | accordion | Toggle open/closed state of key creation instructions panel | n/a | When AuditModal is open (IntakeForm), always visible | none |
| Stripe Create restricted key (external link in form help) | link | Open Stripe dashboard to create restricted key page | https://dashboard.stripe.com/apikeys/create?name=Driftcheck%20Audit | When AuditModal is open, inside How to create a read-only key accordion panel | none |
| CSV file input / dropzone | file | Drag-and-drop or click to browse and attach CSV; triggers column mapping flow if headers are non-canonical | n/a | When AuditModal is open AND tier=data (key+CSV audit); dropzone shows chosen state after file attached | Low - file validation errors (type, size) clear previous upload and show error message |
| Change CSV (file picker label) | button | Click to open file picker and select a different CSV | n/a | When tier=data AND CSV file is already attached (in chosen state) | none |
| Remove CSV | button | Clear attached CSV file; removes from input and resets mapping state | n/a | When tier=data AND CSV file is already attached (in chosen state) | none |
| Column mapping dropdowns (IntakeMappingTable) | dropdown | For each CSV column, select canonical field it maps to; multi-select with AI suggestions; required fields must all be mapped before submit enabled | n/a | When tier=data AND CSV file is attached AND headers are non-canonical; appears after AI mapping analysis completes (or shows analyzing spinner) | Medium - if AI mapping service is unavailable (503 or network error), user must map manually; if all required fields not mapped, submit is blocked |
| Submit form button (Run audit) | submit | Submit form to /api/audit/presign (presign), then encrypt & upload CSV if tier=data to signed URL, then POST /api/audit; redirects to /audits/{runId} on success or Stripe Checkout if live key | /audits/{runId} or Stripe Checkout or / | When AuditModal is open; button is disabled until email+key are valid; for tier=data also requires CSV attached and mapping complete; label changes based on key mode (test vs live) and tier | Medium - form has complex validation; payment_canceled notice shown if returning from failed Stripe Checkout; network/crypto failures show error banner |
| Privacy | link | Navigate to privacy page | /privacy | Always visible in footer | none |
| Terms | link | Navigate to terms page | /terms | Always visible in footer | none |

> Complete enumeration of all 48 interactive elements on the Driftcheck landing page, which comprises 5 client-side island components (LeakEstimator, LedgerPanel, FaqAccordion, DetectorCards, ThemeToggle) embedded in a server-rendered page with a modal dialog (AuditModal containing IntakeForm and IntakeMappingTable). Files read: src/app/page.tsx, src/app/audit-modal.tsx, src/app/intake-form.tsx, src/app/intake-mapping-table.tsx, plus all 5 island components. B1 auth bug noted: Sign In link hardcoded in nav despite landing being a server component with access to getCurrentUser(). No B2 or B3 bugs apply to this surface (B2 is /account, B3 is /account monitor UI). Elements include: nav links (home, pricing, signin), theme toggle, leak estimator inputs with count-up animation, ledger panel with live findings + hover pause, detector card links (D1-D10 anchors), 6-item FAQ accordion (first open by default, multi-open), 3 pricing card triggers, modal with 2 tier radios, form with email+key inputs, 2 details toggles, CSV dropzone with drag support, mapping dropdowns, submit button with phase labels. All visibility conditions and render states enumerated; deadEndRisk low except for AI mapping fallback and form validation complexity.

### signin `/signin`

Render states: Initial state: step=email, no error, email input empty, 'Email me a code' + 'Continue with Google' buttons visible · Email submitted: redirects to /signin?step=code&email=X&next=Y · Code entry state: step=code, emailPrefill set, code input focused, 'Verify and Sign In' + '← Use a different email' link visible · Code submission success: /api/auth/google/callback validates and sets dc_session, then redirects to next param (usually /account or /audits/[runId]/) · OTP error state (expired, invalid, locked): step=code with error query param, error message displayed in alert, code input cleared, user can re-enter code or click '← Use a different email' · Google OAuth initiated: user navigates to /api/auth/google/start?next={next} · Google OAuth success: /api/auth/google/callback validates Google tokens, sets dc_session, clears OAuth cookies, redirects to next param · Google OAuth error (denied): redirects to /signin?error=oauth_denied, message 'Google sign-in was canceled' · Google OAuth error (state mismatch): redirects to /signin?error=oauth_state, message 'That Google sign-in didn't verify — please try again' · Google OAuth error (token exchange failed): redirects to /signin?error=oauth_failed, message 'We couldn't finish Google sign-in — try again, or use a code' · Google OAuth unavailable (env vars not set): redirects to /signin?error=oauth_unavailable, message 'Google sign-in isn't available right now — use a code instead' · Already authenticated user: getCurrentUser() returns user object, page.tsx redirects to next param (or default based on sanitizeNext), signin form never rendered · Submit button disabled state: pending=true (via useFormStatus) while action is in flight

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home (wordmark + text logo link) | link | Navigate to homepage | / | Always visible in header | none |
| ← Back to Driftcheck (nav link) | link | Navigate to homepage | / | Always visible in header nav | none |
| Email (text input field) | input | Accept user email address for OTP request | n/a | step === 'email' (initial state or user clicked 'Use a different email') | none |
| Email me a code (submit button) | submit | Submit email to requestOtpAction; redirects to /signin?step=code&email=X&next=Y; OTP generated and sent via email (silent success, always advances to code step regardless of email validity to prevent enumeration) | /signin?step=code&email={email}&next={next} | step === 'email' | User may enter invalid email and not know until code step (by design for security); no feedback on success |
| or (divider text) | form | Visual separator between email and Google paths | n/a | step === 'email' AND googleConfigured === true | none |
| Continue with Google (button link) | link | Initiate Google OAuth; navigates to /api/auth/google/start?next={next}; sets dc_oauth_state, dc_oauth_verifier, dc_oauth_next cookies; 302 redirects to Google's authorization endpoint | /api/auth/google/start?next={next} | step === 'email' AND googleConfigured === true | If GOOGLE_CLIENT_ID/SECRET env vars are not set or invalid, user is redirected to /signin?error=oauth_unavailable (shown as 'Google sign-in isn't available right now — use a code instead'); if user denies Google permissions, redirects to /signin?error=oauth_denied (shown as 'Google sign-in was canceled'); if state/PKCE validation fails, redirects to /signin?error=oauth_state (shown as 'That Google sign-in didn't verify — please try again'); if token exchange fails, redirects to /signin?error=oauth_failed (shown as 'We couldn't finish Google sign-in — try again, or use a code') |
| Enter your code (text input field) | input | Accept 6-digit numeric OTP code from email | n/a | step === 'code' | none |
| Verify and Sign In (submit button) | submit | Submit code to verifyOtpAction; validates OTP against email and rate limits; on success: sets dc_session cookie and redirects to `next` param; on failure: redirects to /signin?step=code&error={errorKind} | On success: {next} (passed via hidden input); on failure: /signin?step=code&email={email}&next={next}&error={errorKind} | step === 'code' | Code expiration (10 min): redirects to /signin?step=code&error=otp_expired with message 'That code expired — request a new one'; Code mismatch (up to N retries): redirects to /signin?step=code&error=otp_invalid with message 'That code didn't match — try again'; Rate limit exceeded after N attempts: redirects to /signin?step=code&error=otp_locked with message 'Too many tries — request a fresh code' |
| ← Use a different email (link) | link | Reset to email entry step; clears code input, preserves email param in URL | /signin?email={emailPrefill}&next={next} | step === 'code' | none |
| [ERROR ALERT] (alert div) | form | Display error message from ERROR_COPY based on error query param | n/a | error query param is set AND error key exists in ERROR_COPY map (oauth_state, oauth_denied, oauth_failed, oauth_unavailable, otp_invalid, otp_expired, otp_locked) | User sees error but cannot clear it without navigating away or changing step |

> This signin surface is a passwordless, two-factor authentication flow. The page is server-rendered (RSC) at src/app/signin/page.tsx and accepts query params: next (sanitized redirect target), email (prefilled for code step), step (email|code), and error (from ERROR_COPY map). The SignInForm is a client island that manages the two-step flow (email -> code) using Server Actions. Both Server Actions (requestOtpAction, verifyOtpAction) wrap fallible calls in try/catch and resolve redirects OUTSIDE the try to avoid swallowing NEXT_REDIRECT exceptions. The 'Continue with Google' link initiates a full-page navigation (not a fetch) to /api/auth/google/start, which sets three HttpOnly cookies (dc_oauth_state, dc_oauth_verifier, dc_oauth_next) and 302s to Google's authorization URL. The callback route /api/auth/google/callback validates the state (timing-safe comparison), exchanges the code via PKCE, verifies the id_token, resolves the email to a userId, and either sets dc_session + redirects to next, or clears the OAuth cookies and redirects to /signin?error=... on failure. All redirect destinations are sanitized via sanitizeNext() to prevent open redirect. The submit button uses useFormStatus to disable itself during form submission; this is critical because the two-step flow would otherwise lock the verify button in disabled state (useFormStatus resets after each action + redirect, whereas a useState flag would survive the soft nav and deadlock). Pre-authenticated users are bounced to next via redirect() in the page component, never seeing the form."

### account-page `/account`

Render states: no-workspace: unauthenticated user bounced to /signin?next=/account with optional ?email= hint (page.tsx redirects before AccountView renders) · starting-up: webhook still propagating (NoWorkspaceError), shows 'Your trial is starting…' message with refresh prompt (account-page.tsx lines 100-125) · welcome-banner: subscription just created (?welcome=1), shows 'Trial started. X days, $Y/mo after' notice (account-view.tsx:165-169) · reuploaded-banner: CSV just uploaded (?reuploaded=1), shows 'CSV uploaded. The next nightly scan will use it' notice (account-view.tsx:171-175) · error-banner: query param ?error=<code> present, renders ERROR_COPY mapping with specific message (account-view.tsx:176-180) · stub-account-warning: isStub=true AND sub exists, shows 'subscription active but monitor has nothing to scan' alert with account-merge guidance (account-view.tsx:182-195) · subscription-active: sub !== null AND sub.status === 'active' with no cancelAtPeriodEnd, shows green 'Active subscription' dot + manage billing button (account-view.tsx:37-38, 224-227) · subscription-trialing: sub !== null AND sub.status === 'trialing', shows accent-tone 'Trial active' dot + manage billing button (account-view.tsx:39-40, 224-227) · subscription-past-due: sub !== null AND sub.status === 'past_due', shows red 'Payment past due' dot + manage billing button (account-view.tsx:41-42, 224-227) · subscription-unpaid: sub !== null AND sub.status === 'unpaid', shows red 'Subscription unpaid' dot + manage billing button (account-view.tsx:43-44, 224-227) · subscription-canceled: sub !== null AND sub.status === 'canceled', shows muted 'Subscription canceled' dot (no manage button) (account-view.tsx:45-46) · subscription-incomplete: sub !== null AND (sub.status === 'incomplete' or 'incomplete_expired'), shows muted 'Subscription incomplete' dot (account-view.tsx:47-49) · subscription-paused: sub !== null AND sub.status === 'paused', shows muted 'Subscription paused' dot (account-view.tsx:50-51) · subscription-canceling: sub !== null AND sub.cancelAtPeriodEnd === true, shows muted 'Canceling at period end' dot (account-view.tsx:34-35) · subscription-pending: sub === null (webhook race), shows 'Setting up your subscription…' + manage billing hidden (account-view.tsx:33, 213-229) · audit-armed: snapshot.hasAudit === true, shows 'Next scan' with armed dot + time + last-run link (account-view.tsx:234-249) · audit-idle: snapshot.hasAudit === false, shows 'Not armed' + 'Run your first audit to start the monitor' text + homepage link (account-view.tsx:250-259) · csv-reupload-shown: snapshot.hasAudit === true AND isStub === false, renders file input + form button (account-view.tsx:288-354) · csv-reupload-hidden: snapshot.hasAudit === false OR isStub === true, form completely absent (account-view.tsx:370 null) · findings-listed: findings.length > 0, renders 'Top findings' section with 1-5 findings (account-view.tsx:374-395) · findings-absent: findings.length === 0, section does not render (account-view.tsx:395 null) · audit-history-shown: snapshot.auditHistory.length > 0, renders 'Audit history' table with date/findings/risk/report link per row (account-view.tsx:398-447) · audit-history-absent: snapshot.auditHistory.length === 0, section does not render (account-view.tsx:447 null) · sandbox-mode: isSandbox === true, shows 'Sandbox' notice + 5 state-toggle links + disabled sign-out button + disabled CSV form elements (account-view.tsx:150-163, 111-141, 308-317) · production-mode: isSandbox === false (default), all forms and buttons are functional server actions (account-view.tsx:324-354, 127-141, 223-227)

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home (logo/wordmark) | link | navigates to homepage | / | always | none |
| Signed-in email (text label) | button | displays current user email; non-interactive display element | n/a | always | none |
| Sign Out | submit | clears session cookie via signOutAction, redirects to / | / | always (disabled with opacity=0.5 on sandbox) | logs user out of the account, requires re-authentication to return |
| Manage billing → | submit | invokes openCustomerPortalAction to create Stripe Billing Portal session; redirects to hosted Stripe portal URL | Stripe Billing Portal (external) | subscription exists (sub !== null); hidden when sub == null (webhook propagating) | none; users return via back button or manual navigation |
| Latest run: open report ↗ | link | navigates to the most recent completed audit run report | /audits/{latestAuditRunId} | snapshot.hasAudit === true AND snapshot.latestAuditRunId !== null | none |
| Re-upload your CSV (file input) | file | accepts .csv file selection for re-upload; input marked required in production | n/a (staging only) | snapshot.hasAudit === true AND isStub === false; disabled on sandbox | none |
| Stage for next scan | submit | invokes reuploadCsvAction via form: encrypts CSV, uploads to storage, inserts audits row, redirects with ?reuploaded=1 or ?error=<code> | /account (on success with ?reuploaded=1) or /account?error=<code> (on failure: csv_missing, csv_too_large, csv_malformed, reupload_failed, not_configured, need_stripe_key) | snapshot.hasAudit === true AND isStub === false; disabled on sandbox | none; errors redirect back to /account with visible error message |
| homepage (link in monitor section text) | link | navigates to homepage to start first audit | / | snapshot.hasAudit === false (renders as 'Run your first audit to start the monitor') | none |
| open report ↗ (in audit history) | link | navigates to audit run report | /audits/{r.id} (for each history row) | snapshot.auditHistory.length > 0; one link per audit row | none |
| trialing (sandbox state link) | link | re-renders sandbox with subscription state=trialing | /account/sandbox?state=trialing | isSandbox === true (localhost only, gated on DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1) | none; dev-only feature |
| active (sandbox state link) | link | re-renders sandbox with subscription state=active | /account/sandbox?state=active | isSandbox === true | none; dev-only feature |
| past_due (sandbox state link) | link | re-renders sandbox with subscription state=past_due | /account/sandbox?state=past_due | isSandbox === true | none; dev-only feature |
| canceling (sandbox state link) | link | re-renders sandbox with subscription state=canceling | /account/sandbox?state=canceling | isSandbox === true | none; dev-only feature |
| clean (sandbox state link) | link | re-renders sandbox with subscription state=clean (no subscription) | /account/sandbox?state=clean | isSandbox === true | none; dev-only feature |
| support email link (in error notices) | link | opens mailto: to support email | mailto:support@driftcheck.io (or configured SUPPORT_EMAIL) | errorMsg or isStub warnings render; conditional on specific error states | none; user can close and return |

> CRITICAL BUGS NOTED (from brief): B1 - landing nav hardcodes 'Sign In' link, never checks auth for 'Account' link. B2 - /account offers no 'run audit' button, only text link to homepage. B3 - monitor UI section always renders even when sub == null (should hide when monitoring not set up). STRUCTURAL: The page is gated by page.tsx auth check (lines 72-80); unauthenticated users redirect to /signin before AccountView renders. The no-workspace short-circuit (lines 86-125) catches webhook-propagation race and returns a simple 'starting…' splash, not via AccountView. AccountView receives: user email, snapshot (workspace + subscription + audit + findings + history), three boolean flags (welcome, reuploaded, errorMsg), isStub status, and optional isSandbox for localhost preview. All state changes route back to /account with query params (?welcome=1, ?reuploaded=1, ?error=<code>) that are read by page.tsx and passed to AccountView. The 'Manage billing' button only renders when sub !== null (line 213); when sub is null due to webhook lag, neither button nor portal link is offered. CSV form (file input + submit button) only renders when hasAudit && !isStub (line 288); otherwise no upload affordance exists. Error notices are mapped from ERROR_COPY (page.tsx:39-57); each error code redirects back with that param. Findings list is sorted by severity DESC then createdAt DESC (account-data.ts:215-224). Audit history shows only 'completed' runs, newest first; pending/running/failed runs excluded (account-data.ts:229-231). The sandbox route (/account/sandbox) is dev-only, gated on env var DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1 (sandbox/page.tsx:73-75), and renders AccountView with isSandbox=true to disable all server actions. No client-side interactivity or theme toggles are rendered on /account itself (those exist on the landing page).

### account-view `/account`

Render states: no-auth (redirects to /signin with next=/account and optional email hint) · no-workspace (noWorkspace=true): shows 'Your trial is starting...' loading state instead of AccountView · sandbox-preview (isSandbox=true): renders all UI but with disabled sign-out button, disabled CSV upload, disabled submit button, disabled manage-billing button. Sandbox notice strip with state links shown · welcome (searchParams.welcome='1'): shows trial welcome notice at top · reuploaded (searchParams.reuploaded='1'): shows CSV upload success notice at top · error (searchParams.error=<code>): shows error notice at top (one of: portal_unavailable, no_workspace, need_stripe_key, csv_missing, csv_too_large, csv_malformed, reupload_failed, not_configured, session_redeem_failed, webhook_pending) · subscription-pending (sub=null): headline='Setting up your subscription...', tone=muted, detail text='Stripe hasn\'t finished propagating...', manage-billing button hidden · subscription-trialing (sub.status='trialing'): headline='Trial active.', tone=accent · subscription-active (sub.status='active'): headline='Active subscription.', tone=good · subscription-past-due (sub.status='past_due'): headline='Payment past due.', tone=critical · subscription-unpaid (sub.status='unpaid'): headline='Subscription unpaid.', tone=critical · subscription-canceled (sub.status='canceled'): headline='Subscription canceled.', tone=muted · subscription-incomplete (sub.status='incomplete' or 'incomplete_expired'): headline='Subscription incomplete.', tone=muted · subscription-paused (sub.status='paused'): headline='Subscription paused.', tone=muted · subscription-cancel-at-period-end (sub.cancelAtPeriodEnd=true): headline='Canceling at period end.', tone=muted · monitor-armed (snapshot.hasAudit=true): shows 'Re-upload your CSV' section, latest run link, next scan info with last completed job detail or 'Nightly check · 06:00 UTC' · monitor-not-armed (snapshot.hasAudit=false): shows 'Not armed' in next-scan section, 'Run your first audit to start the monitor' message. CSV reupload section hidden · stub-workspace (isStub=true, sub exists): shows alert 'monitor has nothing to scan' with email/homepage links. CSV reupload section hidden (gated by !isStub) · has-findings (findings.length > 0): 'Top findings' section renders with up to 5 findings · no-findings (findings.length === 0): 'Top findings' section hidden · has-audit-history (snapshot.auditHistory.length > 0): 'Audit history' section renders with completed audit runs list · no-audit-history (snapshot.auditHistory.length === 0): 'Audit history' section hidden · monitor-job-completed (job.status='completed'): shows 'Last scan <date>' with findings count in scan subline · monitor-job-not-completed (no completed job or job.status != 'completed'): shows 'Nightly check · 06:00 UTC' in scan subline · trial-ending (sub.status='trialing' and sub.trialEnd): renders 'Trial ends <date>. After that, $Y/mo...' · cancel-at-period-end (sub.cancelAtPeriodEnd=true and sub.currentPeriodEnd): renders 'Access ends <date>. No further charges.' · active-billing (sub.currentPeriodEnd): renders 'Next bill: <date> — $Y.' · no-current-period (no sub.currentPeriodEnd): renders '$Y/mo. Cancel any time from the billing portal.'

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home | link | navigate to homepage | / | always (header wordmark) | none |
| Signed-in email | button | read-only display of user email | n/a | always (nav item) | none |
| Sign Out | submit | clears session cookie and redirects to / | / | when isSandbox=false (production mode). When isSandbox=true, button is disabled with 50% opacity | none |
| trialing | link | navigate to sandbox preview with trialing subscription state | /account/sandbox?state=trialing | when isSandbox=true (sandbox preview mode only) | none |
| active | link | navigate to sandbox preview with active subscription state | /account/sandbox?state=active | when isSandbox=true (sandbox preview mode only) | none |
| past_due | link | navigate to sandbox preview with past_due subscription state | /account/sandbox?state=past_due | when isSandbox=true (sandbox preview mode only) | none |
| canceling | link | navigate to sandbox preview with canceling subscription state | /account/sandbox?state=canceling | when isSandbox=true (sandbox preview mode only) | none |
| clean | link | navigate to sandbox preview with clean (no findings) state | /account/sandbox?state=clean | when isSandbox=true (sandbox preview mode only) | none |
| Trial started. X days, $Y/mo after. No card required until day X. | button | read-only notice display | n/a | when welcome=true (searchParams.welcome==='1') | none |
| CSV uploaded. The next nightly scan (06:00 UTC) will use it. | button | read-only notice display | n/a | when reuploaded=true (searchParams.reuploaded==='1') | none |
| Error message (varies by errorMsg code) | button | read-only error notice display | n/a | when errorMsg is defined (searchParams.error exists and maps to ERROR_COPY) | none |
| Your subscription is active, but the monitor has nothing to scan. ... Email support or run a fresh audit. | button | read-only alert notice with embedded links | n/a (includes link to SUPPORT_EMAIL and link to /) | when isStub=true AND sub exists (workspace.stripeKeyEncrypted is falsy but subscription exists) | none |
| SUPPORT_EMAIL mailto link | link | open email client to support email | mailto:SUPPORT_EMAIL | when isStub=true AND sub exists (in the stub alert notice) | none |
| the homepage (link in stub alert) | link | navigate to homepage | / | when isStub=true AND sub exists (in the stub alert notice) | none |
| Manage billing → | submit | opens Stripe Customer Portal for subscription management (openCustomerPortalAction) | Stripe billing portal URL (external) | when sub exists (snapshot.subscription is not null). Disabled with no action when isSandbox=true | can redirect to /account?error=portal_unavailable if subscription lookup fails or customerId is null |
| Latest run: open report ↗ | link | navigate to audit results page | /audits/{snapshot.latestAuditRunId} | when snapshot.hasAudit=true AND snapshot.latestAuditRunId is not null | none |
| Re-upload your CSV | file | file input for CSV re-upload | n/a (accepts .csv files) | when snapshot.hasAudit=true AND isStub=false. Disabled when isSandbox=true | none |
| Stage for next scan | submit | submits CSV reupload form (reuploadCsvAction). Disabled when isSandbox=true | redirects to /account?reuploaded=1 on success, or /account?error=<code> on failure | when snapshot.hasAudit=true AND isStub=false. Disabled button when isSandbox=true | can fail with errors: csv_missing, csv_too_large, csv_malformed, reupload_failed, not_configured, need_stripe_key, no_workspace |
| homepage (link in monitor section text) | link | navigate to homepage | / | when snapshot.hasAudit=false (monitor not armed). In the 'Run your first audit' subtext | none |
| open report ↗ (audit history) | link | navigate to audit results page | /audits/{auditRun.id} | when snapshot.auditHistory.length > 0. One link per completed audit in history list | none |

> CRITICAL ISSUE (B3): The Monitor status section (headline 'Continuous monitor', next-scan status) is always rendered on the page regardless of whether subscription exists (sub==null). When sub==null, the headline says 'Setting up your subscription...' but the entire section still occupies the page. According to the product spec, if monitoring is not set up (sub==null), this UI should be completely hidden. The CSV reupload section is correctly gated behind snapshot.hasAudit && !isStub, but the monitor status section lacks this gate.

MISSING ACTION (B2): The account-view.tsx offers no direct button to 'run an audit' or 'start an audit' from within /account itself — only text links pointing to the homepage (/). A signed-in user currently cannot initiate an audit from their account page; they must navigate to / (either via wordmark, homepage link in monitor text, or homepage link in stub alert) and use the audit modal there.

KEY CONDITIONAL RENDERING:
- CSV reupload form requires: snapshot.hasAudit=true AND isStub=false
- Manage billing button requires: sub exists (null-check on snapshot.subscription)
- Latest run link requires: snapshot.hasAudit AND snapshot.latestAuditRunId is not null
- Monitor section always renders (ISSUE B3)
- Top findings section only renders if findings.length > 0
- Audit history section only renders if auditHistory.length > 0
- Stub alert only renders if isStub=true AND sub exists (workspace paid before audit)

ERROR PATHS from actions.ts:
- openCustomerPortalAction can redirect to: /account?error=portal_unavailable (if customerId null or Stripe fails)
- reuploadCsvAction can redirect to: /account?error={csv_missing|csv_too_large|csv_malformed|reupload_failed|not_configured|need_stripe_key|no_workspace}
- signOutAction redirects to: / (no error path)

SANDBOX MODE (isSandbox=true) disables all interactive elements: sign-out button, CSV file input, submit button, manage-billing button. Sandbox notice strip displays with links to different state previews.

### account-sandbox `/account/sandbox`

Render states: sandbox-trialing · sandbox-active · sandbox-past_due · sandbox-canceling · sandbox-clean · sandbox-with-findings · sandbox-without-findings · sandbox-with-audit-history · sandbox-without-audit-history · sandbox-has-audit · sandbox-no-audit · sandbox-is-stub

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home (wordmark) | link | Navigate to home page | / | Always | none |
| Signed-in email | button | Display (non-interactive) | n/a | Always | none |
| Sign Out | submit | Sign out user and redirect | Executes signOutAction server action | Always (disabled in sandbox mode) | none |
| trialing | link | Switch sandbox state to trialing | /account/sandbox?state=trialing | isSandbox === true | none |
| active | link | Switch sandbox state to active | /account/sandbox?state=active | isSandbox === true | none |
| past_due | link | Switch sandbox state to past_due | /account/sandbox?state=past_due | isSandbox === true | none |
| canceling | link | Switch sandbox state to canceling | /account/sandbox?state=canceling | isSandbox === true | none |
| clean | link | Switch sandbox state to clean (no subscription) | /account/sandbox?state=clean | isSandbox === true | none |
| Trial started. [X] days, $[Y]/mo after. No card required until day [X]. | button | Display status message (non-interactive) | n/a | welcome === true (only on trialing state) | none |
| CSV uploaded. The next nightly scan (06:00 UTC) will use it. | button | Display status message (non-interactive) | n/a | reuploaded === true | none |
| [Error message] | button | Display error alert (non-interactive) | n/a | errorMsg !== undefined && errorMsg !== null | none |
| Your subscription is active, but the monitor has nothing to scan. This happens when the email used at Stripe Checkout differs from the one on your audit. Email [support email] and we'll merge the accounts. Or run a fresh audit at the homepage using the email [email]. | button | Display error with internal link and email link (non-interactive alert) | / (link to homepage), mailto:[SUPPORT_EMAIL] (link to email) | isStub === true AND sub !== null | none |
| the homepage | link | Navigate to home page | / | isStub === true AND sub !== null | none |
| [support email] | link | Open email client to send support email | mailto:[SUPPORT_EMAIL] | isStub === true AND sub !== null | none |
| Manage billing → | submit | Open customer portal for billing management | Executes openCustomerPortalAction server action | sub !== null (disabled in sandbox mode) | none |
| Latest run: open report ↗ | link | Navigate to latest audit report | /audits/[latestAuditRunId] | snapshot.hasAudit === true AND snapshot.latestAuditRunId !== null | none |
| Re-upload your CSV | file | Select CSV file to upload | Form submission (reuploadCsvAction) | snapshot.hasAudit === true AND isStub === false (disabled in sandbox mode) | none |
| Stage for next scan → | submit | Submit CSV file for next scan | Executes reuploadCsvAction server action | snapshot.hasAudit === true AND isStub === false (disabled in sandbox mode) | User can submit empty file if file input is not validated on client |
| homepage | link | Navigate to home page | / | snapshot.hasAudit === false | none |
| open report ↗ | link | Navigate to audit report | /audits/[auditRunId] | snapshot.auditHistory.length > 0 (one per audit history row) | none |

> The /account/sandbox page is a localhost-only preview gated by DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1. It renders the exact AccountView component used by /account but with synthesized mock data controlled by ?state= query params (trialing, active, past_due, canceling, clean) and optional ?source=mock for fully-hardcoded data.

KEY STATE BRANCHES:
1. Sandbox state selector: visible only when isSandbox=true, allows switching between 5 subscription states
2. Welcome notice: "Trial started..." appears only when welcome=true (corresponds to state=trialing)
3. Reupload notice: "CSV uploaded..." appears when reuploaded=true
4. Error alerts: appear when errorMsg is defined or when isStub=true AND sub exists
5. Monitor UI: The "Continuous monitor" statement + "Manage billing" button appear only when sub !== null. When sub=null (clean state), the headline shows "Setting up your subscription..."
6. CSV reupload section: Appears only when snapshot.hasAudit=true AND isStub=false. In sandbox mode, all buttons/inputs are disabled.
7. Findings section: Renders only if snapshot.topFindings.length > 0
8. Audit history section: Renders only if snapshot.auditHistory.length > 0

IN SANDBOX MODE:
- Sign Out button is disabled (non-functional)
- Manage Billing button is disabled (non-functional)
- CSV file input is disabled (non-functional)
- Stage for next scan button is disabled (non-functional)
- All server actions (signOutAction, openCustomerPortalAction, reuploadCsvAction) are replaced with disabled buttons

BUG CONTEXT (B3 - MONITOR UI SHOWN WHEN NO MONITOR):
The monitor UI section (lines 197-261 in account-view.tsx) renders unconditionally regardless of subscription status. The headline changes based on sub status, but the entire section with "Continuous monitor" eyebrow and "Manage billing" button is visible even when sub=null. This matches the reported bug that the UI shows even when there's no active subscription.

### upgrade pricing + trial checkout page `/upgrade`

Render states: initial state: form rendered with email input (prefilled if audit_run + email present), submit button, no error · error state: red alert banner shown for one of: invalid_email, billing_unconfigured, checkout_failed; email input displayed; submit button active · canceled state: status notice shown 'Checkout canceled — nothing was charged. Pick up where you left off below.'; form redisplayed below with input + submit

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home | link | navigates to homepage | / | always | none |
| ← Back to the audit | link | navigates back to audit results | / | always | none |
| Email input field | input | accepts and validates email address | n/a | always; readOnly when auditRunId is present and email is prefilled | none |
| Start the 14-day trial | submit | submits form to createCheckoutAction Server Action, validates email shape, retrieves audit owner's email server-side (audit_run UUID is source of truth), calls Stripe checkout session creation, redirects to Stripe-hosted Checkout URL or back to /upgrade with error code | Stripe Checkout URL (on success) OR /upgrade?audit_run={id}&error={code} (on validation failure) OR / (on missing/invalid audit_run) | always | form submission fails and redirects to /upgrade with error banner if: email shape invalid; audit_run missing, malformed UUID, or not found in DB; Stripe billing not configured; Stripe API call fails |

> Page-level gate: /upgrade is reachable only via audit-completion CTA with UUIDv4 audit_run query param. Cold visitors without audit_run (or with malformed UUID) are redirected to / with query params ?from=upgrade&reason=no_audit BEFORE the page renders (via redirect() in page.tsx line 78). Dev escape: DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE=1 env var bypasses the page-level gate for layout preview, but form submission is still gated server-side. Email input is readOnly when both auditRunId and emailPrefill are present (lines 217-218) — purely UX hint, Server Action ignores submitted email and uses audit_run owner's DB email (lines 79-101). Form posts to createCheckoutAction (./actions.ts) which: (1) validates auditRunId UUID format; (2) fetches audit owner email from DB (if lookup fails, redirects to / with reason=invalid_audit); (3) validates email shape (if fails, redirects to /upgrade?audit_run={id}&error=invalid_email); (4) gets Stripe PRICE_ID_MONTHLY from env (if missing, redirects to /upgrade?audit_run={id}&error=billing_unconfigured); (5) calls Stripe createCheckoutSession (if fails, redirects to /upgrade?audit_run={id}&error=checkout_failed); (6) redirects to Stripe URL (success) or error page. SearchParams: email (prefill), audit_run (UUID), canceled=1 (Stripe callback), error (error code). No interactive elements other than nav links, form input, and submit button. No footer. No toggles, accordions, dropzones, radios. Sections §01, §02, §03 are informational only (no clickables). Page is force-dynamic to prevent stale form state caching."

### audit-results `/audits/[runId]`

Render states: loading: Initial page load, waiting for first API poll. Shows ScanProgress with phase='pending' · error: Network/status error during poll. Shows ScanProgress with phase='pending' and error message banner · not_found: API returned 404 for the runId. Shows 'Audit not found' message with link to run new audit · pending: Audit queued but not yet running. Shows ScanProgress with phase='pending' and staged loading screen · running: Audit actively scanning Stripe. Shows ScanProgress with phase='running' and animated stage progress · compiling: Audit scan completed, PDF is being generated. Shows ScanProgress with phase='compiling' · completed_no_findings: Audit completed successfully with zero findings. Shows 'No silent leaks found' message and CTA row · completed_with_findings: Audit completed successfully with findings. Shows full dashboard with severity donut, KPI strip, detector bars, top findings cards, and CTA row · failed: Audit scan encountered an error and stopped. Shows 'The scan didn't complete' message with error detail and 'Try again' link · rerunNotice_paid_pending: Audit completed, user paid for rerun via Stripe. Info banner: 'Payment received — your audit is running now' · rerunNotice_paid_canceled: Audit checkout abandoned without charge. Info banner: 'Payment canceled — nothing was charged' · rerunNotice_canceled: Rerun checkout canceled. Info banner: 'Re-run checkout canceled — nothing was charged' · rerunNotice_no_key: Rerun not possible, no Stripe key on file. Alert banner: 'We no longer have a Stripe key on file for this audit' · rerunNotice_billing_unconfigured: Rerun billing not configured. Alert banner: 'Re-run billing isn't configured on this environment' · rerunNotice_checkout_failed: Stripe connection failed. Alert banner: 'We couldn't reach Stripe to start the re-run' · rerunNotice_invalid_email: Email on audit is malformed. Alert banner: 'The email on this audit looks malformed' · pdf_rendering: PDF is still being rendered. CTA section shows spinner and 'Rendering your PDF…' instead of download button · report_null_but_completed: Audit status is completed but report block hasn't arrived yet. Shows ScanProgress with phase='compiling' (transient state)

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home (wordmark) | link | Navigate to home | / | Always visible in header | none |
| Run another audit | link | Navigate to home to start a new audit | / | Always visible in header nav | none |
| Dismiss | button | Close the rerun notice banner | n/a | When rerunNotice is set (rerun_error, rerun_canceled, paid_canceled, or paid_pending query param) AND not yet dismissed | none |
| run a new audit | link | Navigate to home | / | When audit is not found (404 from API) | none |
| Try again | link | Navigate to home to start a new audit | / | When audit scan failed (status === 'failed') | none |
| Download the full PDF | link | Download the audit PDF report | /api/audit-runs/{runId}/pdf | When audit is completed AND hasPdf === true AND pdfDownloadUrl is available | none |
| Start nightly monitoring — ${MONITOR_PRICE_USD}/mo | link | Navigate to upgrade page with audit_run param | /upgrade?audit_run={runId} | Always visible in CTA row when report is completed (regardless of findings count) | none |
| Partial errors details | accordion | Expand/collapse section showing unavailable inputs during scan | n/a | When snapshot.partialErrors is non-empty array AND report is completed | none |

> CHROME ELEMENTS: Header contains wordmark link (to /) and 'Run another audit' link (to /). Footer is not rendered on this page — the main content is the AuditStatus client island which polls /api/audit-runs/{runId} every 5 seconds until completion or failure. QUERY PARAMS: rerun_error, rerun_canceled, paid_canceled, paid_pending trigger RerunNotice banner with contextual alert/info styling. SEARCH PARAMS → RERUN NOTICE MAPPING: (1) paid_pending=1 → 'paid_pending' code → info banner; (2) paid_canceled=1 → 'paid_canceled' code → info banner; (3) rerun_canceled=1 → 'canceled' code → info banner; (4) rerun_error='{message}' → first 32 chars → alert banner. CONDITIONAL SECTIONS: (1) Zero findings render 'No silent leaks found' message instead of full report dashboard. (2) PDF download only shows if snapshot.hasPdf === true AND pdfDownloadUrl is not null. (3) Detector bars section hidden if report.perDetector.length === 0. (4) Top findings cards hidden if report.topFindings.length === 0. (5) Partial errors accordion hidden if partialErrors is null or empty. (6) 'Also sent to your inbox' footer text shows only if snapshot.emailedToUserAt !== null. POLLING BEHAVIOR: Client-side AuditStatus effect stops polling when: (a) kind='not_found', or (b) kind='ok' AND status='failed', or (c) kind='ok' AND status='completed' AND hasPdf=true AND pdfDownloadUrl is set. MONITORING LINK: The 'Start nightly monitoring' button on completed audits unconditionally links to /upgrade?audit_run={runId} regardless of whether the user has a subscription or not (no pre-check). NO THEME TOGGLE on this surface (unlike landing page or /detectors). NO FOOTER on this surface."

### audit-expired `/audits/expired`

Render states: initial-load: expired link page with message explaining 7-day signed-URL window

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home | link | Navigate to home page | / (BRAND_URL) | Page loaded, in header wordmark area | none |
| Run another audit | link | Navigate to home page to run a new audit | / (BRAND_URL) | Page loaded, in header nav__actions | none |
| Run a new audit with arrow | link | Navigate to home page to start audit workflow | / (BRAND_URL) | Page loaded, in main dc-statement__cta-row button area | none |

> This is a static, force-static page with no dynamic data fetching, no auth checks, no forms, no inputs, no toggles, no accordions, no file uploads, no radios. The page is a pure error/info surface shown when users click an expired audit PDF download link after the 7-day signed-URL window. Three interactive elements exist, all of which are links pointing to BRAND_URL (home page "/"). The page does not check auth state, does not render different UI based on user status, and always shows the same "link expired" message. No dead-end risks exist — both navigation paths lead to the home page where users can re-run an audit. The do-document meta area (line 16-19) is not interactive, only display. The visual structure includes a header with wordmark link and nav link, followed by a main section with explanatory copy and a CTA button/link — but all navigation converges on the home page."

### static-pages (/detectors, /privacy, /terms) `/detectors, /privacy, /terms`

Render states: Initial render: all three pages load with default light theme (data-theme=light on html until localStorage check runs pre-paint) · Dark theme active: data-theme=dark on html element after user toggles and localStorage persists choice · /detectors page: renders header with logo/Driftcheck home link, nav with pricing link and theme toggle, detector toc nav with 10 anchors, detector sections, and footer with back link · /privacy page: renders header with logo/Driftcheck home link, nav with 'Start your audit' link and theme toggle (inferred from layout chrome), full privacy policy text content, mailto links to privacy contact, footer with back link and Terms link · /terms page: renders header with logo/Driftcheck home link, nav with 'Start your audit' link and theme toggle (inferred from layout chrome), full terms text content, mailto link to hello contact, footer with back link and Privacy link · Theme toggle icon state: shows moon (☾) glyph when light mode active (click to switch to dark); shows sun (☀) glyph when dark mode active (click to switch to light) — only via CSS display on html[data-theme] attribute, no React state

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| Driftcheck home link | link | Navigate to landing page | / | Always visible in header/logo area on all three pages | none |
| Start your audit | link | Navigate to pricing/hero section on landing page (anchor #pricing) | /#pricing | Always visible in top-right header nav on all three pages | none |
| Theme toggle button | toggle | Toggle between light and dark theme; persists to localStorage with key 'driftcheck-theme' | n/a (DOM attribute data-theme on html element) | Always visible in top-right header nav on /detectors and implied on /privacy and /terms via shared layout chrome | none |
| Detector table of contents links (D1-D10) | link | Jump to detector section by anchor ID | #d1, #d2, #d3, #d4, #d5, #d6, #d7, #d8, #d9, #d10 | Visible only on /detectors page in nav.dc-toc with 10 anchor links, each with detector code and title | none |
| Run my audit | link | Navigate to pricing/hero section on landing page (anchor #pricing) | /#pricing | Visible only on /detectors page at bottom of content after detector reference section | none |
| Back to [BRAND_NAME] (footer) | link | Navigate to landing page | / | Visible in footer on all three pages (/detectors, /privacy, /terms) | none |
| Privacy (footer link from /terms) | link | Navigate to privacy page | /privacy | Visible in footer footer only on /terms page within div.flex.gap-6 | none |
| Terms (footer link from /privacy) | link | Navigate to terms page | /terms | Visible in footer only on /privacy page within div.flex.gap-6 | none |
| privacy@[BRAND_DOMAIN] mailto link | link | Open email client to compose message to privacy contact | mailto:privacy@driftcheck.io | Visible on /privacy page in two locations: Revoking access section (line 109) and Contact section (line 123) | none |
| hello@[BRAND_DOMAIN] mailto link | link | Open email client to compose message to general contact | mailto:hello@driftcheck.io | Visible on /terms page in Contact section (line 113) | none |

> DETECTORS PAGE (/detectors):
- Server component that renders full detector reference documentation (10 detectors, D1–D10)
- Header: logo link to /, nav with 'Start your audit' link to /#pricing and ThemeToggle button
- Main content: detector TOC nav with 10 anchor links (each maps detector code to section id, e.g., 'D1' → #d1)
- 10 detector sections, each with anchor id matching TOC (d1–d10), containing title, what it catches, how it works, inputs, severity, example finding
- CTA section: 'Run my audit' link to /#pricing with explanatory text
- Footer: back link to /, no cross-page links

PRIVACY PAGE (/privacy):
- Server component with static privacy policy content
- Header: logo link to / (inline styled with BRAND_COLOR #3D3D85), nav with 'Start your audit' link to / (inline styled color: var(--dc-muted))
- Main content: privacy policy sections (What we collect, What we don't do, Retention, Revoking access, Contact)
- Two mailto links: privacy@driftcheck.io in Revoking access section and Contact section
- Footer: back link to /, cross-page link to /terms

TERMS PAGE (/terms):
- Server component with static terms of service content
- Header: logo link to / (inline styled with BRAND_COLOR #3D3D85), nav with 'Start your audit' link to / (inline styled color: var(--dc-muted))
- Main content: terms sections (What we provide, What you agree, Methodology and accuracy, Cancellation, Liability, Contact)
- One mailto link: hello@driftcheck.io in Contact section
- Footer: back link to /, cross-page link to /privacy

THEME TOGGLE IMPLEMENTATION:
- Client component (marked 'use client')
- Button element with type='button', onClick handler calls toggle() function
- toggle() reads html[data-theme] attribute, flips between 'light' and 'dark', persists to localStorage['driftcheck-theme']
- No visible state in React — glyph display controlled purely by CSS on html[data-theme] attribute
- Pre-paint script in layout.tsx (head script) runs before hydration to read localStorage and set attribute, preventing flash
- Aria-label: 'Toggle between light and dark theme'

PRIVACY/TERMS PAGES: Both inline-style some link colors (BRAND_COLOR #3D3D85, var(--dc-muted) for 'Start your audit', underline styling for mailto and cross-page footer links). No dynamic state or interactive forms on these pages beyond links.

NO FORMS, INPUTS, FILE PICKERS, DROPZONES, ACCORDIONS, RADIOS, SUBMITS, OR OTHER INTERACTIVE CONTROLS on these three pages beyond navigation links and the theme toggle.

All links are Next.js <Link> components (client-side nav) or <a> elements (mailto, anchors). All content is server-rendered static HTML.

POSSIBLE INCOMPLETE ELEMENT: The /privacy and /terms pages inherit their header navigation from layout.tsx but the theme toggle button is only explicitly rendered in /detectors page. However, the layout.tsx shows ThemeToggle is imported but not used in the root layout — it appears ThemeToggle is ONLY rendered on /detectors. The /privacy and /terms pages' header nav does NOT include the theme toggle (no <ThemeToggle /> in their header), so removing it from the element list for those pages is correct.

### billing-redirects (route API handlers) `src/app/api/billing/{redeem-success,audit-success,rerun-success}/route.ts + src/app/api/auth/google/{start,callback}/route.ts`

Render states: redeem-success: missing session_id → /upgrade · redeem-success: redeemCheckoutSession threw → /account?error=session_redeem_failed (no cookie) · redeem-success: result.kind='ok' + no welcome param → /account (with cookie) · redeem-success: result.kind='ok' + welcome=1 → /account?welcome=1 (with cookie) · redeem-success: result.kind='user_not_found' → /account?error=webhook_pending (no cookie, unreachable) · redeem-success: unknown result.kind → /account?error=session_redeem_failed (no cookie) · audit-success: outcome.kind='fulfilled' → /audits/{runId} · audit-success: outcome.kind='pending' → /audits/{runId}?paid_pending=1 · audit-success: outcome.kind='rejected' with reason → /?from=paid_audit&reason={reason} · rerun-success: outcome.kind='fulfilled' → /audits/{newRunId} · rerun-success: outcome.kind='pending' → /?rerun_pending=1 · rerun-success: outcome.kind='rejected' with reason → /?from=rerun&reason={reason} · google/start: OAuth URL generation success → Google authorize endpoint (3 OAuth cookies set, 10-min TTL) · google/start: env var missing/invalid → /signin?error=oauth_unavailable · google/callback: user clicked deny → /signin?error=oauth_denied (OAuth cookies cleared) · google/callback: code param missing → /signin?error=oauth_state (OAuth cookies cleared) · google/callback: state param missing → /signin?error=oauth_state (OAuth cookies cleared) · google/callback: CSRF state mismatch (timing-safe compare fails) → /signin?error=oauth_state (OAuth cookies cleared) · google/callback: dc_oauth_state cookie missing → /signin?error=oauth_state (OAuth cookies cleared) · google/callback: token exchange failed → /signin?error=oauth_failed (OAuth cookies cleared) · google/callback: id_token verification failed → /signin?error=oauth_failed (OAuth cookies cleared) · google/callback: resolveUserIdByEmail threw → /signin?error=oauth_failed (OAuth cookies cleared) · google/callback: OAuth success + next=/account (default) → /account (with session cookie, OAuth cookies cleared) · google/callback: OAuth success + next={sanitized path} → {sanitized path} (with session cookie, OAuth cookies cleared)

| Element | Kind | Action | Destination | Visible when | Dead-end risk |
|---|---|---|---|---|---|
| redirect to /upgrade | link | 302 redirect (GET request missing session_id param) | /upgrade | redeem-success route: session_id query param is missing or null | User taken to upgrade page even though they completed checkout; must start subscription flow again |
| redirect to /account?error=session_redeem_failed | link | 302 redirect (redeemCheckoutSession threw exception) | /account?error=session_redeem_failed | redeem-success route: redeemCheckoutSession() call threw exception (catch block at line 32-45) | User lands on /account with error flag; session cookie NOT set; user is not authenticated |
| redirect to /account (successful redeem) | link | 302 redirect + setSessionCookie(userId) (successful redemption) | /account | redeem-success route: result.kind === 'ok' AND welcome param is absent or 0 | none |
| redirect to /account?welcome=1 (successful redeem) | link | 302 redirect + setSessionCookie(userId) (successful redemption with welcome flag) | /account?welcome=1 | redeem-success route: result.kind === 'ok' AND welcome=1 query param is present | none |
| redirect to /account?error=webhook_pending | link | 302 redirect (result.kind === 'user_not_found') | /account?error=webhook_pending | redeem-success route: result.kind === 'user_not_found' (structurally unreachable in production per code comment) | Dead end: unreachable in production (upsert always returns user); if occurred, user lands on /account without session cookie with webhook_pending error |
| redirect to /account?error=session_redeem_failed (fallthrough) | link | 302 redirect (unhandled outcome discriminant) | /account?error=session_redeem_failed | redeem-success route: result.kind not 'ok' and not 'user_not_found' (fallthrough at line 63-65) | Catch-all for unexpected redeemCheckoutSession outcomes; user lands on /account without session cookie |
| redirect to /audits/{auditRunId} | link | 302 redirect (audit-success: outcome.kind === 'fulfilled') | /audits/{auditRunId} | audit-success route: processPaidAuditSuccess returns kind='fulfilled' | none |
| redirect to /audits/{auditRunId}?paid_pending=1 | link | 302 redirect (audit-success: outcome.kind === 'pending') | /audits/{auditRunId}?paid_pending=1 | audit-success route: processPaidAuditSuccess returns kind='pending' (payment verified but pipeline fire threw) | User sees audit page with pending flag; webhook backstop will fire pipeline to email PDF, but immediate user sees incomplete state |
| redirect to /?from=paid_audit&reason={reason} | link | 302 redirect (audit-success: outcome.kind === 'rejected') | /?from=paid_audit&reason={reason} | audit-success route: processPaidAuditSuccess returns kind='rejected' (invalid/missing session_id, retrieve failed, not_paid, not_a_paid_audit) | User redirected to landing page with rejection reason flag; no audit started; if paid, user was charged but may not realize without checking email |
| redirect to /audits/{newRunId} | link | 302 redirect (rerun-success: outcome.kind === 'fulfilled') | /audits/{newRunId} | rerun-success route: processRerunSuccess returns kind='fulfilled' | none |
| redirect to /?rerun_pending=1 | link | 302 redirect (rerun-success: outcome.kind === 'pending') | /?rerun_pending=1 | rerun-success route: processRerunSuccess returns kind='pending' (payment verified but run creation/pipeline fire threw) | User sent to landing page; webhook backstop will create run and fire pipeline, but user lands on home with no immediate audit visible |
| redirect to /?from=rerun&reason={reason} | link | 302 redirect (rerun-success: outcome.kind === 'rejected') | /?from=rerun&reason={reason} | rerun-success route: processRerunSuccess returns kind='rejected' (invalid/missing session_id, retrieve failed, not_paid, not_a_rerun) | User redirected to landing page with rejection reason flag; no rerun initiated; if paid, user was charged but may not realize |
| redirect to Google OAuth authorize URL | link | 302 redirect to https://accounts.google.com/... (successful OAuth URL generation + set 3 HttpOnly cookies) | https://accounts.google.com/o/oauth2/v2/auth?... | google/start route: getGoogleProvider succeeds and createAuthorizationURL succeeds; sets dc_oauth_state, dc_oauth_verifier, dc_oauth_next cookies (10-min TTL, httpOnly, sameSite=lax) | none (standard OAuth flow) |
| redirect to /signin?error=oauth_unavailable | link | 302 redirect (auth start: GOOGLE_CLIENT_ID or GOOGLE_SECRET unset/invalid) | /signin?error=oauth_unavailable | google/start route: getGoogleProvider or createAuthorizationURL throws (env var missing/invalid at line 34-51) | User bounced back to signin with oauth_unavailable error; OAuth flow not available (env misconfiguration); other signin methods may still work |
| redirect to /signin?error=oauth_denied | link | 302 redirect + clear 3 OAuth cookies (callback: user denied Google OAuth consent) | /signin?error=oauth_denied | google/callback route: url.searchParams.get('error') is truthy (user clicked 'deny' on Google consent screen) | User bounced back to signin; OAuth flow abandoned; no session created |
| redirect to /signin?error=oauth_state | link | 302 redirect + clear 3 OAuth cookies (callback: CSRF state mismatch or missing code/state) | /signin?error=oauth_state | google/callback route: missing code param OR missing state param OR missing dc_oauth_state cookie OR state != cookieState (timing-safe compare) at line 49-54 | CSRF attack detected or cookie lost; user bounced to signin; potential security issue (attacker sent user to callback with spoofed state) |
| redirect to /signin?error=oauth_failed | link | 302 redirect + clear 3 OAuth cookies (callback: exception during token exchange or id_token validation) | /signin?error=oauth_failed | google/callback route: validateAuthorizationCode threw OR verifyGoogleIdToken threw OR resolveUserIdByEmail threw at line 57-73 | OAuth flow failed; user bounced back; causes: invalid code, id_token verification failed, DB error during user resolution |
| redirect to {next} with session cookie | link | 302 redirect + buildSessionCookie(userId) + clear 3 OAuth cookies (callback: successful OAuth) | {next} (sanitized next= param, defaults to /account if invalid) | google/callback route: state match succeeds AND validateAuthorizationCode succeeds AND verifyGoogleIdToken succeeds AND resolveUserIdByEmail succeeds at line 57-66 | none (successful auth path); next param sanitized by sanitizeNext() to prevent open redirect (only root-relative paths allowed, /signin and auth routes blocked) |

> BILLING REDIRECTS MAPPING - 5 API route handlers with 23 distinct redirect branches

SURFACE: Stripe checkout success_url landing pages + Google OAuth flow (client redirects to these routes, routes redirect to app pages)

ROUTE HANDLERS MAPPED:
1. /api/billing/redeem-success (src/app/api/billing/redeem-success/route.ts) 
   Stripe subscription checkout success handler. Input: GET ?session_id={id} (?welcome=1 optional). Redeems session_id → issues session cookie → redirects authenticated user. 6 outcomes mapped.

2. /api/billing/audit-success (src/app/api/billing/audit-success/route.ts) 
   Stripe paid entry audit ($12.99 key-only / $20 key+CSV) success handler. Input: GET ?session_id={id}. Validates payment → fires deferred Inngest pipeline → redirects to run's status page. 3 outcomes mapped. Anonymous (no session cookie issued).

3. /api/billing/rerun-success (src/app/api/billing/rerun-success/route.ts) 
   Stripe paid rerun ($12.99) success handler. Input: GET ?session_id={id}. Validates payment → creates fresh audit_run (deterministic id from session) → fires Inngest → redirects. 3 outcomes mapped. Anonymous (no session cookie issued).

4. /api/auth/google/start (src/app/api/auth/google/start/route.ts) 
   Google OAuth initiation. Input: GET ?next={path} (optional). Generates CSRF state + PKCE verifier → stashes in 3 HttpOnly cookies (10-min TTL) → 302 to Google. 2 outcomes mapped.

5. /api/auth/google/callback (src/app/api/auth/google/callback/route.ts) 
   Google OAuth completion. Input: GET ?code={code}&state={state} OR ?error=... Validates CSRF state (timing-safe compare) → exchanges code (PKCE) → verifies id_token (jose) → upserts user → issues session cookie → clears OAuth cookies. 6 outcomes mapped.

KEY PATTERNS:
• Session cookie issuance: Only redeem-success and oauth/callback issue session cookies (authenticate user). audit-success & rerun-success are anonymous (one-time purchases).
• Idempotency: All billing handlers safe to retry (Inngest event IDs, deterministic run IDs, ON CONFLICT DO NOTHING patterns). Webhook backstop exists for paid handlers.
• CSRF protection: OAuth state held in HttpOnly cookie (not querystring). Timing-safe equality check on state comparison.
• Open-redirect guard: OAuth callback's next param sanitized by sanitizeNext() - only root-relative paths allowed, /signin and auth routes blocked.
• Bearer token safety: Stripe session_id valid ~24h; one-way bearer (anyone with URL can claim until expiry). V1.5 hardening = magic-link verification on workspace mutation (CLAUDE.md H3).
• Error degradation: Payment verified but fulfillment threw → pending outcome with webhook backstop. No user sees "you weren't charged" message for failed fulfillment.

TESTED SCOPE (per inline tests & comments):
• redeemCheckoutSession: mode validation (subscription only), payment_status validation (no_payment_required or paid), email fallback (customer_details.email ?? customer_email), email canonicalization (trim + lowercase)
• paidAuditRunIdFromSession: metadata.audit_run_id fallback to client_reference_id (paid_audit: prefix), UUID validation
• rerunAuditRunIdFromSession: metadata.audit_run_id fallback to client_reference_id (rerun: prefix), UUID validation
• processPaidAuditSuccess: session_id format validation, payment status gate, session type gate, fulfillment error handling
• processRerunSuccess: session_id format validation, payment status gate, session type gate, fulfillment error handling
• sanitizeNext: root-relative only, no //, no /\, no backslash, no colon (scheme), no whitespace, no control chars, 512-char limit, /signin blocking

NONE OF THE HANDLERS REFLECT THE 3 CONFIRMED BUGS (B1, B2, B3) which are in downstream pages (/account, landing) not in the redirects themselves.


## 6. Every user scenario

### Entry point — first-visit-logged-out — Brand-new visitor lands on "/" with no dc_session cookie. The landing (src/app/page.tsx) is a server component that never calls getCurrentUser(), so nav is static: wordmark, "Pricing" (#pricing), hardcoded "Sign In" (/signin), ThemeToggle. Hero has LeakEstimator inputs + "Find my real number" (#pricing) + LedgerPanel. Proof bar, how-it-works, 3 pricing cards (AuditTrigger → AuditModal), 6-item FAQ, footer (Privacy/Terms). All audit paths funnel through the modal's IntakeForm.

**S001 · Land, read hero, click 'Find my real number' to pricing** — ✅ clear

- _Preconditions:_ logged out, no cookie, no query params
- _Steps:_
  1. Visitor loads / -> server-rendered landing paints: nav (Pricing · Sign In · theme), hero headline 'Your Stripe is leaking money.', LeakEstimator, LedgerPanel, proof bar, how-it-works, pricing, FAQ, footer
  1. Click 'Find my real number' (a href=#pricing) -> in-page anchor scroll to #pricing section
  1. Read the three pricing cards: Audit $12.99, Audit + Data $20, Monitor $29/mo
- _Ends:_ At #pricing section, three AuditTrigger cards visible, no modal open yet

**S002 · Use the leak estimator to get a projected annual number** — ✅ clear

- _Preconditions:_ logged out; LEAK_ESTIMATOR_DEFAULTS prefilled
- _Steps:_
  1. Focus 'Number of active subscribers' input -> field selects, user types e.g. 800 (clamped to 1,000,000 max, non-digits stripped)
  1. Focus 'Average plan price per month' input -> types e.g. 49 (clamped to 10,000 max)
  1. Total 'Likely leaking $X / yr' count-up animates ~520ms (snaps instantly under prefers-reduced-motion); sr-only live region announces settled figure
- _Ends:_ Estimator shows a firebrick projected-annual-leak figure; footnote says 5% is a conservative modeling assumption
- _Gap:_ Estimator computes a number but has no CTA of its own — the only forward path is the separate 'Find my real number' button below it; a motivated reader must hunt for the next step rather than convert inline.

**S003 · Open the key-only audit modal and submit a test-mode key (free run)** — ✅ clear

- _Preconditions:_ logged out; user has an rk_test_ Stripe restricted key
- _Steps:_
  1. Click the 'Audit' $12.99 card (AuditTrigger tier='key') -> CustomEvent opens AuditModal; IntakeForm mounts fresh on 'key' tier, CSV field hidden/aria-hidden
  1. Type a valid email -> green FieldCheck strokes in, emailValid=true
  1. Type rk_test_… key (matches pattern ^rk_(live|test)_.+) -> keyValid=true, keyMode='test', submit label becomes 'Run my free test audit', button enables
  1. Click submit -> phase 'Queueing your audit…'; POST /api/audit/presign then POST /api/audit; 202 returns auditRunId, window.location.assign('/audits/{auditRunId}')
- _Ends:_ On /audits/{runId}, ScanProgress polling (pending -> running -> compiling -> completed)

**S004 · Open key-only modal, submit a LIVE key, get routed to Stripe Checkout** — ✅ clear

- _Preconditions:_ logged out; user has an rk_live_ restricted key; STRIPE_PRICE_ID configured
- _Steps:_
  1. Click 'Audit' $12.99 card -> modal opens on key tier
  1. Enter valid email + rk_live_… key -> keyMode='live', submit label 'Pay $12.99 & run my audit'
  1. Click submit -> presign + /api/audit; 202 returns checkoutUrl, window.location.assign(checkoutUrl) -> Stripe-hosted Checkout
- _Ends:_ On Stripe Checkout for the $12.99 one-time audit; on success Stripe hits /api/billing/audit-success -> /audits/{runId}

**S005 · Open Audit + Data modal, attach a canonical-header CSV, run** — ✅ clear

- _Preconditions:_ logged out; CSV whose headers already match canonical fields
- _Steps:_
  1. Click 'Audit + Data' $20 card (AuditTrigger tier='data') -> modal opens on data tier; 'Your customer list required' dropzone visible, submit disabled (csvMissing)
  1. Enter valid email + rk_test_/rk_live_ key -> both FieldChecks green
  1. Drop or browse a .csv -> acceptDroppedFile validates type+size (<=10MB), runMappingFlow probes; headers already canonical -> mapping.kind='none', no mapping table
  1. Submit enables -> click -> phases Encrypting -> Uploading -> Queueing; sealed_box encrypt + PUT to signed URL; /api/audit 202 -> /audits/{runId} (test) or Checkout (live)
- _Ends:_ On /audits/{runId} polling, or Stripe Checkout for $20

**S006 · Audit + Data modal, non-canonical CSV triggers AI column mapping** — ✅ clear

- _Preconditions:_ logged out; CSV with non-canonical headers; AI_GATEWAY_API_KEY may or may not be set
- _Steps:_
  1. Click 'Audit + Data' card -> modal data tier
  1. Enter email + key -> valid
  1. Attach CSV with odd headers -> 'Analyzing your file…' spinner; POST /api/intake/suggest-mapping
  1. If 200: IntakeMappingTable renders with suggested dropdowns + badges; if 503/error: aiNote 'map your columns manually below' and empty mapping
  1. Map every REQUIRED_CANONICAL_FIELD via dropdowns -> status flips to 'All required columns mapped', submit enables
  1. Submit -> Encrypting/Uploading/Queueing -> /audits/{runId} or Checkout
- _Ends:_ Audit queued with the confirmed column mapping
- _Gap:_ If suggest-mapping returns 503 (no AI key or daily spend ceiling hit) the table silently degrades to all-manual mapping; the visitor gets no explanation beyond a one-line note, and must correctly map every required field themselves before submit unlocks.

**S007 · Click Monitor card — shown 'monitoring starts with an audit' notice** — ⚠️ confusing

- _Preconditions:_ logged out
- _Steps:_
  1. Click 'Monitor' $29/mo card (AuditTrigger tier='data', notice='monitor_intent') -> modal opens on data tier with a role=status banner: 'Monitoring starts with an audit. Run the full audit once…14-day free trial'
  1. Visitor must complete the same $20 Audit + Data intake (email + key + CSV) to proceed
  1. Submit the data-tier audit -> /audits/{runId} or $20 Checkout
- _Ends:_ Same as Audit + Data path; the $29/mo monitor is NOT purchasable here — it's offered later from the audit results page via /upgrade
- _Gap:_ The card is priced '$29/mo' and says 'Start monitoring', but clicking it cannot start a subscription — it forces a one-time $20 audit first. A visitor who wants the monitor pays $20 and lands on results, then must separately find the /upgrade CTA. Pricing-card promise (recurring) mismatches the actual flow (one-time audit).

**S008 · Attempt to attach an oversized or non-CSV file in the data tier** — ✅ clear

- _Preconditions:_ logged out; modal open on data tier
- _Steps:_
  1. Drag a 12MB .csv (or a .pdf) onto the dropzone -> acceptDroppedFile rejects: raiseDropError sets dc-dropzone--error alert AND mirrors to the global ErrorBanner (status 413/csv_malformed)
  1. File is cleared (csvFileName=null), submit stays disabled
  1. User trims/swaps to a valid <=10MB .csv -> error clears, mapping flow runs
- _Ends:_ Either recovered with a valid CSV, or stuck on the data tier unable to submit

**S009 · Switch from data tier down to key-only inside the modal** — ✅ clear

- _Preconditions:_ logged out; modal open on data tier, maybe with a CSV attached
- _Steps:_
  1. Click the 'Key only · $12.99' radio in the dc-tierseg -> tier='key', CSV field hidden and pulled from tab order (a lingering file in the hidden input is ignored on submit)
  1. Submit now gates only on email+key -> with both valid, button enables, label reflects key mode
  1. Submit -> key-only audit path
- _Ends:_ Runs a 5-detector key-only audit instead of the 10-detector data audit

**S010 · Close the modal via X, overlay click, or Escape** — ✅ clear

- _Preconditions:_ logged out; modal open
- _Steps:_
  1. Click the X (dc-modal__close), or click the overlay backdrop (mousedown on dc-modal-overlay where target===currentTarget), or press Escape -> close() sets open=false
  1. Modal unmounts (returns null); body scroll lock released; focus restored to the triggering pricing card via restoreFocusRef
- _Ends:_ Back on the landing at the pricing section, no audit started

**S011 · Click 'Sign In' as a brand-new visitor (no account yet)** — 🛑 dead end

- _Preconditions:_ logged out, never created an account/workspace
- _Steps:_
  1. Click 'Sign In' (Link href=/signin) in nav -> /signin page; getCurrentUser()=null so the form renders
  1. Enter email -> 'Email me a code' -> /signin?step=code; or 'Continue with Google' if GOOGLE_CLIENT_* configured
  1. Enter the 6-digit OTP -> Verify -> on success dc_session set, redirect to sanitized next (defaults to /account)
  1. /account: loadAccountSnapshot throws NoWorkspaceError -> 'Your trial is starting… Stripe is propagating your checkout' block + support mailto
- _Ends:_ Signed in but on a misleading 'trial is starting' /account dead-end with no workspace and no audit
- _Gap:_ A first-time visitor who signs in before ever buying/running an audit lands on an /account that claims a trial/checkout is propagating that will never arrive. There's no audit CTA on that screen — the only exits are waiting or emailing support. The nav invites cold visitors to 'Sign In' even though there is nothing behind it for them.

**S012 · Open the FAQ accordion items** — ✅ clear

- _Preconditions:_ logged out
- _Steps:_
  1. Scroll to '§ 01 · FAQ'; Q.01 'Is the Stripe key safe?' is open by default
  1. Click Q.02–Q.06 triggers -> each toggles independently (multi-open Set), +/× glyph flips, panel region reveals answer
  1. Q.05 'Can I try it on test data first?' explains rk_test_ runs are free and unlimited
- _Ends:_ One or more FAQ panels expanded; no navigation

**S013 · Follow the proof-bar / how-it-works links to /detectors** — ✅ clear

- _Preconditions:_ logged out
- _Steps:_
  1. In proof bar click 'See how each one works' (the '10 detectors' cell, href=/detectors), or in how-it-works step 02 click the inline 'across all 10 detectors' link -> /detectors reference page
  1. Read D1–D10 sections via the table-of-contents anchors
  1. Click 'Run my audit' or 'Start your audit' (href=/#pricing) -> back to landing pricing section
- _Ends:_ On /detectors, or returned to /#pricing
- _Gap:_ The landing imports DetectorCards but does not render the detector grid in page.tsx's JSX; the only on-landing detector affordance is text links out to /detectors. Visitors never see the rich per-detector cards on '/' itself.

**S014 · Click an external proof/source link (Stripe / Baremetrics / Paddle)** — ✅ clear

- _Preconditions:_ logged out
- _Steps:_
  1. Click 'Source: Stripe' in proof bar, or any of Stripe/Baremetrics/Paddle links in the LeakEstimator footer -> opens the external article in a new tab (target=_blank, rel=noopener)
- _Ends:_ External research page in a new tab; landing remains open in original tab

**S015 · Read the live 'Recent findings' ledger in the hero** — ✅ clear

- _Preconditions:_ logged out; /api/landing/recent-findings may return rows or empty
- _Steps:_
  1. LedgerPanel mounts -> 6 skeleton rows while fetching /api/landing/recent-findings (no-store)
  1. If real findings returned: rows reveal top-down (~480ms steps), then rotate one new row every 7s; 'Total at risk' sums all findings; hover pauses rotation
  1. If fetch fails or returns empty: skeleton stays up indefinitely (never falls back to sample data); next 30s poll retries
- _Ends:_ Ledger shows real masked findings or remains skeletons
- _Gap:_ On a fresh deploy with zero stored findings the ledger sits as permanent skeleton rows with 'Recent findings' header and no explanation — a visitor can't tell it's loading vs empty vs broken.

**S016 · Toggle dark/light theme from the nav** — ✅ clear

- _Preconditions:_ logged out
- _Steps:_
  1. Click the ThemeToggle (☾/☀) -> reads html data-theme, flips light<->dark, writes localStorage 'driftcheck-theme'
  1. Glyph swaps purely via CSS on html[data-theme]; choice persists across reloads and to /signin, /detectors, /privacy, /terms (shared chrome)
- _Ends:_ Theme flipped and persisted

**S017 · Open the footer Privacy / Terms pages** — ✅ clear

- _Preconditions:_ logged out
- _Steps:_
  1. Click 'Privacy' (Link /privacy) -> privacy policy with privacy@driftcheck.io mailto + footer 'Terms' cross-link
  1. Or click 'Terms' (Link /terms) -> terms page with hello@driftcheck.io mailto + footer 'Privacy' cross-link
  1. Use 'Back to Driftcheck' / wordmark to return to /
- _Ends:_ On the static legal page; can navigate back to /

**S018 · Return to landing after canceling a paid-audit Stripe Checkout** — ✅ clear

- _Preconditions:_ logged out; came from key/data Checkout cancel_url '/?audit_canceled=1&tier=key|data'
- _Steps:_
  1. Browser lands on /?audit_canceled=1&tier=… -> AuditModal effect strips the params via history.replaceState and re-dispatches the open event with notice='payment_canceled'
  1. Modal auto-opens on the original tier showing role=alert 'Payment canceled — nothing was charged. Your audit hasn't run yet.'
  1. Re-enter/confirm details and resubmit, or close the modal
- _Ends:_ Modal reopened on the right tier with the cancel notice; can retry or abandon

**S019 · Land on / via the /upgrade gate bounce (reason=no_audit)** — ⚠️ confusing

- _Preconditions:_ logged out; hit /upgrade with no/invalid audit_run, redirected to /?from=upgrade&reason=no_audit
- _Steps:_
  1. UpgradePage gate redirects cold/invalid visitors to /?from=upgrade&reason=no_audit
  1. Home reads searchParams: from='upgrade' so it looks up BANNER_COPY['no_audit'] -> undefined (only 'invalid_audit' is mapped) -> no banner renders
  1. Visitor sees a normal landing with zero explanation for why they were bounced
- _Ends:_ On a normal-looking landing, no banner, no context for the redirect
- _Gap:_ BANNER_COPY maps only 'invalid_audit', but the /upgrade page-gate bounces with reason=no_audit. The from=upgrade param is present yet no banner copy exists for it, so the user gets a silent, unexplained landing after trying to reach the monitor upgrade without a valid audit.

### Entry point — returning-logged-in-on-landing — a user with a valid dc_session cookie navigates/returns to "/" (logo click, browser back, new tab, bookmark). Landing is a server component but never calls getCurrentUser(); the nav hardcodes a "Sign In" link (src/app/page.tsx:213) regardless of session. Note: /signin itself DOES check the session (src/app/signin/page.tsx:51-52) and redirect(next) where next defaults to /account (DEFAULT_NEXT in src/lib/auth/safe-next.ts), so clicking "Sign In" actually lands the user on /account rather than a login form.

**S020 · Logged-in user lands on / and reads the nav as proof they are signed OUT** — ⚠️ confusing

- _Preconditions:_ auth: in (valid dc_session). subscription + audit: any. Device: returning session, cookie present.
- _Steps:_
  1. User returns to / -> page.tsx renders nav with 'Pricing · Sign In · ThemeToggle' (page.tsx:211-215)
  1. User scans nav for an 'Account'/'Dashboard'/email affordance -> none exists; only 'Sign In' is present
  1. User infers from 'Sign In' that the site does not recognize them / they are logged out
- _Ends:_ User stays on / believing they are anonymous; no nav path to /account is visible.
- _Gap:_ B1: landing is an async server component that can call getCurrentUser() but doesn't; the 'Sign In' label actively signals 'logged out' to an authenticated user and offers no 'Account' entry.

**S021 · Logged-in user clicks 'Sign In' and is silently bounced to /account** — ✅ clear

- _Preconditions:_ auth: in. subscription: any. audit: any (workspace exists).
- _Steps:_
  1. User clicks 'Sign In' (page.tsx:213, href=/signin)
  1. /signin server component calls getCurrentUser() -> user found (signin/page.tsx:51)
  1. redirect(next) fires with next defaulting to /account (sanitizeNext, DEFAULT_NEXT) -> browser lands on /account, AccountView renders
- _Ends:_ User on /account dashboard, never saw a sign-in form.
- _Gap:_ Functionally works but the affordance is mislabeled — 'Sign In' performs an 'Open my account' navigation; the label never matches the result for an authenticated user.

**S022 · Logged-in user does NOT click 'Sign In' precisely because they know they're signed in** — 🛑 dead end

- _Preconditions:_ auth: in. subscription: active or trialing. audit: completed.
- _Steps:_
  1. User returns to / and sees 'Sign In' (page.tsx:213)
  1. User reasons 'I'm already signed in, that's not for me' and ignores it
  1. User finds no other account link in nav, footer (Privacy/Terms only, page.tsx:503-506), or hero -> abandons attempt to reach /account from /
- _Ends:_ Authenticated user cannot reach their dashboard from the landing page and gives up.
- _Gap:_ B1 worst-case: the one element that DOES reach /account is labeled in a way that tells the very users who need it not to click it. No alternate /account link anywhere on /.

**S023 · Returning paying subscriber needs the billing portal but / offers no route to it** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: past_due or unpaid. audit: completed.
- _Steps:_
  1. Card failed; user returns to / to fix billing and sees 'Pricing · Sign In · ThemeToggle'
  1. User clicks 'Pricing' (href=#pricing) -> scrolls to pricing cards, no 'manage billing' there
  1. User clicks an AuditTrigger pricing card -> audit intake modal opens (audit-modal.tsx), still no billing/portal affordance
  1. Only 'Sign In' would reach /account -> 'Manage billing →' (account-view.tsx:223-227); user may not realize that
- _Ends:_ User most needing the Stripe portal has no labeled path from / to it.
- _Gap:_ B1 compounds a billing-recovery emergency: the portal lives behind a 'Sign In' label on /; the past_due/unpaid user is steered toward Pricing/audit modal instead of /account.

**S024 · Logged-in one-time-audit customer (no monitor) reaches /account and sees a phantom subscription setup** — ❌ broken

- _Preconditions:_ auth: in. subscription: none (never subscribed). audit: completed, findings present. workspace real.
- _Steps:_
  1. User clicks 'Sign In' on / -> redirected to /account (signin/page.tsx:51-52)
  1. AccountView renders subStatusMeta(null) -> 'Continuous monitor' eyebrow + headline 'Setting up your subscription…' (account-view.tsx:33,200-207)
  1. Detail reads 'Stripe hasn't finished propagating your checkout. Refresh in a few seconds.' (account-view.tsx:211)
  1. User waits/refreshes for a subscription that will never appear; Top findings + Audit history + CSV re-upload still render below
- _Ends:_ User stuck believing a checkout is propagating though they never bought the monitor.
- _Gap:_ B3: the 'Continuous monitor / Setting up your subscription…' block renders whenever sub==null, indistinguishable from a real webhook-race; a one-time-audit customer is told a subscription is setting up that does not exist.

**S025 · Logged-in user reaches /account wanting a NEW audit and finds no run-audit button** — 🛑 dead end

- _Preconditions:_ auth: in. subscription: any. audit: completed (hasAudit=true). isStub=false.
- _Steps:_
  1. User reaches /account (via 'Sign In' bounce)
  1. User looks for a 'Run an audit' / 'New audit' action -> none; only the 'Re-upload your CSV' form (account-view.tsx:288-354) which re-scans the EXISTING CSV
  1. Section copy points to the homepage only as a text Link in the not-armed branch (account-view.tsx:281-283), which doesn't render here because hasAudit=true
  1. User must manually navigate back to / and open a pricing-card AuditTrigger modal to start a new audit
- _Ends:_ User can re-upload a CSV but cannot start a fresh audit from /account; must round-trip to /.
- _Gap:_ B2: /account exposes no real 'run an audit' action; the only homepage link is in the hasAudit=false branch, so an existing-audit user gets no CTA at all.

**S026 · Logged-in stub-workspace user (paid before auditing) returns to / then /account** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: trialing or active. audit: none. isStub=true (no stripeKeyEncrypted).
- _Steps:_
  1. User clicks 'Sign In' on / -> /account
  1. AccountView shows red stub alert: 'Your subscription is active, but the monitor has nothing to scan… email mismatch… run a fresh audit at the homepage' (account-view.tsx:182-195)
  1. CSV re-upload form is HIDDEN (gated on !isStub, account-view.tsx:288) and Next scan shows 'Not armed' (account-view.tsx:250-258)
  1. Only recovery affordances are a mailto support link and a text Link href='/' inside the alert
- _Ends:_ Paying user with nothing to scan is given prose links only, no audit button.
- _Gap:_ B2 + copy-misdiagnosis: the only fix is a text homepage link or emailing support; the alert blames an email mismatch even though 'paid before running an audit' is a normal path.

**S027 · Logged-in user with NO workspace row clicks 'Sign In' and hits a permanent 'trial starting' screen** — ❌ broken

- _Preconditions:_ auth: in (OTP/Google session). subscription: none. audit: none. no workspace row.
- _Steps:_
  1. User clicks 'Sign In' on / -> getCurrentUser() succeeds, redirect to /account (signin/page.tsx:51-52)
  1. /account loadAccountSnapshot throws NoWorkspaceError (account/page.tsx:88-94)
  1. Page renders 'Your trial is starting… Stripe is propagating your checkout' block + support mailto, no AccountView (account/page.tsx:100-124)
  1. No audit CTA, no pricing link on this screen; refreshing never changes anything
- _Ends:_ User told a trial is starting that will never start; only escape is editing the URL back to / or emailing support.
- _Gap:_ B2 most severe: a signed-in user with no workspace literally cannot start anything from /account, and the copy misframes the empty state as a propagating checkout.

**S028 · Logged-in user clicks the wordmark/logo on / expecting to go 'home to my account'** — 🔁 loop

- _Preconditions:_ auth: in. subscription: any. audit: any.
- _Steps:_
  1. User on / clicks the Driftcheck wordmark (page.tsx:207, href='/')
  1. Page reloads / (same marketing landing) -> still shows 'Sign In', no account state
  1. User is back where they started with no progress toward /account
- _Ends:_ Logo click loops the user on the marketing landing.
- _Gap:_ B1: the logo (the conventional 'home' for a logged-in app) points to the anonymous marketing page; there is no authenticated home surface reachable from /.

**S029 · Logged-in user opens a pricing-card audit modal and re-enters email already on file** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: any. audit: completed.
- _Steps:_
  1. User on / clicks an AuditTrigger pricing card (key/data/monitor) -> audit modal opens with a fresh IntakeForm (audit-modal.tsx:42-77, openAuditModal)
  1. Email field renders empty -> user must retype the email their session already knows
  1. User fills Stripe key + (data tier) CSV and submits -> goes to Stripe Checkout / /audits/{runId}, creating a parallel run unconnected to any visible account context
- _Ends:_ User completes another audit but had to re-key identity the session already holds.
- _Gap:_ Landing/modal ignore the authenticated session entirely (no email prefill, no 'you're signed in as X'), so a returning user is treated as a brand-new anonymous visitor.

**S030 · Logged-in subscriber clicks 'Start monitoring' on / though they already subscribe** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: active or trialing. audit: completed.
- _Steps:_
  1. User on / clicks the Monitor pricing card (AuditTrigger tier='data' notice='monitor_intent', page.tsx:438-443)
  1. Audit modal opens with monitor_intent notice (audit-modal.tsx) prompting them to start an audit toward a monitor subscription
  1. Nothing tells them they already have an active/trialing subscription; they could begin a redundant audit/checkout flow
- _Ends:_ Existing subscriber is invited to re-subscribe with no state-aware guard.
- _Gap:_ B1: because / never reads the session, an active subscriber sees the same upsell as a cold visitor and can be funneled into a duplicate monitor flow.

**S031 · Logged-in canceled-subscription user returns to / and gets the same cold-visitor pitch** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: canceled. audit: completed.
- _Steps:_
  1. User returns to / -> sees 'Sign In' + full pricing pitch as if new (page.tsx)
  1. User clicks 'Sign In' -> /account shows 'Subscription canceled.' (account-view.tsx:45-46) but renderSubLine may still print 'Next bill: <date> — $29' if currentPeriodEnd set and cancelAtPeriodEnd=false (account-view.tsx:457-461)
  1. Manage billing button still renders (sub!==null, account-view.tsx:213) so user can resubscribe via portal
- _Ends:_ User reaches /account but billing copy can misleadingly imply an upcoming charge on a canceled sub.
- _Gap:_ B1 (no reactivation CTA on /) plus a content bug: canceled sub with currentPeriodEnd and cancelAtPeriodEnd=false renders 'Next bill' as though still billing.

**S032 · Logged-in user whose last audit FAILED returns to / then /account and finds no trace of the failure** — ❌ broken

- _Preconditions:_ auth: in. subscription: none. audit: failed (audits row exists, no completed run).
- _Steps:_
  1. User clicks 'Sign In' on / -> /account
  1. hasAudit=true (audits row exists) -> Next scan reads 'armed' with nextScanAt but NO 'Latest run: open report' link (latestAuditRunId/completed run is null, account-view.tsx:241-248)
  1. Audit history is EMPTY (only completed runs listed) so the failed run is invisible (account-view.tsx:398)
  1. sub==null -> 'Setting up your subscription…' headline also shows
- _Ends:_ User sees an 'armed' monitor with nothing scannable and zero signal the audit failed.
- _Gap:_ B3 + invisibility: a failed audit leaves /account claiming the monitor is armed while hiding the failure entirely; the only failure signal lived on the /audits/{runId} URL the user no longer has.

**S033 · Logged-in user with an audit still PENDING/RUNNING returns to / then /account** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: none. audit: pending or running (audits row exists, no completed run).
- _Steps:_
  1. User clicks 'Sign In' on / -> /account
  1. hasAudit=true -> Next scan shows 'armed' + 'Nightly check · 06:00 UTC' but no report link (no completed run, account-view.tsx:241-248)
  1. sub==null -> 'Setting up your subscription…' (account-view.tsx:33)
  1. No live 'scan in progress' indicator; that state only exists on /audits/{runId} via the polling island
- _Ends:_ User cannot tell from /account that a scan is actively running.
- _Gap:_ B3 + missing live state: /account renders a static 'armed' monitor and a phantom subscription-setup line while the real in-flight audit status is only visible on a URL the returning user may not have.

**S034 · Cold (logged-OUT) visitor returns to / — the one combo where 'Sign In' is correct** — ✅ clear

- _Preconditions:_ auth: out (no cookie). subscription: none. audit: none.
- _Steps:_
  1. Visitor lands on / -> sees 'Pricing · Sign In · ThemeToggle' (correct)
  1. Visitor clicks 'Sign In' -> /signin renders the email/OTP + Google form (no session to redirect, signin/page.tsx:52 skipped)
  1. Visitor completes OTP or Google -> session set -> lands on next=/account
- _Ends:_ Logged-out visitor signs in correctly.

**S035 · Logged-in user returns to / via a stale /upgrade bounce link (?from=upgrade&reason=no_audit)** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: none. audit: none. URL carries ?from=upgrade&reason=no_audit.
- _Steps:_
  1. User opens the bounce URL -> Home reads searchParams (page.tsx:198-200)
  1. bannerCopy = BANNER_COPY[reason]; BANNER_COPY only maps 'invalid_audit' (page.tsx:188-191), so reason='no_audit' yields undefined -> no banner renders
  1. Nav still shows 'Sign In' (B1); user gets zero explanation for why they were bounced and no account affordance
- _Ends:_ User lands on a silent marketing page with no bounce explanation and no path to /account.
- _Gap:_ B1 plus a copy gap: the /upgrade page-gate bounces with reason=no_audit, for which BANNER_COPY has no entry, so the banner is silent — combined with the mislabeled nav, the user is left fully unguided.

**S036 · Logged-in active subscriber with a CLEAN completed audit returns to / then /account** — ⚠️ confusing

- _Preconditions:_ auth: in. subscription: active. audit: completed, zero findings.
- _Steps:_
  1. User clicks 'Sign In' on / -> /account
  1. Headline 'Active subscription.' (account-view.tsx:37-38); Top findings section HIDDEN because findings.length===0 (account-view.tsx:374)
  1. Audit history still lists the clean run (findingsCount 0, '—' at risk, account-view.tsx:398-447); scan subline 'clean' if a completed monitor job exists
  1. User sees no positive 'no leaks found' affirmation on /account
- _Ends:_ Clean account renders but reads as 'did it even run?' with no reassuring zero-findings statement.
- _Gap:_ B1 to reach it; then the absent findings section with a present-but-bare history offers no positive clean-result confirmation (that affirmation lives only on /audits/{runId}).

**S037 · Logged-in user clicks 'Sign Out' on /account then returns to / and the nav looks identical** — ⚠️ confusing

- _Preconditions:_ auth: in -> signs out mid-session. subscription: any. audit: any.
- _Steps:_
  1. User reaches /account, clicks 'Sign Out' (account-view.tsx:127-140, signOutAction) -> redirected to /
  1. / renders the same 'Pricing · Sign In · ThemeToggle' nav as before sign-out (page.tsx:211-215)
  1. User has no visual confirmation the sign-out succeeded — the landing looked the same whether logged in or out
- _Ends:_ User on / unsure whether sign-out actually worked.
- _Gap:_ B1's root cause surfaces on logout too: because the nav never reflects auth state, signing out produces no visible change on the landing, undermining confirmation.

### Entry point — signin-flow — /signin — email OTP request + verify, Google OAuth, ?next= param, wrong/expired code, already-signed-in, Google cancel/callback errors

**S038 · Email OTP happy path — request code then verify** — ✅ clear

- _Preconditions:_ auth=out, no dc_session cookie, no sub/audit yet, next defaults to /account (no ?next= given)
- _Steps:_
  1. User lands on /signin (step=email) -> page renders Email input + 'Email me a code' button (+ 'Continue with Google' only if googleConfigured)
  1. User types founder@co.com, clicks 'Email me a code' -> requestOtpAction always returns generic ok, redirects to /signin?step=code&email=founder@co.com&next=/account
  1. Page renders step=code: 'Enter your code' input (autoFocus), help text naming the email, 'Verify and Sign In' + '← Use a different email'
  1. User types the 6-digit code from email, clicks 'Verify and Sign In' -> verifyOtp returns kind=ok, setSessionCookie(uid), redirect(/account)
  1. /account loads snapshot for the now-authenticated user
- _Ends:_ Authenticated on /account; dc_session cookie set (30d)

**S039 · Already signed-in visitor opens /signin** — ✅ clear

- _Preconditions:_ auth=in (valid dc_session), next defaults to /account
- _Steps:_
  1. Authenticated user navigates to /signin -> page.tsx calls getCurrentUser(), returns the user
  1. redirect(next) fires immediately -> /account
  1. SignInForm never renders
- _Ends:_ On /account; signin surface skipped entirely

**S040 · Already signed-in visitor hits /signin?next=/audits/<runId>** — ✅ clear

- _Preconditions:_ auth=in, ?next= is a valid same-origin path (e.g. /audits/abc)
- _Steps:_
  1. Authenticated user opens /signin?next=/audits/abc -> getCurrentUser() returns user
  1. sanitizeNext keeps /audits/abc -> redirect to /audits/abc
- _Ends:_ On /audits/abc (deep-link honored without re-auth)

**S041 · Bounced from /account gate, sign in, return to /account** — ✅ clear

- _Preconditions:_ auth=out, user opened a dashboard email link to /account on a new device; account page redirected to /signin?next=/account&email=hint
- _Steps:_
  1. User arrives at /signin?next=/account&email=founder@co.com -> step=email, email input prefilled (defaultValue), next hidden input=/account
  1. User clicks 'Email me a code' -> redirect /signin?step=code&email=founder@co.com&next=/account
  1. User enters correct code, 'Verify and Sign In' -> kind=ok, cookie set, redirect(/account)
  1. /account renders snapshot
- _Ends:_ Authenticated and returned to the originally-requested /account

**S042 · Wrong OTP code entered** — ✅ clear

- _Preconditions:_ auth=out, step=code, a live unconsumed code exists, attempts below cap
- _Steps:_
  1. User on step=code types an incorrect 6-digit code, clicks 'Verify and Sign In'
  1. verifyOtp bumps attempts, verifyOtpCode fails (not yet Nth try) -> kind=invalid -> errorKind=otp_invalid
  1. redirect /signin?step=code&email=...&next=...&error=otp_invalid
  1. Page re-renders step=code with red alert 'That code didn’t match — try again.'; code input cleared (no value bound) and autoFocused
- _Ends:_ Still on step=code, can retry with same email

**S043 · Expired OTP code entered** — ⚠️ confusing

- _Preconditions:_ auth=out, step=code, latest unconsumed code exists but expiresAt < now (>10 min)
- _Steps:_
  1. User submits the now-expired code -> verifyOtp finds the row, expiresAt < now -> kind=expired -> errorKind=otp_expired
  1. redirect /signin?step=code&...&error=otp_expired
  1. Page shows alert 'That code expired — request a new one.' on step=code
- _Ends:_ On step=code with expired-code message; no fresh code requested automatically
- _Gap:_ The message says 'request a new one' but the visible primary action is still 'Verify and Sign In'; the only way to get a new code is the secondary '← Use a different email' link (which resets to the email step). No explicit 'Resend code' button — user must re-enter their email to trigger a new send.

**S044 · Too many wrong tries — code locked** — ⚠️ confusing

- _Preconditions:_ auth=out, step=code, attempts reach OTP_MAX_ATTEMPTS on the row (or verify IP bucket exhausted)
- _Steps:_
  1. User submits another wrong code at/after the attempt cap -> verifyOtp returns kind=locked (or rate_limited mapped to otp_locked)
  1. redirect /signin?step=code&...&error=otp_locked
  1. Page shows alert 'Too many tries — request a fresh code.' on step=code, primary button still 'Verify and Sign In'
- _Ends:_ On step=code, current code dead; must obtain a fresh one
- _Gap:_ Same as expired: copy says 'request a fresh code' but there is no resend control on this step; user must click '← Use a different email' to return to step=email and re-request. The lock is silent about how long to wait / that re-requesting invalidates the old code.

**S045 · 'Use a different email' from the code step** — ✅ clear

- _Preconditions:_ auth=out, step=code, email prefilled
- _Steps:_
  1. User clicks '← Use a different email' -> full navigation to /signin?email=founder@co.com&next=/account (no step param)
  1. page.tsx computes step=email (sp.step!=='code') -> renders email step with the prior email prefilled as defaultValue
  1. User can edit the email and click 'Email me a code' again
- _Ends:_ Back on step=email, ready to request a fresh code (to same or new address)

**S046 · Submitting an empty / malformed email at the request step** — ⚠️ confusing

- _Preconditions:_ auth=out, step=email
- _Steps:_
  1. User submits a malformed email (bypassing the HTML type=email check, e.g. via direct POST) -> normalizeEmail yields '' -> requestOtp emailSchema fails -> generic kind=ok (no send)
  1. redirect /signin?step=code&email=&next=/account
  1. Page renders step=code with help text 'We emailed a 6-digit code to your inbox' (no email shown), but no email was actually sent
- _Ends:_ On step=code waiting for a code that will never arrive
- _Gap:_ Enumeration-safety design means a malformed/empty email still advances to step=code with a 'we emailed you' message even though nothing was sent. Normal HTML5 validation blocks this in the browser, but any non-JS/direct submit produces a dead step=code with no error.

**S047 · DB/pooler hiccup during verify degrades gracefully** — ⚠️ confusing

- _Preconditions:_ auth=out, step=code, transient DB error inside verifyOtp
- _Steps:_
  1. User submits a code, verifyOtp throws (pooler hiccup) -> action catch sets errorKind=otp_invalid
  1. redirect /signin?step=code&...&error=otp_invalid
  1. Page shows 'That code didn’t match — try again.'
- _Ends:_ On step=code; infra error hidden behind the generic invalid-code message
- _Gap:_ A real infra failure is indistinguishable from a wrong code — the user is told the code didn't match and may burn retries / get locked on a code that was actually correct. No 'try again later' signal.

**S048 · Google OAuth happy path** — ✅ clear

- _Preconditions:_ auth=out, step=email, googleConfigured=true (both GOOGLE_CLIENT_ID/SECRET set)
- _Steps:_
  1. User clicks 'Continue with Google' -> full-page nav to /api/auth/google/start?next=/account
  1. start route mints state+verifier, sets dc_oauth_state/verifier/next cookies (10-min), 302 to Google consent
  1. User approves on Google -> Google 302s to /api/auth/google/callback?code=...&state=...
  1. callback validates state (timing-safe) vs cookie, exchanges code (PKCE), verifies id_token (email + email_verified), resolveUserIdByEmail upserts user
  1. callback clears oauth cookies, sets dc_session, redirect(next=/account)
- _Ends:_ Authenticated on /account via Google; no password/OTP used

**S049 · Google OAuth with deep-link next preserved** — ✅ clear

- _Preconditions:_ auth=out, arriving at /signin?next=/audits/abc, googleConfigured=true
- _Steps:_
  1. SignInForm builds googleHref=/api/auth/google/start?next=%2Faudits%2Fabc
  1. User clicks 'Continue with Google' -> start stores sanitized next=/audits/abc in dc_oauth_next cookie, 302 to Google
  1. User approves -> callback reads dc_oauth_next, sanitizeNext keeps /audits/abc, sets session, redirect(/audits/abc)
- _Ends:_ Authenticated and landed on /audits/abc

**S050 · Google sign-in canceled (user clicks Deny / Cancel on consent)** — ✅ clear

- _Preconditions:_ auth=out, OAuth flow initiated, user declines on Google's screen
- _Steps:_
  1. Google 302s back to /api/auth/google/callback?error=access_denied
  1. callback sees url error param -> fail('oauth_denied'), clears oauth cookies, redirect /signin?error=oauth_denied
  1. page.tsx maps oauth_denied -> step=email with red alert 'Google sign-in was canceled.'
- _Ends:_ Back on /signin step=email with cancellation notice; can retry Google or use a code

**S051 · Google callback CSRF/state mismatch (or stale/expired oauth cookies)** — ⚠️ confusing

- _Preconditions:_ auth=out, callback hit with missing/mismatched state or code, or the 10-min dc_oauth_state cookie expired
- _Steps:_
  1. Browser hits /api/auth/google/callback missing code, or state != dc_oauth_state, or no cookie -> timingEqual fails
  1. callback -> fail('oauth_state'), clears oauth cookies, redirect /signin?error=oauth_state
  1. page.tsx renders step=email alert 'That Google sign-in didn’t verify — please try again.'
- _Ends:_ On /signin step=email; user must restart Google or use a code
- _Gap:_ If the user simply took >10 minutes on Google's screen, the oauth cookies expire and a legitimate sign-in is rejected as a state failure with no hint that the cause was a timeout — the only fix is to start over.

**S052 · Google token exchange / id_token verification fails** — ✅ clear

- _Preconditions:_ auth=out, valid state, but code exchange, id_token verify (bad sig/iss/aud, unverified email), or resolveUserIdByEmail throws
- _Steps:_
  1. callback passes state check, then validateAuthorizationCode / verifyGoogleIdToken / resolveUserIdByEmail throws
  1. catch -> fail('oauth_failed'), clears oauth cookies, redirect /signin?error=oauth_failed
  1. page.tsx shows alert 'We couldn’t finish Google sign-in — try again, or use a code.'
- _Ends:_ On /signin step=email; nudged to retry or use email OTP

**S053 · Google button clicked but OAuth env not configured** — ✅ clear

- _Preconditions:_ auth=out, googleConfigured FALSE at start route (env getters throw) — note the button only renders when both env vars are present, so this is the edge where presence-check and the throwing env.* getter diverge
- _Steps:_
  1. User reaches /api/auth/google/start (e.g. direct URL, or env half-configured) -> getGoogleProvider/createAuthorizationURL throws
  1. start route catch -> redirect /signin?error=oauth_unavailable
  1. page.tsx shows alert 'Google sign-in isn’t available right now — use a code instead.' on step=email
- _Ends:_ On /signin step=email steered to the email-OTP path

**S054 · Signed-in user with next=/signin (self-referential redirect guard)** — ✅ clear

- _Preconditions:_ auth=in, ?next=/signin (or /signin?...) supplied
- _Steps:_
  1. Authenticated user opens /signin?next=/signin -> getCurrentUser() returns user
  1. sanitizeNext rejects /signin target -> falls back to DEFAULT_NEXT (/account) -> redirect(/account)
- _Ends:_ On /account; no bounce loop

**S055 · Unknown error query param yields a silent (no-banner) signin page** — ⚠️ confusing

- _Preconditions:_ auth=out, URL carries ?error=<code> not in ERROR_COPY (e.g. a stale or hand-edited link)
- _Steps:_
  1. User lands on /signin?error=somethingelse -> page.tsx looks up ERROR_COPY[somethingelse] = undefined
  1. SignInForm receives no error prop -> no alert div rendered
  1. Page shows the normal step=email form with no explanation
- _Ends:_ On step=email, normal form, but the implied error context is dropped
- _Gap:_ Any error code outside the 7 mapped keys produces a clean page with no message, so a caller redirecting with an unmapped error gives the user zero feedback about why they were sent to /signin.

**S056 · next= carries an off-origin/javascript URL (open-redirect attempt)** — ✅ clear

- _Preconditions:_ auth=out (or in), ?next= is a malicious value like //evil.com, https://evil.com, or javascript:alert(1)
- _Steps:_
  1. User/attacker opens /signin?next=//evil.com -> sanitizeNext rejects protocol-relative/scheme/control-char values
  1. next collapses to /account; after OTP or Google success redirect goes to /account, never off-origin
- _Ends:_ Authenticated to /account; off-origin redirect neutralized

**S057 · Successful OTP for a brand-new email (auto-provisioned, no workspace)** — 🛑 dead end

- _Preconditions:_ auth=out, the verified email has never run an audit or checked out — no workspace row
- _Steps:_
  1. User completes email OTP for a never-seen address -> resolveUserIdByEmail upserts a fresh users row, kind=ok, cookie set, redirect(/account)
  1. /account getCurrentUser() succeeds but loadAccountSnapshot throws NoWorkspaceError
  1. page.tsx renders the 'Your trial is starting… Stripe is propagating your checkout' block + support mailto (does NOT redirect)
- _Ends:_ Authenticated but parked on a 'trial is starting' screen for a trial that was never started
- _Gap:_ A signed-in user with no workspace is shown a permanent 'Stripe is propagating your checkout' message that never resolves (no checkout happened) and offers no audit CTA or path forward except emailing support — the sign-in succeeded but lands nowhere usable (B2-adjacent).

### Entry point — checkout-to-account — Stripe Checkout (monitor subscription) success_url → /api/billing/redeem-success (redeems session_id, sets dc_session cookie) → 302 /account?welcome=1. Audit/rerun checkouts share the family but land on /audits or / instead. Scenarios cover happy redeem, webhook-propagation race (NoWorkspaceError + sub==null), redeem failures (no cookie → /signin bounce), refresh-during-propagation, and the closely-bound cancel/missing-session branches.

**S058 · Monitor checkout completes, webhook already propagated — happy welcome** — ✅ clear

- _Preconditions:_ auth=out at Checkout (no dc_session yet); subscription just created trialing; webhook checkout.session.completed already ran (workspace bound, stripeKeyEncrypted set, sub row exists); audit on file
- _Steps:_
  1. Complete Stripe Checkout with monitor trial -> Stripe 302s browser to /api/billing/redeem-success?welcome=1&session_id=cs_...
  1. redeem-success: redeemCheckoutSession returns kind='ok' -> setSessionCookie(userId) -> 302 /account?welcome=1
  1. /account page.tsx getCurrentUser() resolves user (cookie set) -> loadAccountSnapshot succeeds
  1. AccountView renders: welcome notice 'Trial started. 14 days, $29/mo after', headline 'Trial active.' (accent dot), 'Manage billing →', next scan armed + 'Latest run: open report ↗'
- _Ends:_ /account?welcome=1 fully rendered, trialing subscriber sees monitor armed

**S059 · Checkout completes but webhook still propagating — NoWorkspaceError holding screen** — ⚠️ confusing

- _Preconditions:_ auth=out at Checkout; redeem upserts user by email (cookie issuable) but checkout.session.completed webhook has NOT yet run bindWorkspaceForCheckout, so no workspace row exists for the user
- _Steps:_
  1. Complete Checkout -> /api/billing/redeem-success?welcome=1&session_id=cs_...
  1. redeem-success: resolveUserIdByEmail UPSERTs the user -> kind='ok' -> setSessionCookie -> 302 /account?welcome=1
  1. /account getCurrentUser() resolves user, loadAccountSnapshot -> getWorkspace returns null -> throws NoWorkspaceError
  1. page.tsx catches NoWorkspaceError -> renders static 'Your trial is starting…' block (Stripe is propagating your checkout … Refresh in a moment) with support mailto
- _Ends:_ /account?welcome=1 showing the static 'trial is starting' screen; no AccountView, no auto-refresh
- _Gap:_ Page never auto-refreshes/polls — user must manually reload to discover the workspace landed. The welcome=1 param is silently dropped (NoWorkspace branch ignores it). No timer, no spinner, no 'check again' button; only a passive 'Refresh in a moment' sentence.

**S060 · Refresh during propagation eventually resolves** — ✅ clear

- _Preconditions:_ Same as NoWorkspaceError holding screen; dc_session cookie already set (30d TTL); webhook lands a few seconds later
- _Steps:_
  1. User is on /account?welcome=1 'trial is starting' screen -> waits, manually reloads
  1. /account re-runs: getCurrentUser() still valid (cookie persists), webhook has now bound workspace -> loadAccountSnapshot succeeds
  1. AccountView renders normally; but welcome=1 still in URL -> 'Trial started.' notice shows even though several refreshes passed -> headline 'Trial active.'
- _Ends:_ /account?welcome=1 renders full trialing AccountView after manual refresh

**S061 · Checkout completes, workspace bound but sub row not yet written — 'Setting up your subscription…'** — ⚠️ confusing

- _Preconditions:_ auth=in via redeem cookie; workspace exists (stripeKeyEncrypted set, isStub=false); getSubscriptionForUser still returns null (sub upsert lags workspace binding)
- _Steps:_
  1. redeem-success kind='ok' -> cookie -> /account?welcome=1
  1. loadAccountSnapshot succeeds, subscription=null
  1. AccountView: welcome notice shows; subStatusMeta(null) -> headline 'Setting up your subscription…' (muted dot), detail 'Stripe hasn't finished propagating your checkout. Refresh in a few seconds.', Manage-billing HIDDEN (sub null)
- _Ends:_ /account?welcome=1 with 'Setting up your subscription…' header, no manage-billing button
- _Gap:_ This legitimate webhook-race state is visually IDENTICAL to B3 (a one-time-audit user who never subscribed): both render sub==null -> 'Setting up your subscription…'. The user can't tell 'still propagating' from 'never had a sub'. Again no auto-refresh — only passive copy.

**S062 · Stub workspace — Checkout email differs from audit email** — 🛑 dead end

- _Preconditions:_ auth=in via redeem cookie; sub exists (active/trialing) but workspace.stripeKeyEncrypted is falsy (isStub=true) because Checkout email != audit email, or user paid before ever running an audit
- _Steps:_
  1. redeem-success kind='ok' -> cookie -> /account?welcome=1
  1. loadAccountSnapshot succeeds, isStub = !stripeKeyEncrypted = true, sub present
  1. AccountView: red alert 'Your subscription is active, but the monitor has nothing to scan… Email support@driftcheck.io … Or run a fresh audit at the homepage using <email>.' headline e.g. 'Trial active.', Manage-billing visible, next scan 'Not armed', CSV re-upload HIDDEN (gated by !isStub)
- _Ends:_ /account?welcome=1 with stub alert; paying for a monitor that scans nothing
- _Gap:_ B2: the only recovery affordances are a mailto and a plain text Link to '/'. No real 'run an audit' button on /account. The alert hard-asserts an email mismatch even when the user simply paid before auditing, so the copy can misdiagnose the cause.

**S063 · Redeem throws (Stripe retrieve error) — session_redeem_failed swallowed** — ❌ broken

- _Preconditions:_ auth=out at Checkout; redeemCheckoutSession() throws (e.g. getStripe network error inside the try at redeem-success line 33)
- _Steps:_
  1. Complete Checkout -> /api/billing/redeem-success?welcome=1&session_id=cs_...
  1. redeem-success catch block -> 302 /account?error=session_redeem_failed (NO cookie set)
  1. /account getCurrentUser() returns null (no cookie) -> redirect /signin?next=/account
  1. /signin renders email-code form; the session_redeem_failed copy ('We couldn't confirm your checkout…') is NEVER shown
- _Ends:_ /signin?next=/account with no explanation; ERROR_COPY['session_redeem_failed'] never reaches the user
- _Gap:_ A paying customer who just completed Checkout is dumped on the sign-in form with zero context. The reassuring 'if your card was charged, email support' copy is unreachable because /account bounces unauthenticated users before rendering the error notice. Effective dead-end for a real payment.

**S064 · Redeem returns 'incomplete' / 'wrong_mode' / 'no_email' / 'invalid_session_id' — same silent bounce** — ❌ broken

- _Preconditions:_ auth=out; redeemCheckoutSession returns a non-ok, non-user_not_found kind (session not complete, mode != subscription, no email captured, or malformed session_id)
- _Steps:_
  1. /api/billing/redeem-success?session_id=... -> redeemCheckoutSession returns e.g. kind='incomplete'
  1. redeem-success: not 'ok', not 'user_not_found' -> fallthrough -> 302 /account?error=session_redeem_failed (NO cookie)
  1. /account getCurrentUser() null -> redirect /signin?next=/account
  1. /signin form shown, no error context
- _Ends:_ /signin?next=/account; user sees a generic sign-in form
- _Gap:_ All distinct failure modes collapse to one unreachable 'session_redeem_failed' message, then a /signin bounce. 'incomplete' specifically can mean the user genuinely abandoned Stripe, but the cancel_url (/upgrade?canceled=1) is the intended path; a malformed return hits this swallowed branch instead.

**S065 · Redeem returns user_not_found — webhook_pending swallowed** — ❌ broken

- _Preconditions:_ auth=out; redeemCheckoutSession returns kind='user_not_found' (test-injected / structurally near-impossible in prod since default resolveUserIdByEmail upserts)
- _Steps:_
  1. /api/billing/redeem-success?session_id=... -> kind='user_not_found'
  1. redeem-success -> 302 /account?error=webhook_pending (NO cookie set)
  1. /account getCurrentUser() null -> redirect /signin?next=/account
  1. /signin form; 'Stripe is still propagating … Refresh in a few seconds' copy never shown
- _Ends:_ /signin?next=/account; webhook_pending copy unreachable
- _Gap:_ Same no-cookie-then-bounce defect as session_redeem_failed. The 'refresh in a few seconds' guidance is meaningless on /signin and the user can never reach it anyway.

**S066 · Success URL hit with no session_id — bounces toward /upgrade then home** — ⚠️ confusing

- _Preconditions:_ auth=out; user lands on /api/billing/redeem-success without session_id (manual nav, stripped param, or a malformed success_url)
- _Steps:_
  1. GET /api/billing/redeem-success (no session_id) -> 302 /upgrade
  1. /upgrade page-gate: no audit_run param -> (DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE off) redirect /?from=upgrade&reason=no_audit
  1. Landing renders; BANNER_COPY has NO entry for reason=no_audit -> no banner shown
- _Ends:_ Landing page '/' with from=upgrade&reason=no_audit in URL and zero on-screen explanation
- _Gap:_ Double silent bounce (redeem-success -> /upgrade -> /). The /upgrade gate uses reason=no_audit which the landing's BANNER_COPY doesn't map, so the user gets no message about why they ended up back on the homepage.

**S067 · Logged-in user re-opens the success link (replay) — re-redeems cleanly** — ✅ clear

- _Preconditions:_ auth=in (already has valid dc_session from the first redeem); same session_id still within ~24h bearer window; workspace + sub already exist
- _Steps:_
  1. User revisits /api/billing/redeem-success?welcome=1&session_id=cs_... (bookmark / back button)
  1. redeemCheckoutSession re-fetches session -> kind='ok' (idempotent, session still complete) -> setSessionCookie again -> 302 /account?welcome=1
  1. /account renders full AccountView with the welcome notice again
- _Ends:_ /account?welcome=1 rendered; welcome banner reappears on every replay
- _Gap:_ Replay is safe (idempotent upsert), but the 'Trial started.' welcome notice re-shows every time the URL is reopened within 24h since it is purely URL-param driven, which can read as a duplicate trial.

**S068 · Direct /account visit with an existing valid cookie (return visit, no checkout)** — ✅ clear

- _Preconditions:_ auth=in (dc_session from a prior redeem, up to 30d old); workspace + sub exist; no welcome/error params
- _Steps:_
  1. User navigates directly to /account (typed URL or old bookmark, NOT from landing nav which lacks an Account link per B1)
  1. getCurrentUser() resolves -> loadAccountSnapshot succeeds
  1. AccountView renders status header + monitor + findings + history; no welcome/reuploaded/error notices
- _Ends:_ /account rendered for a returning authenticated user
- _Gap:_ B1-adjacent: this works only if the user already knows the /account URL. The landing nav hardcodes 'Sign In' and offers no path here, so a returning subscriber typically can't navigate to /account from '/'.

**S069 · Checkout cookie expired (>30d) then opens a dashboard email link to /account** — ✅ clear

- _Preconditions:_ auth=out (dc_session expired or cleared); user clicks a monitor digest email link to /account; optional ?email= hint
- _Steps:_
  1. GET /account (no valid cookie) -> getCurrentUser() null
  1. page.tsx builds /signin?next=/account (+ email= if hinted) -> redirect
  1. /signin renders prefilled email-code form; user requests OTP / Continue with Google
  1. On verify -> dc_session set -> redirect back to next=/account -> AccountView renders
- _Ends:_ /account rendered after re-auth via OTP or Google

**S070 · Manage billing from /account — portal round-trip** — ✅ clear

- _Preconditions:_ auth=in; sub exists (any status with a customer id); not sandbox
- _Steps:_
  1. On /account user clicks 'Manage billing →' (form -> openCustomerPortalAction)
  1. Action resolves customerId via getSubscriptionCustomerIdForUser -> creates Stripe Billing Portal session -> redirect to hosted portal URL (return_url /account)
  1. User changes/cancels in portal -> Stripe returns to /account; webhook updates the sub row asynchronously
  1. /account re-renders with updated status (may lag until webhook lands)
- _Ends:_ Back on /account after the billing portal; status reflects change once webhook propagates
- _Gap:_ Portal changes (e.g. cancel) propagate via webhook, so /account can briefly show the pre-change status on immediate return. No 'updating…' indicator.

**S071 · Manage billing fails — portal_unavailable (this one IS visible)** — ✅ clear

- _Preconditions:_ auth=in; subscription lookup throws or returns null customerId, OR Stripe portal session create throws
- _Steps:_
  1. Click 'Manage billing →' -> openCustomerPortalAction
  1. getSubscriptionCustomerIdForUser throws or returns null -> redirect /account?error=portal_unavailable
  1. /account getCurrentUser() still valid (cookie intact) -> AccountView renders with red alert 'Couldn't open the billing portal. Try again, or email support@driftcheck.io.'
- _Ends:_ /account?error=portal_unavailable with a visible alert
- _Gap:_ none — contrast with redeem-success errors: this error redirect keeps the user authenticated, so unlike session_redeem_failed/webhook_pending the message actually renders.

**S072 · Logged-in user with NO workspace ever (OTP/Google straight to /account)** — 🛑 dead end

- _Preconditions:_ auth=in via OTP or Google sign-in; user never ran an audit or completed a monitor checkout, so no workspace row exists
- _Steps:_
  1. User signs in -> redirected to next=/account (or types /account)
  1. loadAccountSnapshot -> getWorkspace null -> NoWorkspaceError
  1. page.tsx renders the static 'Your trial is starting… Stripe is propagating your checkout' screen + support mailto
- _Ends:_ /account permanently showing 'trial is starting' for a user who has no trial and no workspace
- _Gap:_ The NoWorkspace branch ALWAYS frames the empty state as a checkout in flight. A signed-in user with no checkout sees a trial-starting screen that will never resolve, with no audit CTA — only 'refresh' or email support. Most severe B2 manifestation: cannot start anything from /account.

**S073 · Monitor checkout canceled at Stripe — returns to /upgrade, not /account** — ✅ clear

- _Preconditions:_ auth=out; user clicks cancel/back on Stripe Checkout for the monitor; auditRunId was carried into the session
- _Steps:_
  1. On Stripe Checkout user cancels -> Stripe 302s to cancel_url /upgrade?audit_run=<uuid>&canceled=1
  1. /upgrade page-gate: audit_run present + valid -> renders form
  1. Shows status notice 'Checkout canceled — nothing was charged. Pick up where you left off below.' with the prefilled (readonly) email + 'Start the 14-day trial'
- _Ends:_ /upgrade with canceled notice and the form re-presented
- _Gap:_ none — this is the designed cancel path (distinct from the swallowed redeem 'incomplete' branch). User never reaches /account, which is correct since no sub was created.

**S074 · Welcome param present but findings/history empty (clean trialing account)** — ⚠️ confusing

- _Preconditions:_ auth=in via redeem; sub trialing; workspace bound; audit completed with zero findings
- _Steps:_
  1. redeem-success ok -> /account?welcome=1
  1. loadAccountSnapshot: sub trialing, hasAudit true, topFindings=[], auditHistory has the clean run
  1. AccountView: welcome notice, 'Trial active.', §02 Top findings HIDDEN (length 0), §03 Audit history shows the clean run (0 findings, '—' at risk), scan armed
- _Ends:_ /account?welcome=1 clean trialing view with history but no findings section
- _Gap:_ No positive 'no leaks found / audit ran clean' affirmation on /account (that affirmation lives only on /audits/[runId]). The absent findings section next to a present history row can read as 'did the audit even run?' for a brand-new subscriber.

**S075 · Audit-checkout success accidentally treated as account entry** — ✅ clear

- _Preconditions:_ auth=out; user bought a paid ENTRY audit ($12.99/$20), NOT the monitor; success_url is /api/billing/audit-success
- _Steps:_
  1. Complete paid-audit Checkout -> /api/billing/audit-success?session_id=cs_...
  1. processPaidAuditSuccess kind='fulfilled' -> fires deferred recon->pdf->email pipeline -> 302 /audits/{auditRunId} (NO session cookie issued)
  1. User lands on the live audit status page, NOT /account; no dc_session created
- _Ends:_ /audits/{runId} live scan page; user is NOT authenticated and has no /account
- _Gap:_ Intentional divergence (a one-time-audit buyer is not an /account holder), but worth flagging for this entry point: a paid-audit customer never gets a session and therefore can never reach /account, even though /account exists. No nudge toward creating an account.

**S076 · Audit-checkout payment verified but pipeline fire threw — paid_pending** — ✅ clear

- _Preconditions:_ auth=out; paid entry audit; payment verified but processPaidAuditSuccess returns kind='pending' (pipeline fire threw)
- _Steps:_
  1. /api/billing/audit-success?session_id=... -> outcome.kind='pending'
  1. 302 /audits/{auditRunId}?paid_pending=1
  1. Audit status page shows info banner 'Payment received — your audit is running now'; webhook backstop fires the pipeline; PDF arrives by email
- _Ends:_ /audits/{runId}?paid_pending=1 reassurance banner
- _Gap:_ none for this surface — but again no /account is ever created, so this paid customer has no dashboard entry point.

### Entry point — account-no-monitor — signed-in user on /account with no active subscription (sub === null), stub or real workspace, with or without a prior audit. B2 (no real "run an audit" action) + B3 (monitor UI shown with no monitor) territory.

**S077 · Land on /account, no sub + no audit (clean real workspace) — misleading 'Setting up your subscription'** — ⚠️ confusing

- _Preconditions:_ auth=in; subscription=none (sub null); workspace=real but hasAudit=false; never checked out
- _Steps:_
  1. User opens /account -> page.tsx getCurrentUser() returns user, loadAccountSnapshot succeeds
  1. AccountView renders: eyebrow 'Continuous monitor', headline 'Setting up your subscription…' (sub null -> muted dot), detail 'Stripe hasn't finished propagating your checkout. Refresh in a few seconds.'
  1. Manage billing button is hidden (sub null)
  1. Next scan column shows 'Not armed' + 'Run your first audit to start the monitor.'
  1. §01 shows 'Run your first audit to start the monitor.' with inline homepage link; CSV re-upload form hidden (hasAudit=false)
- _Ends:_ User sits on /account being told a subscription/checkout is propagating that never existed; only exit is the inline 'homepage' Link.
- _Gap:_ B3: sub===null renders 'Setting up your subscription…' + 'Stripe hasn't finished propagating' even when the user never started any checkout — indistinguishable from a real webhook race. No 'you have no monitor / start one' framing.

**S078 · Click the inline 'homepage' link to start first audit** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none; hasAudit=false; real workspace
- _Steps:_
  1. From §01 ('Run your first audit…'), user clicks the inline <Link href="/"> 'homepage'
  1. Browser navigates to / (landing) -> lands at top of page, no modal auto-opens
  1. Landing nav still shows 'Pricing · Sign In · ThemeToggle' (B1) — no 'Account' affordance
  1. User must scroll to #pricing and click a pricing card (Audit $12.99 / Audit+Data $20 / Monitor) to open the audit modal
- _Ends:_ User is on landing, must self-navigate to pricing and open the modal to actually start an audit.
- _Gap:_ B2: the only 'run an audit' affordance from /account is a bare text link to '/'; it doesn't deep-link to #pricing or auto-open the modal, and the landing greets the logged-in user as anonymous ('Sign In').

**S079 · Land on /account with completed audit but no sub (post-paid-audit, never bought monitor)** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none; workspace=real with stripeKeyEncrypted; hasAudit=true; latest run completed
- _Steps:_
  1. User opens /account -> snapshot loads with hasAudit=true, latestAuditRunId set, sub=null
  1. Headline renders 'Setting up your subscription…' under 'Continuous monitor' eyebrow (sub null)
  1. Next scan shows armed dot + nextScanAt + 'Latest run: open report ↗' link
  1. §01 renders the CSV re-upload form (hasAudit && !isStub): file input + 'Stage for next scan' button
  1. §02 Top findings + §03 Audit history populated
- _Ends:_ A one-time-audit customer sees the full continuous-monitor apparatus (armed scan, CSV re-upload, 'Setting up your subscription…') implying a subscription that does not exist.
- _Gap:_ B3 at its starkest: the entire monitor UI + 'Setting up your subscription…' shows for a user who never subscribed; the armed 'Next scan' implies nightly scanning that won't run without a sub.

**S080 · Open the latest completed report from /account** — ✅ clear

- _Preconditions:_ auth=in; sub=none; hasAudit=true; latestAuditRunId not null (completed run)
- _Steps:_
  1. User clicks 'Latest run: open report ↗' in the Next scan column
  1. Navigates to /audits/{latestAuditRunId} -> AuditStatus polls, renders completed dashboard (findings or 'No silent leaks found')
  1. Report shows 'Start nightly monitoring — $29/mo' CTA -> /upgrade?audit_run={runId}, and 'Download the full PDF'
- _Ends:_ User views their completed report; can upsell into the monitor from there.

**S081 · Re-upload CSV on /account with a valid Stripe key (real, non-stub, hasAudit)** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none; workspace.stripeKeyEncrypted present; hasAudit=true; isStub=false
- _Steps:_
  1. User clicks the 'Re-upload your CSV' file input, picks a valid <10MB CSV
  1. Clicks 'Stage for next scan' -> reuploadCsvAction: parses CSV, encrypts, uploads, inserts new audits row
  1. Action redirects to /account?reuploaded=1 -> green notice 'CSV uploaded. The next nightly scan (06:00 UTC) will use it.'
- _Ends:_ New CSV staged; success notice shown. But with sub=null, no nightly tick will scan it (monitor requires an active subscription).
- _Gap:_ B3-adjacent: a sub-less user can stage a CSV and is told 'the next nightly scan will use it', but the nightly monitor only runs for subscribers — false promise of scanning with no subscription.

**S082 · Re-upload CSV — pick no file / empty file** — ✅ clear

- _Preconditions:_ auth=in; sub=none; isStub=false; hasAudit=true
- _Steps:_
  1. User clicks 'Stage for next scan' without choosing a file (or chooses 0-byte file)
  1. Native required attr blocks empty submit; if bypassed, reuploadCsvAction sees csv not a File or size 0 -> redirect /account?error=csv_missing
  1. Page renders alert notice 'Pick a CSV file before clicking Upload.'
- _Ends:_ Back on /account with csv_missing error notice; form still present to retry.

**S083 · Re-upload CSV — file over 10MB** — ✅ clear

- _Preconditions:_ auth=in; sub=none; isStub=false; hasAudit=true
- _Steps:_
  1. User selects a CSV > MAX_CSV_BYTES (10MB) and clicks 'Stage for next scan'
  1. reuploadCsvAction: size > MAX_CSV_BYTES -> redirect /account?error=csv_too_large
  1. Page renders alert 'CSV exceeds the 10 MB limit.'
- _Ends:_ Back on /account with csv_too_large error; retry possible.

**S084 · Re-upload CSV — malformed/unparseable CSV** — ✅ clear

- _Preconditions:_ auth=in; sub=none; isStub=false; hasAudit=true
- _Steps:_
  1. User selects a CSV with broken structure and clicks 'Stage for next scan'
  1. reuploadCsvAction: parseCsv throws -> redirect /account?error=csv_malformed
  1. Page renders alert 'We couldn't parse that CSV. Check headers + try again, or email support.'
- _Ends:_ Back on /account with csv_malformed error; retry possible.

**S085 · Stub workspace + active sub (email mismatch / paid-before-audit) — merge guidance** — ⚠️ confusing

- _Preconditions:_ auth=in; subscription EXISTS (e.g. active/trialing); workspace.stripeKeyEncrypted absent (isStub=true); hasAudit may be false
- _Steps:_
  1. User opens /account -> isStub=true AND sub truthy -> red alert renders: 'Your subscription is active, but the monitor has nothing to scan… email mismatch… Email support@driftcheck.io … Or run a fresh audit at the homepage using the email <user>.'
  1. Headline reflects sub status (e.g. 'Active subscription.' / 'Trial active.'), Manage billing button visible
  1. Next scan shows 'Not armed' (hasAudit false) or armed if a prior audits row exists; CSV re-upload form HIDDEN (gated by !isStub)
  1. User's only recovery actions: mailto support link, or the inline 'the homepage' Link
- _Ends:_ Paying user is told the monitor scans nothing; can only email support or go to homepage to re-run an audit.
- _Gap:_ B2: recovery is only a text homepage link + support mailto — no real 'run an audit' button. Copy assumes an email mismatch, but this is also the normal paid-before-audit path, so it may misdiagnose.

**S086 · Stub workspace, sub still null (paid before audit, webhook race) — stub alert suppressed** — ⚠️ confusing

- _Preconditions:_ auth=in; subscription=none (sub null); workspace exists but isStub=true (no stripeKeyEncrypted); hasAudit=false
- _Steps:_
  1. User opens /account -> isStub=true BUT sub is null, so the stub alert ({isStub && sub}) does NOT render
  1. Headline 'Setting up your subscription…' (sub null), detail 'Stripe hasn't finished propagating…', Manage billing hidden
  1. Next scan 'Not armed' + 'Run your first audit to start the monitor.'; CSV re-upload hidden (!hasAudit and isStub)
  1. Only exit: inline 'homepage' Link
- _Ends:_ User on /account with zero explanation of stub state; just the generic 'Setting up your subscription…' and a homepage link.
- _Gap:_ The stub-merge guidance is gated on sub being truthy, so a stub workspace whose sub hasn't propagated gets no merge hint at all — only the generic propagating message that may never resolve.

**S087 · No workspace row at all (valid cookie, never audited or paid) — permanent dead-end** — 🛑 dead end

- _Preconditions:_ auth=in (OTP/Google straight to /account); no workspace row; sub=none; audit=none
- _Steps:_
  1. User opens /account -> loadAccountSnapshot throws NoWorkspaceError -> page catches, sets noWorkspace=true
  1. page.tsx renders the '§ Setting up / Your trial is starting…' block: 'Stripe is propagating your checkout… Refresh in a moment.' + support mailto
  1. AccountView never renders — no nav, no Sign Out, no audit CTA, no pricing link
- _Ends:_ User is stuck on a 'trial is starting' screen for a trial that will never start; only affordance is the support@ mailto.
- _Gap:_ B2 most severe: a signed-in user with no workspace is told a checkout is propagating (false) and given no way to start an audit or reach billing — only email support or refresh forever.

**S088 · Sign out from /account** — ✅ clear

- _Preconditions:_ auth=in; sub=none; any workspace state where AccountView renders (not the NoWorkspace dead-end)
- _Steps:_
  1. User clicks 'Sign Out' in the nav -> signOutAction clears the session cookie
  1. Redirects to / (landing)
  1. Landing nav shows 'Pricing · Sign In · ThemeToggle' (now correctly logged out)
- _Ends:_ User is signed out and on the landing page as an anonymous visitor.

**S089 · Latest audit pending/running, no sub — armed monitor with no openable report** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none; workspace real; audits row exists (hasAudit=true) but latest run is pending or running; getLatestCompletedRunId=null
- _Steps:_
  1. User opens /account -> hasAudit=true (audits row exists) so monitor shows 'armed' + nextScanAt + 'Nightly check · 06:00 UTC'
  1. latestAuditRunId is null (no completed run) -> 'Latest run: open report ↗' link is HIDDEN
  1. §01 CSV re-upload form renders (hasAudit && !isStub); §02 findings empty -> hidden; §03 history empty -> hidden (only completed runs listed)
  1. Headline 'Setting up your subscription…' (sub null)
- _Ends:_ Monitor reads 'armed' but there is no completed run to open and no live progress; the in-flight audit is invisible on /account.
- _Gap:_ /account cannot reflect 'a scan is running right now' — hasAudit=true drives an 'armed' monitor + CSV form while no report link exists; the only live view is the /audits/[runId] URL the user must already hold.

**S090 · Latest audit FAILED, no sub — failure invisible on /account** — ❌ broken

- _Preconditions:_ auth=in; sub=none; workspace real; audits row exists (hasAudit=true); latest run status=failed; no completed run
- _Steps:_
  1. User opens /account -> hasAudit=true -> Next scan shows 'armed' + nextScanAt
  1. getLatestCompletedRunId=null (failed excluded) -> no 'open report' link
  1. §03 Audit history empty (only completed runs listed) -> the failed run never appears
  1. §01 CSV re-upload form renders; headline 'Setting up your subscription…'
- _Ends:_ A failed audit is completely invisible: no error, no history row, no report link — but the monitor claims to be 'armed'.
- _Gap:_ Failed runs are excluded from history and from latestCompletedRunId, so /account surfaces no signal that the audit failed; user has no path to retry except re-navigating to the homepage.

**S091 · Manage billing attempted while sub=null (button hidden, but action reachable on stub-with-sub)** — 🛑 dead end

- _Preconditions:_ auth=in; sub=none -> Manage billing button NOT rendered in the no-sub case
- _Steps:_
  1. User looks for a billing/subscribe control on /account
  1. With sub=null the 'Manage billing →' button is hidden entirely (only rendered when sub truthy)
  1. No 'Start the monitor' / 'Subscribe' button exists on /account at all
- _Ends:_ User has no on-page way to start a subscription from /account; must go to homepage pricing or open a completed report's /upgrade CTA.
- _Gap:_ B2/B3: /account shows 'Continuous monitor' framing but offers NO subscribe/upgrade button when there is no sub — the upgrade path only exists on the homepage pricing cards or the /audits/[runId] report CTA.

**S092 · Re-upload CSV on a stub workspace that somehow exposes the form (action-level guard)** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none/any; workspace.stripeKeyEncrypted absent (isStub=true); hasAudit=true (audits row exists)
- _Steps:_
  1. Form is normally hidden (gated by !isStub); but if reuploadCsvAction is invoked directly, it checks workspace.stripeKeyEncrypted
  1. stripeKeyEncrypted absent -> redirect /account?error=need_stripe_key
  1. Page renders alert 'Add your Stripe key by running an audit first; the monitor scans against it.'
- _Ends:_ Back on /account with need_stripe_key error; user is told to run an audit first.
- _Gap:_ The error nudges 'run an audit first' but provides no button to do so from this notice — same B2 missing-action gap; user must find the homepage link.

**S093 · Open report when LIBSODIUM key unset / upload backend misconfigured during re-upload** — ✅ clear

- _Preconditions:_ auth=in; sub=none; isStub=false; hasAudit=true; server missing LIBSODIUM_RECIPIENT_PUBLIC_KEY or storage misconfigured
- _Steps:_
  1. User stages a valid CSV and clicks 'Stage for next scan'
  1. reuploadCsvAction: missing public key -> redirect /account?error=not_configured; or encrypt/upload/insert throws -> /account?error=reupload_failed
  1. Page renders alert 'The server isn't configured for uploads here…' or 'Upload failed mid-flight. Try again…'
- _Ends:_ Back on /account with not_configured or reupload_failed alert; CSV not staged.

**S094 · Refresh loop chasing 'Setting up your subscription…' that never resolves** — 🔁 loop

- _Preconditions:_ auth=in; sub=none permanently (no checkout ever); workspace real with hasAudit true or false
- _Steps:_
  1. User reads 'Setting up your subscription…' + 'Refresh in a few seconds' and refreshes /account
  1. Snapshot reloads identically (sub still null) -> same headline + same 'Stripe hasn't finished propagating' detail
  1. User refreshes again expecting it to clear; it never does because no subscription is propagating
- _Ends:_ User stuck refreshing /account waiting for a subscription that will never appear.
- _Gap:_ B3: the 'Refresh in a few seconds' copy implies a transient webhook race, but for a never-subscribed user it is a permanent state — the UI gives no terminal explanation or subscribe CTA, inviting an endless refresh.

**S095 · Return to homepage via wordmark, get treated as anonymous (B1)** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=none; any AccountView state
- _Steps:_
  1. User clicks the 'Driftcheck home' wordmark in the /account nav
  1. Navigates to / (landing)
  1. Landing nav hardcodes 'Sign In' (page.tsx:213) with no getCurrentUser() check -> logged-in user sees 'Sign In', no 'Account' link back
- _Ends:_ Authenticated user is on the landing page with no visible path back to /account; nav invites them to 'Sign In' as if anonymous.
- _Gap:_ B1: landing nav is hardcoded 'Sign In' and never reads the session even though page.tsx is a server component that could call getCurrentUser(); returning users have no 'Account' affordance.

### Entry point — account-active-monitor — Signed-in user with an active $29/mo subscription, at least one completed audit on file (hasAudit=true), non-stub workspace (stripeKeyEncrypted present), and ≥1 unacknowledged finding. Landing on /account via AccountView.

**S096 · Re-upload a fresh CSV to stage for the next nightly scan (happy path)** — ✅ clear

- _Preconditions:_ auth=in; sub=active; hasAudit=true; isStub=false; findings>0; isSandbox=false
- _Steps:_
  1. On /account, scroll to '§ 01 · Update the monitor' -> heading reads 'Re-upload your CSV anytime.'
  1. Click 'Re-upload your CSV' file input, pick a valid <10MB .csv -> file attached to the form
  1. Click 'Stage for next scan →' -> reuploadCsvAction runs: getCurrentUser ok, workspace ok, stripeKeyEncrypted present, parseCsv ok, encrypt+upload+insert new audits row succeeds
  1. Server redirects to /account?reuploaded=1 -> green notice 'CSV uploaded. The next nightly scan (06:00 UTC) will use it.'
- _Ends:_ New audits row staged; monitor will scan it at 06:00 UTC; /account shows reuploaded banner

**S097 · Re-upload a malformed / oversized CSV** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=active; hasAudit=true; isStub=false; isSandbox=false
- _Steps:_
  1. Attach a CSV that is empty, >10MB, or unparseable -> file accepted client-side (input has no content validation)
  1. Click 'Stage for next scan →' -> reuploadCsvAction redirects to /account?error=csv_missing | csv_too_large | csv_malformed
  1. /account renders ERROR_COPY alert (e.g. 'CSV exceeds the 10 MB limit.' or 'We couldn't parse that CSV. Check headers + try again, or email support.')
- _Ends:_ No new audits row; user back on /account with an error notice, original CSV unchanged
- _Gap:_ csv_missing/malformed copy is generic; there is no inline field validation or header-mapping help on /account like the homepage intake has (IntakeMappingTable). A non-canonical CSV that the homepage would let the user map is silently rejected as 'malformed' here with no remediation.

**S098 · Open the latest completed audit report from the Next-scan card** — ✅ clear

- _Preconditions:_ auth=in; sub=active; hasAudit=true; latestAuditRunId!=null; isStub=false
- _Steps:_
  1. In the 'Next scan' card, click 'Latest run: open report ↗' -> navigates to /audits/{latestAuditRunId}
  1. AuditStatus island polls /api/audit-runs/{id}; status=completed -> renders CompletedReport (severity donut, KPI strip, detector bars, top-finding cards)
- _Ends:_ On /audits/{runId} viewing the full completed report

**S099 · Open the report, then return to account — no in-app back link** — 🛑 dead end

- _Preconditions:_ auth=in; sub=active; hasAudit=true; latestAuditRunId!=null
- _Steps:_
  1. Click 'Latest run: open report ↗' -> /audits/{runId} completed report
  1. Look for a way back to /account -> header offers only 'Driftcheck home' (->/) and 'Run another audit' (->/); no 'Account' or 'Back to account' link
  1. Click 'Driftcheck home' -> lands on '/' where nav still hardcodes 'Sign In' (B1), so no visible path back to /account
- _Ends:_ User on landing page with no surfaced route back to /account except typing the URL or browser Back
- _Gap:_ B1: /audits/[runId] and '/' have no authenticated 'Account' nav link. A signed-in user who opens a report has no in-app way back to /account.

**S100 · Try to acknowledge / dismiss a finding from the Top findings list** — 🛑 dead end

- _Preconditions:_ auth=in; sub=active; hasAudit=true; findings>0 (section '§ 02 · Top findings' renders N unacknowledged)
- _Steps:_
  1. Scroll to '§ 02 · Top findings' -> see up to 5 FindingRow items (category label, masked id, $ impact, severity badge)
  1. Attempt to acknowledge or dismiss a finding -> FindingRow renders no button/checkbox/link; rows are read-only display only
- _Ends:_ Finding stays 'unacknowledged' forever from the UI; count never decreases except via DB
- _Gap:_ No ack/dismiss UI exists anywhere despite acknowledgedAt/dismissedAt columns being queried (filtered on). The entry-point action 'ack findings' is unbuildable in the current app — the only way a finding leaves the list is a manual DB write. CLAUDE.md lists 'Dashboard with ack/dismiss' as still-TODO.

**S101 · Open the Stripe Billing Portal to manage billing** — ✅ clear

- _Preconditions:_ auth=in; sub=active (sub!=null); isSandbox=false
- _Steps:_
  1. In the 'Continuous monitor' statement ('Active subscription.' green dot, 'Next bill: <date> — $29.'), click 'Manage billing →'
  1. openCustomerPortalAction runs: getSubscriptionCustomerIdForUser ok -> Stripe billingPortal.sessions.create with return_url {origin}/account
  1. 302 to Stripe-hosted portal -> user manages payment method / invoices
- _Ends:_ On Stripe's hosted Billing Portal; return_url points back to /account

**S102 · Cancel the subscription via the Stripe portal, then return to account** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=active; isSandbox=false
- _Steps:_
  1. Click 'Manage billing →' -> Stripe portal
  1. In Stripe portal choose Cancel subscription (typically cancel-at-period-end) -> Stripe fires customer.subscription.updated -> billing webhook updates the subscriptions row
  1. Click portal 'Return' -> back to /account (return_url)
  1. /account re-renders: if cancelAtPeriodEnd=true -> headline 'Canceling at period end.' (muted) + 'Access ends <date>. No further charges.'; 'Manage billing →' still shown
- _Ends:_ Subscription marked canceling; /account reflects 'Canceling at period end.'; monitor still armed
- _Gap:_ Race: if the webhook hasn't propagated when return_url loads, /account still shows 'Active subscription.' with no signal a cancel is pending. Also the monitor 'Next scan' stays 'armed' even when canceling/canceled, implying scans continue after access ends.

**S103 · Portal session fails to open (Stripe error or lookup failure)** — ✅ clear

- _Preconditions:_ auth=in; sub=active; isSandbox=false; Stripe portal create or customer lookup throws
- _Steps:_
  1. Click 'Manage billing →' -> openCustomerPortalAction: getSubscriptionCustomerIdForUser throws OR returns null OR billingPortal.sessions.create throws
  1. Redirect to /account?error=portal_unavailable -> alert 'Couldn't open the billing portal. Try again, or email support@driftcheck.io.'
- _Ends:_ Back on /account with a portal-unavailable alert; subscription unchanged

**S104 · Look for a way to start a brand-new audit from /account** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=active; hasAudit=true; isStub=false
- _Steps:_
  1. Want to run a NEW audit (different Stripe account or fresh pull), not just re-scan the staged CSV
  1. Scan /account for a 'Run an audit' button -> none exists; '§ 01' only offers CSV re-upload (re-scan of existing key/CSV)
  1. Because hasAudit=true, the 'Run your first audit … homepage' text link is NOT rendered -> there is no homepage link in the monitor section at all in this state
  1. Only escape: click 'Driftcheck home' wordmark -> '/' -> open a pricing card -> audit modal
- _Ends:_ User must leave to '/' and re-enter intake from scratch; /account provides no first-class 'new audit' action
- _Gap:_ B2: /account has no real 'run an audit' button. In the hasAudit=true state the only homepage link (the 'Run your first audit' subtext) is hidden, so the sole path to a new audit is the wordmark logo — not an obvious affordance.

**S105 · Review audit history and reopen an older report** — ✅ clear

- _Preconditions:_ auth=in; sub=active; auditHistory.length>0 (≥1 completed run)
- _Steps:_
  1. Scroll to '§ 03 · Audit history' -> table of completed runs (Date / Findings / At risk / Report)
  1. Click 'open report ↗' on any row -> /audits/{r.id} -> AuditStatus polls and renders that run's completed report
- _Ends:_ Viewing a historical completed audit report
- _Gap:_ Only status='completed' runs appear. Any re-uploaded CSV that produced a failed/pending run, or a monitor scan, is invisible in history — a returning user can't tell whether their last re-upload actually ran.

**S106 · Sign out from the account nav** — ✅ clear

- _Preconditions:_ auth=in; sub=active; isSandbox=false
- _Steps:_
  1. In the header, click 'Sign Out' -> signOutAction clears the dc_session cookie
  1. Redirect to '/' -> landing page; nav now correctly shows 'Sign In' (user is logged out)
- _Ends:_ Logged out, on landing page

**S107 · Download the full PDF from the opened report** — ✅ clear

- _Preconditions:_ auth=in; sub=active; latestAuditRunId!=null; run completed with hasPdf=true
- _Steps:_
  1. From /account click 'Latest run: open report ↗' -> /audits/{runId} completed report
  1. In the CTA row click 'Download the full PDF' -> opens /api/audit-runs/{runId}/pdf in a new tab (re-mints signed URL on each click)
- _Ends:_ PDF opens/downloads in a new tab

**S108 · Report opened while PDF still rendering** — ✅ clear

- _Preconditions:_ auth=in; sub=active; latestAuditRunId points at a run completed seconds ago; hasPdf=false
- _Steps:_
  1. Click 'Latest run: open report ↗' -> /audits/{runId}; status=completed but report block or PDF lagging
  1. CTA row shows '⟳ Rendering your PDF…' spinner instead of a download button; island keeps polling every 5s until hasPdf && pdfDownloadUrl
- _Ends:_ Report visible; download appears once PDF finishes rendering

**S109 · Click the report CTA 'Start nightly monitoring' while already subscribed** — ❌ broken

- _Preconditions:_ auth=in; sub=active (already paying $29/mo); on /audits/{runId} completed report
- _Steps:_
  1. In the report CTA row, click 'Start nightly monitoring — $29/mo' -> navigates to /upgrade?audit_run={runId}
  1. /upgrade renders the trial-checkout form ('Start the 14-day trial') with no check that the user already has an active sub
  1. Submitting opens a Stripe Checkout for a second monitor subscription
- _Ends:_ Active subscriber is invited to start (and can complete) a duplicate $29/mo subscription
- _Gap:_ The completed-report CTA always shows 'Start nightly monitoring' regardless of subscription state, and /upgrade has no already-subscribed guard. An active subscriber can be double-charged for a second monitor.

**S110 · Re-upload while the workspace is a stub (key+sub on a different workspace)** — ❌ broken

- _Preconditions:_ auth=in; sub=active (lives on an older workspace); newest workspace has no stripeKeyEncrypted -> isStub=true
- _Steps:_
  1. /account renders the red stub alert 'Your subscription is active, but the monitor has nothing to scan…'
  1. Because the CSV section is gated by !isStub, the 'Re-upload your CSV' form is HIDDEN; only recovery offered is a mailto support link + a text 'the homepage' link
  1. If a stub form were somehow submitted, reuploadCsvAction would redirect /account?error=need_stripe_key
- _Ends:_ Paying customer cannot stage a CSV; only fixes are emailing support or re-auditing from '/'
- _Gap:_ B2 + merge gap: an active subscriber on a stub workspace pays $29/mo for a monitor that scans nothing, with no action button — only a mailto and a bare homepage text link. Note: this contradicts the entry-point precondition (isStub=false), but is reachable for the same 'active sub' user when the newest workspace differs from the billed one.

**S111 · Refresh /account immediately after re-upload** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=active; just submitted a CSV re-upload (on /account?reuploaded=1)
- _Steps:_
  1. After the reuploaded banner shows, refresh or revisit /account (without query params)
  1. loadAccountSnapshot re-reads: getLatestAuditId now returns the NEW audits row -> hasAudit stays true; next scan still 'armed' with nextScanAt
  1. But getLatestCompletedRunId is unchanged (the new staged CSV hasn't been scanned) -> 'Latest run' link still points at the OLD completed run; '§ 03 Audit history' does not list the new staged upload
- _Ends:_ Staged CSV is invisible except via the transient ?reuploaded=1 banner; account looks identical to before
- _Gap:_ After a re-upload there is zero persistent confirmation that the new CSV is staged — no 'last staged CSV' indicator, no pending-run row. The user can't tell a re-upload took effect once the banner is gone.

**S112 · Active subscriber whose latest run failed — armed-but-empty monitor** — ❌ broken

- _Preconditions:_ auth=in; sub=active; an audits row exists (hasAudit=true) but the latest run status=failed; no completed run
- _Steps:_
  1. /account: headline 'Active subscription.', monitor 'Next scan' shows armed dot + nextScanAt
  1. getLatestCompletedRunId=null -> 'Latest run: open report ↗' link is HIDDEN; '§ 03 Audit history' excludes the failed run -> empty -> section not rendered
  1. topFindings empty -> '§ 02' hidden. CSV re-upload form renders (hasAudit && !isStub)
- _Ends:_ Paying subscriber sees an 'armed' monitor with no report, no findings, no history, and no failure notice
- _Gap:_ A failed audit is completely invisible on /account (history lists only completed runs). The monitor reads 'armed' while there is no scannable completed baseline — silent under-delivery with no error surfaced.

**S113 · Account shows 'Active subscription.' but Top findings section is absent (zero unacked)** — ⚠️ confusing

- _Preconditions:_ auth=in; sub=active; latest completed run had findings but all are acknowledged/dismissed in DB -> topFindings=[]
- _Steps:_
  1. /account renders 'Active subscription.' + armed scan + 'Latest run: open report ↗' + history
  1. '§ 02 · Top findings' section does not render (findings.length===0); there is no positive 'no open findings' affirmation
  1. User clicks 'Latest run: open report ↗' to confirm the audit actually found things
- _Ends:_ User reassured only by opening the full report; /account gives no 'all clear' state
- _Gap:_ When findings.length===0 the section silently vanishes, indistinguishable from 'never had findings'. No affirmative clean-state message on /account (that affordance exists only on /audits/[runId]).

**S114 · Manage billing on localhost sandbox preview** — ✅ clear

- _Preconditions:_ auth=in (dev); /account/sandbox?state=active; isSandbox=true (DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1)
- _Steps:_
  1. On /account/sandbox the same AccountView renders with isSandbox=true
  1. Click 'Manage billing →' -> it is a disabled <button>, no server action fires
  1. Click 'Stage for next scan' / file input -> disabled; 'Sign Out' -> disabled
  1. Use the sandbox notice strip links (trialing/active/past_due/canceling/clean) to preview each subscription state
- _Ends:_ Static preview of each account state; no real mutations possible
- _Gap:_ Dev-only. Sandbox inherits the same B3 'Continuous monitor' apparatus it previews; not a prod risk.

### Entry point — run-audit-from-landing — landing (/) pricing card -> AuditTrigger dispatches dc:audit-open CustomEvent -> AuditModal opens IntakeForm at the clicked tier -> tier toggle (key $12.99 / data $20) -> email + Stripe restricted key (+ CSV + AI mapping table on data tier) -> submit -> POST /api/audit/presign then (CSV encrypt+PUT) then POST /api/audit -> 202 redirects to Stripe Checkout (rk_live_) or /audits/{runId} (rk_test_/allowlisted).

**S115 · Key-only test audit — happy path to results** — ✅ clear

- _Preconditions:_ auth:out (B1 nav shows Sign In, irrelevant here); no sub; no audit. Modal closed.
- _Steps:_
  1. Click pricing card 01 'Audit' (AuditTrigger tier='key') -> AuditModal opens, IntakeForm initialTier='key', CSV field hidden (tabIndex=-1, aria-hidden), submit disabled
  1. Type valid email -> FieldCheck green, emailValid=true
  1. Type 'rk_test_...' key matching ^rk_(live|test)_.+ -> keyValid=true, keyMode='test', submit label becomes 'Run my free test audit', submit enabled
  1. Click submit -> button shows 'Queueing your audit…' (no CSV so phase skips encrypting/uploading); POST /api/audit/presign 200 -> POST /api/audit 202 with auditRunId, checkoutUrl=null
  1. Client window.location.assign('/audits/{auditRunId}') -> navigates to results page (ScanProgress polling)
- _Ends:_ On /audits/{runId} watching the live scan; no payment taken (test key + always-free).

**S116 · Key-only LIVE audit — paid path to Stripe Checkout** — ✅ clear

- _Preconditions:_ auth:out; modal closed. User has a real rk_live_ restricted key.
- _Steps:_
  1. Click pricing card 01 'Audit' -> modal opens at key tier
  1. Enter valid email + 'rk_live_...' key -> keyMode='live', submit label 'Pay $12.99 & run my audit', enabled
  1. Click submit -> presign 200 -> finalize: requiresPayment true (livemode && not allowlisted) -> creates Checkout (priceId=STRIPE_PRICE_ID_RERUN, tier='key'), returns 202 with checkoutUrl
  1. Client window.location.assign(checkoutUrl) -> leaves app for Stripe-hosted Checkout
- _Ends:_ On Stripe Checkout for the $12.99 one-time audit; audit_runs row exists in 'pending', pipeline deferred until /api/billing/audit-success.

**S117 · Audit + Data ($20) with canonical-header CSV — happy path** — ✅ clear

- _Preconditions:_ auth:out; modal closed. CSV headers already match required canonical fields.
- _Steps:_
  1. Click pricing card 02 'Audit + Data' (tier='data') -> modal opens at data tier, CSV dropzone visible ('Drop a CSV here'), submit disabled (csvMissing)
  1. Enter email + rk_test_ key -> both valid but submit still disabled (csvMissing)
  1. Drop/click-browse a .csv whose headers are all canonical -> acceptDroppedFile mirrors into hidden input, runMappingFlow probes, alreadyCanonical=true -> mapping stays {kind:'none'} (no table), dropzone shows chosen state with filename + change/remove
  1. Submit enabled -> click -> phase 'Encrypting your CSV…' -> 'Uploading securely…' (sealed_box PUT to signed URL) -> 'Queueing your audit…' -> finalize 202 -> /audits/{runId}
- _Ends:_ On /audits/{runId}; CSV stored encrypted, all-10-detector run queued.

**S118 · Audit + Data with non-canonical CSV — AI mapping completes, all required mapped** — ✅ clear

- _Preconditions:_ auth:out; data tier; CSV with custom headers; AI_GATEWAY_API_KEY configured so /api/intake/suggest-mapping returns suggestions.
- _Steps:_
  1. Open modal via card 02, enter email + key
  1. Attach non-canonical CSV -> mapping {kind:'analyzing'}, 'Analyzing your file…' spinner, submit disabled (mappingBusy)
  1. probe + POST /api/intake/suggest-mapping 200 -> mapping {kind:'active'} with IntakeMappingTable; high-confidence rows pre-filled ('suggested' badge), low-confidence blank ('AI unsure — pick one')
  1. User maps every REQUIRED canonical field via dropdowns -> status 'All required columns mapped.', submit enabled
  1. Submit -> finalize posts {intentToken, mapping}; FinalizeMappingSchema validates (value-unique, <=80) -> parseCsv applies mapping -> 202 -> /audits/{runId}
- _Ends:_ On /audits/{runId}; mapping persisted on audits.column_mapping and applied at parse.

**S119 · Audit + Data — non-canonical CSV, required field left unmapped (submit blocked)** — ✅ clear

- _Preconditions:_ data tier; mapping {kind:'active'}; at least one REQUIRED_CANONICAL_FIELD unclaimed.
- _Steps:_
  1. Attach non-canonical CSV; AI suggestions arrive but miss a required field, or user clears it
  1. Mapping table shows 'Still required: {field…}', status--missing styling
  1. email + key valid but submit stays disabled (mappingIncomplete) -> button not clickable; Enter-key submit also guarded in onSubmit (missingRequiredFields>0 -> return)
  1. User picks the missing required field in its dropdown -> status flips to 'All required columns mapped.', submit enables
- _Ends:_ Blocked at modal until all required fields mapped; then proceeds normally.
- _Gap:_ Disabled submit gives no inline 'why' beyond the small 'Still required' status line; a user who doesn't scroll the mapping table may not see why the button is dead. Mapping dropdowns also disable a canonical field already used elsewhere, which can confuse if two source columns truly hold the same field.

**S120 · AI mapping service unavailable (503) — degrade to manual mapping** — ✅ clear

- _Preconditions:_ data tier; AI_GATEWAY_API_KEY unset OR global daily spend ceiling hit -> /api/intake/suggest-mapping returns 503.
- _Steps:_
  1. Attach non-canonical CSV -> 'Analyzing…'
  1. suggest-mapping returns 503 -> suggestions=null, aiNote='Automatic mapping is unavailable right now — map your columns manually below.'
  1. Mapping table renders all dropdowns blank with the note; no 'suggested' badges
  1. User manually maps required fields -> 'All required columns mapped.' -> submit enabled -> normal finalize
- _Ends:_ Audit runs after manual mapping; same /audits/{runId} outcome.

**S121 · Monitor card ($29/mo) — opens audit modal with monitor_intent notice, NOT a subscription checkout** — ⚠️ confusing

- _Preconditions:_ auth:out; modal closed.
- _Steps:_
  1. Click pricing card 03 'Monitor' (AuditTrigger tier='data', notice='monitor_intent') -> modal opens at DATA tier with a status banner: 'Monitoring starts with an audit. Run the full audit once. From your results you can switch on the $29/mo monitor…'
  1. User must complete the same $20 key+CSV audit flow; there is no $29/mo subscribe action in this modal
  1. Submit the data-tier audit -> /audits/{runId} (or Checkout for live key)
  1. Monitor is only reachable later from /upgrade via the results page CTA
- _Ends:_ On audit results, NOT subscribed; monitor signup deferred to /upgrade.
- _Gap:_ The 'Monitor — $29/mo' card visually sells a subscription but actually routes to the $20 one-time data audit. A user expecting to buy the monitor lands in a $20 audit form; the notice explains it, but the price the modal charges ($20) differs from the card's advertised $29/mo, and the trial/subscription never starts here.

**S122 · Tier flip from data->key with a CSV already attached** — ⚠️ confusing

- _Preconditions:_ modal open at data tier, valid CSV attached (csvFileName set, file in hidden input), email+key valid.
- _Steps:_
  1. Click the 'Key only · 5 detectors' radio in dc-tierseg -> tier='key', csvActive=false
  1. CSV dropzone + mapping table unmount; hidden file input STAYS mounted (so ref isn't stale) and is pulled out of a11y tree
  1. onSubmit reads file = csvActive ? input.file : null -> file forced to null, hasCsv=false; submit label drops to key price
  1. Submit -> key-only audit runs (CSV ignored), /audits/{runId} or Checkout (priceId RERUN, tier 'key')
- _Ends:_ Key-only audit; the previously attached CSV is silently dropped.
- _Gap:_ Flipping to key tier silently discards an attached CSV with no warning. The file lingers in the hidden input and the dropzone 'chosen' state is hidden, so a user who flips back to data may or may not see it retained — actually it IS retained (csvFileName persists), but on the key tier there's zero indication a file is still staged, and the price quietly drops.

**S123 · Tier flip from key->data after entering only key — CSV now required** — ✅ clear

- _Preconditions:_ modal open at key tier (from card 01), email+key valid, submit enabled.
- _Steps:_
  1. Click 'Key + CSV · 10 detectors' radio -> tier='data', csvActive=true
  1. CSV dropzone appears, mapping {kind:'none'}; submit IMMEDIATELY disables (csvMissing) even though email+key still valid
  1. Submit label changes to $20 variant; user must attach a CSV to proceed
- _Ends:_ Submit re-disabled until a CSV is attached; otherwise normal data flow.

**S124 · Oversized CSV (>10MB) on data tier — client-side rejection** — ✅ clear

- _Preconditions:_ data tier; user selects a CSV larger than MAX_CSV_BYTES (10MB).
- _Steps:_
  1. Drop/select the file -> acceptDroppedFile checks file.size > MAX_CSV_BYTES -> raiseDropError('csv_too_large', '…MB. The limit is 10 MB…')
  1. csvFileName cleared, hidden input reset, dropzone shows dc-dropzone--error alert AND the global ErrorBanner mirrors it (status 413) so it's visible even if scrolled past dropzone
  1. Submit stays disabled (csvMissing); user must trim/split and re-attach
- _Ends:_ Modal open, file rejected before any network call; user can attach a smaller file.

**S125 · Non-CSV file dropped on data tier — type rejection** — ✅ clear

- _Preconditions:_ data tier; user drops a .pdf/.xlsx/non-csv file.
- _Steps:_
  1. Drop file -> isCsv check (type text/csv | application/vnd.ms-excel | /\.csv$/i) fails -> raiseDropError('csv_malformed', 'That looks like a {type} file. Only .csv is accepted.')
  1. Dropzone error + ErrorBanner shown; submit disabled
  1. User drops a valid .csv -> error clears (state idle), mapping flow starts
- _Ends:_ Modal open, file rejected; recoverable.

**S126 · Invalid Stripe key shape — submit never enables** — ⚠️ confusing

- _Preconditions:_ any tier; modal open.
- _Steps:_
  1. Enter valid email
  1. Type a key that doesn't match ^rk_(live|test)_.+ (e.g. 'sk_live_…' or gibberish) -> input.validity.valid=false, keyValid=false, keyMode='unknown', no FieldCheck
  1. Submit stays disabled (requiredMissing); user cannot submit
- _Ends:_ Blocked at modal; submit dead until a well-formed rk_ key is entered.
- _Gap:_ A user pasting a secret key (sk_live_) or publishable key gets a dead submit button with no message explaining the pattern requirement — only the '30-sec setup' disclosure and a generic placeholder hint at rk_ format. No inline 'this must be a restricted rk_ key' error fires client-side.

**S127 · Well-formed key Stripe rejects — server probe failure surfaces in banner** — ✅ clear

- _Preconditions:_ any tier; email + a well-formed rk_ key that is revoked/wrong/over-scoped.
- _Steps:_
  1. Submit -> presign POST -> probeRestrictedKey fails
  1. reason 'unauthorized' -> ErrorBanner 'Stripe rejected the key.' OR reason 'forbidden' -> 'That key is missing a read scope.' (lists scopes to set to Read)
  1. reason 'stripe_error'/'network_error' -> 502 -> 'Stripe didn't respond.'; reason 'rate_limited' -> mapped via default
  1. Modal stays open, state.kind='error', user fixes key and resubmits
- _Ends:_ Modal open with actionable error; recoverable by fixing the key.

**S128 · Per-IP / per-email rate limit hit (429)** — ⚠️ confusing

- _Preconditions:_ user has submitted several audits this hour (AUDIT_BUCKET or SIGNUP_BUCKET exhausted).
- _Steps:_
  1. Submit -> presign returns 429 (IP bucket first, or per-email bucket after probe success)
  1. ErrorBanner 'Slow down a moment.' / 'Too many submissions from this IP or email. Try again in an hour.'
  1. Submit re-enabled (state leaves submitting); retrying immediately fails again
- _Ends:_ Modal open, throttled; must wait ~1h.
- _Gap:_ In-memory token bucket is per Vercel instance (noted I/H risk: multi-instance multiplies effective limits), so the '1 hour' message is approximate and inconsistent across instances. No countdown or retry-after surfaced.

**S129 · Cancel the modal (X / overlay / Escape)** — ✅ clear

- _Preconditions:_ modal open, possibly mid-fill.
- _Steps:_
  1. Click X (dc-modal__close), or mousedown on overlay backdrop, or press Escape -> close() sets open=false
  1. Effect cleanup restores body scroll and focus to the triggering pricing card (restoreFocusRef)
  1. Modal unmounts (returns null); a fresh open bumps openSeq so IntakeForm remounts clean (typed key/email cleared)
- _Ends:_ Back on landing, no audit created, form state discarded.

**S130 · Return from CANCELED paid Checkout — modal auto-reopens with canceled notice** — ⚠️ confusing

- _Preconditions:_ user started a live-key audit, reached Stripe Checkout, hit cancel. Stripe cancel_url = /?audit_canceled=1&tier=key|data.
- _Steps:_
  1. Land on / with ?audit_canceled=1&tier= -> AuditModal effect strips the params via replaceState (so refresh/Back won't reopen) and dispatches dc:audit-open with notice='payment_canceled' at the saved tier
  1. Modal opens showing 'Payment canceled — nothing was charged. Your audit hasn't run yet.'
  1. IntakeForm remounts EMPTY (openSeq bump) -> email + key + CSV must be re-entered from scratch
  1. User re-enters everything -> resubmits -> new presign/finalize -> new Checkout
- _Ends:_ Modal open with canceled banner but a blank form; user re-does all input.
- _Gap:_ The audit_runs row from the first attempt already exists ('pending', awaiting payment) but the reopened modal is fully blank and creates a brand-new audit on resubmit — no resume of the prior intent, and the user must re-paste the Stripe key and re-attach the CSV they already provided.

**S131 · Finalize returns 202 but no auditRunId and no checkoutUrl** — ⚠️ confusing

- _Preconditions:_ any tier; presign ok; finalize succeeds server-side but response body lacks both auditRunId and checkoutUrl (edge/parse case).
- _Steps:_
  1. Submit -> finalize 202 -> client checks body.checkoutUrl (absent) then body.auditRunId (absent)
  1. Falls through to ErrorBanner: 'Audit accepted — link unavailable.' / 'check your inbox… the PDF will arrive there.'
  1. Modal stays open in error state; no redirect
- _Ends:_ Modal shows accepted-no-link message; audit is actually queued, PDF will email.
- _Gap:_ User is told the audit was accepted but gets no link and no auto-redirect — they're stranded on the modal with only an 'inbox' promise; no way to reach /audits/{runId} from here even though a run exists.

**S132 · Service not configured — libsodium / Stripe price env missing** — 🛑 dead end

- _Preconditions:_ environment missing LIBSODIUM_RECIPIENT_PUBLIC_KEY (presign) or finalize worker keys, or STRIPE_PRICE_ID_* unset for a live paid audit.
- _Steps:_
  1. Submit -> presign 503 'not_configured' (libsodium unset) -> ErrorBanner 'Service not configured.' / 'Our setup isn't complete on this environment.'
  1. OR live audit reaches finalize -> createPaidAuditCheckout throws (missing price id) -> finalize returns 500 internal (fails CLOSED, no free live audit)
  1. Modal stays open in error state
- _Ends:_ Modal blocked with a config error; not user-recoverable.
- _Gap:_ A misconfigured prod env (no STRIPE_PRICE_ID_CSV_AUDIT / RERUN, or unset libsodium) hard-blocks all intake with a generic 'reach out' message and no support link inside the modal. User cannot proceed and has no contact affordance in-flow.

**S133 · Network failure mid-submit (presign or finalize fetch throws)** — ✅ clear

- _Preconditions:_ any tier; connectivity drops between steps.
- _Steps:_
  1. Submit -> presign/finalize fetch rejects -> ErrorBanner 'Network error.' with the thrown message
  1. If failure is on the CSV PUT to the signed URL -> 'Upload failed (HTTP …)' or 413 'CSV upload was rejected as too large.'
  1. state leaves submitting -> user can retry; presign idempotency is by new auditId each attempt (no dedupe on retry)
- _Ends:_ Modal open with network error; retry re-runs presign from scratch.
- _Gap:_ Each retry mints a fresh auditId/intent, so a CSV that uploaded successfully before a finalize failure is re-encrypted and re-PUT on retry — wasted work, and a half-finished prior auditId blob can orphan in inbox/ (relies on the 30d TTL cleanup that is implicit per I20).

**S134 · Logged-in returning user opens the audit modal from landing** — ⚠️ confusing

- _Preconditions:_ auth:in (real workspace, prior audit) — but B1: nav still shows 'Sign In', no 'Account' link on /.
- _Steps:_
  1. Authenticated user returns to / -> nav shows Pricing · Sign In · ThemeToggle (no path to /account)
  1. User clicks a pricing card -> same anonymous AuditModal opens; email field is EMPTY (not prefilled from session) and editable
  1. User re-types their email + key -> runs a fresh audit; presign upserts user on conflict by email (dedupes), creating another audit_run under the same workspace
- _Ends:_ New audit created; user never offered their existing account/results from the landing flow.
- _Gap:_ B1+B2: a signed-in user gets the cold-visitor intake — email not prefilled, no 'you're already signed in / go to your account' affordance, and the landing has no link to /account to view existing audits. The only way to start an audit while logged in is to re-enter everything as if anonymous.

### Entry point — audit-results-states — /audits/[runId]: the post-submit audit status page (server shell src/app/audits/[runId]/page.tsx → client polling island src/app/audits/[runId]/audit-status.tsx), polling GET /api/audit-runs/[id] every 5s; plus the expired-link page /audits/expired and PDF redirect /api/audit-runs/[id]/pdf.

**S135 · Fresh submit — pending then running then completed-with-findings happy path** — ✅ clear

- _Preconditions:_ auth: either (page is unauthenticated server shell, no getCurrentUser check). Audit just queued, no sub/audit-history relevance. Arrived via intake-form submit redirect to /audits/{runId}.
- _Steps:_
  1. User lands on /audits/{runId} -> server renders nav (wordmark home, 'Run another audit') + AuditStatus island in kind:'loading' -> ScanProgress phase='pending', heading 'Your audit is queued…', 5 staged steps, masked id ticker
  1. Island fires first GET /api/audit-runs/{id} -> 200 status='pending' -> stays on queued screen; setInterval polls every 5s
  1. Pipeline starts -> a later poll returns status='running' -> ScanProgress phase='running', heading 'Scanning your Stripe account…', stages advance ~7s each from createdAt
  1. Poll returns status='completed' but report===null (one tick behind) -> ScanProgress phase='compiling', heading 'Compiling your report…' transient
  1. Next poll returns status='completed', findingsCount>0, report present, hasPdf+pdfDownloadUrl -> interval cleared, CompletedReport renders: leakage count-up, severity donut, KPI strip, detector bars, top-5 finding cards, ReportCtaRow ('Download the full PDF' + 'Start nightly monitoring — $29/mo')
- _Ends:_ Completed dashboard with leakage figure, findings, working PDF download + monitor CTA. Polling stopped.

**S136 · Completed with ZERO findings (clean account)** — ✅ clear

- _Preconditions:_ auth: either. Run completed, findingsCount===0 (key-only audit found nothing, or genuinely clean).
- _Steps:_
  1. User on /audits/{runId} -> poll returns status='completed', findingsCount===0 -> interval cleared
  1. CompletedReport short-circuits (findingsCount===0 || report===null) -> renders eyebrow 'Complete · {shortId} · 90 day window', h1 'No silent leaks found.', reassurance lede about monitor re-checking
  1. ReportCtaRow renders 'Download the full PDF' (if hasPdf) + 'Start nightly monitoring — $29/mo'
- _Ends:_ 'No silent leaks found' affirmation + PDF + monitor CTA. No donut/bars/findings.

**S137 · Completed, PDF still rendering (report ready but hasPdf=false)** — ✅ clear

- _Preconditions:_ auth: either. Run completed with findings, report block present, but pdfBlobRef still null (PDF Inngest step hasn't landed).
- _Steps:_
  1. Poll returns status='completed', findingsCount>0, report present, hasPdf=false -> NOTE: poll interval does NOT clear (guard requires status==='completed' && hasPdf && pdfDownloadUrl), so polling continues
  1. CompletedReport renders full dashboard, but ReportCtaRow shows spinner + 'Rendering your PDF…' instead of the download button
  1. A later poll returns hasPdf=true + pdfDownloadUrl -> interval clears -> 'Download the full PDF' button appears in place of the spinner
- _Ends:_ Dashboard visible; PDF affordance auto-swaps from 'Rendering…' to a download button once the PDF lands.
- _Gap:_ Minor: while the dashboard is fully rendered the client keeps polling every 5s purely to flip the PDF button; harmless but slightly wasteful. No user-facing dead end.

**S138 · Download the full PDF (redirect mints fresh signed URL)** — ✅ clear

- _Preconditions:_ auth: either. Completed run with hasPdf=true, page open.
- _Steps:_
  1. User clicks 'Download the full PDF' -> anchor opens /api/audit-runs/{id}/pdf in a new tab (target=_blank)
  1. Route validates UUID, looks up pdfBlobRef, mints a fresh 2-min signed URL -> 302 to Supabase signed URL -> browser begins download
  1. User returns to the still-open results tab -> dashboard unchanged
- _Ends:_ PDF downloads; results page never goes stale because the URL is re-minted per click.

**S139 · Scan failed** — ✅ clear

- _Preconditions:_ auth: either. Pipeline errored -> auditRuns.status='failed', errorMessage may be set.
- _Steps:_
  1. User on /audits/{runId} -> poll returns status='failed' -> interval cleared
  1. StatusView renders failed section: eyebrow 'Failed · {shortId} · {relative}', h1 'The scan didn’t complete.', lede = errorMessage or generic 'An unexpected error stopped the audit. We were notified.'
  1. Single action: 'Try again' link -> '/' (homepage). Foot note: 'If the scan keeps failing, email support@driftcheck.io.'
- _Ends:_ Failure explained; only recovery is 'Try again' -> homepage (must re-submit a brand-new audit from scratch).
- _Gap:_ 'Try again' restarts the whole intake on '/' rather than retrying THIS run; a paid-audit customer whose scan failed has no one-click re-run here and no link to their account/history. Acceptable but lossy.

**S140 · Unknown / malformed runId (404)** — ✅ clear

- _Preconditions:_ auth: either. runId is not a valid UUID, or valid UUID with no matching auditRuns row.
- _Steps:_
  1. User opens /audits/{badId} -> server shell renders, island polls GET /api/audit-runs/{id}
  1. API: non-UUID -> 404 {code:not_found}; valid UUID but no row -> also 404 -> island sets kind:'not_found', clears interval
  1. StatusView renders 'Audit not found.' with critical eyebrow + lede pointing to the email link and a 'run a new audit' inline link -> '/'
- _Ends:_ Clear not-found message with a route back to '/' to start over.

**S141 · Transient API/network error during polling (auto-retry)** — ✅ clear

- _Preconditions:_ auth: either. Run is mid-flight; one poll returns non-200 (e.g. 500) or fetch throws.
- _Steps:_
  1. Poll returns res.ok=false (non-404) OR fetch rejects -> island sets kind:'error' with message 'Status check failed (NNN). Retrying…' / 'Network error: …. Retrying…'
  1. StatusView for kind:'error' renders ScanProgress phase='pending' with the error as a footnote note -> looks like the queued screen plus a retry note
  1. interval is NOT cleared for error state -> next tick re-fetches -> on recovery returns to normal status rendering
- _Ends:_ Self-healing: shows queued-style screen with a 'Retrying…' note, recovers automatically on the next successful poll.
- _Gap:_ A persistent 500 (e.g. DB down) loops forever showing the 'queued' screen with a tiny retry note — a stuck backend reads as 'still queued', which could confuse a user into waiting indefinitely. Soft loop.

**S142 · Completed run with partial errors (degraded inputs)** — ✅ clear

- _Preconditions:_ auth: either. Run completed with findings; auditRuns.partial_errors is a non-empty scrubbed jsonb array (e.g. CSV/invoices pull failed).
- _Steps:_
  1. Poll returns status='completed' with findings + partialErrors[] populated -> CompletedReport renders full dashboard
  1. Below the CTA row a <details> 'Some inputs were unavailable during this scan · N' renders collapsed
  1. User expands it -> lists each scrubbed partial-error string + note 'Webhook delivery findings still ran; CSV-dependent detectors may have skipped.'
- _Ends:_ Dashboard plus an expandable disclosure explaining degraded coverage.
- _Gap:_ Per CLAUDE.md hardening note, partial_errors surfaces raw scrubbed jsonb to anyone holding the run UUID — no whitelist; medium info-exposure risk, not a UX break.

**S143 · Orphaned $12.99 re-run button — UI never rendered** — ❌ broken

- _Preconditions:_ auth: either. Completed run; STRIPE_PRICE_ID_RERUN may or may not be set (rerunAvailable computed in the API).
- _Steps:_
  1. Poll returns status='completed' with rerunAvailable=true in the JSON
  1. CompletedReport / ReportCtaRow render -> ONLY 'Download the full PDF' + 'Start nightly monitoring — $29/mo' appear
  1. NO 're-run this audit — $12.99' button is rendered anywhere on the page (audit-status.tsx ReportCtaRow has no re-run element), despite the API comment 'drives whether the status page shows the Re-run this audit button' and snapshot.rerunAvailable being unused
- _Ends:_ User cannot start a paid re-run from the results page at all; the documented $12.99 re-run entry point is missing from the rendered UI.
- _Gap:_ DEAD/ORPHANED FEATURE: createRerunCheckoutAction + rerun-success/rerun-canceled routes + RERUN_NOTICE_COPY all exist and the API ships rerunAvailable, but no rendered element calls the action. snapshot.rerunAvailable is read into the type and never used. The whole rerun-error/canceled banner machinery below is unreachable through normal UI.

**S144 · Return from re-run Stripe Checkout — paid, pipeline firing (paid_pending)** — ✅ clear

- _Preconditions:_ auth: either. User somehow reached a re-run Checkout (today only via a directly-constructed flow, since the button is missing) and paid; Stripe success_url -> /api/billing/audit-success returns kind='pending'.
- _Steps:_
  1. audit-success route redirects to /audits/{runId}?paid_pending=1
  1. page.tsx maps paid_pending=1 -> rerunNotice='paid_pending' -> AuditStatus renders RerunNotice (role=status, info tone): 'Payment received — your audit is running now. Results appear here and land in your inbox shortly.' with a × Dismiss
  1. Below the banner, normal polling proceeds; if the new run's row exists it shows ScanProgress -> completed dashboard
  1. User clicks × -> setDismissed(true) -> banner hidden, dashboard remains
- _Ends:_ Reassuring 'payment received / running now' banner over the live status; dismissible.
- _Gap:_ Reachable only by hitting the billing route directly because the re-run button isn't rendered (see orphaned-button scenario).

**S145 · Return from re-run/paid Checkout — canceled, nothing charged (paid_canceled / rerun_canceled)** — ✅ clear

- _Preconditions:_ auth: either. User abandoned a Checkout. Stripe cancel_url or the action redirects to /audits/{runId}?paid_canceled=1 (entry audit abandoned) or ?rerun_canceled=1 (re-run canceled).
- _Steps:_
  1. page.tsx maps paid_canceled=1 -> 'paid_canceled'; rerun_canceled=1 -> 'canceled' -> RerunNotice info banner
  1. paid_canceled copy: 'Payment canceled — nothing was charged. Your audit hasn’t run yet; submit it again from the homepage when you’re ready.' / canceled copy: 'Re-run checkout canceled — nothing was charged.' Each has a × Dismiss
  1. Underneath, the existing run (if any) renders normally; user can dismiss the banner
- _Ends:_ Clear 'nothing was charged' reassurance; for paid_canceled the only recovery pointer is the homepage (text, not a link).
- _Gap:_ paid_canceled copy says 'submit it again from the homepage' but provides no link/button to get there — user must use the nav 'Run another audit' link. Minor friction. Also paid_canceled assumes 'audit hasn’t run yet' even though the user may be viewing an already-completed prior run on the same page (mismatched framing).

**S146 · Return from re-run Checkout — error (no_key / billing_unconfigured / checkout_failed / invalid_email)** — ✅ clear

- _Preconditions:_ auth: either. createRerunCheckoutAction or the success route bounced back with rerun_error=<code>.
- _Steps:_
  1. page.tsx sets rerunNotice = sp.rerun_error.slice(0,32) -> RerunNotice looks up RERUN_NOTICE_COPY[code]
  1. no_key -> alert: 'We no longer have a Stripe key on file… Start a fresh audit from the homepage.'; billing_unconfigured / checkout_failed / invalid_email -> alert copy each pointing to support@driftcheck.io or 'Try again'
  1. Alert banner (role=alert) shows with × Dismiss; below it the normal run status/dashboard renders
- _Ends:_ Specific error explanation as a dismissible alert atop the existing run view.
- _Gap:_ All recovery is plain text (homepage / mailto), no actionable button. And an unrecognized rerun_error code falls through RERUN_NOTICE_COPY -> RerunNotice returns null -> a user bounced with an unknown code sees NO banner at all (silent).

**S147 · Unknown rerun/paid error code -> silent no-banner** — ⚠️ confusing

- _Preconditions:_ auth: either. Redirect arrives with rerun_error=<code not in RERUN_NOTICE_COPY> (truncated to 32 chars).
- _Steps:_
  1. page.tsx computes rerunNotice from the unknown rerun_error string
  1. AuditStatus renders RerunNotice -> copy=RERUN_NOTICE_COPY[code] is undefined -> component returns null
  1. No banner shows; only the underlying run status/dashboard renders with zero explanation for why the user was bounced
- _Ends:_ User who was redirected after a billing problem sees the plain results page with no notice.
- _Gap:_ No fallback copy for unrecognized error codes — the bounce is invisible. Mirrors the landing-page BANNER_COPY gap. Should render a generic 'something went wrong with checkout' fallback.

**S148 · Dismiss a rerun/paid notice then it never returns this session** — ✅ clear

- _Preconditions:_ auth: either. Any rerunNotice banner is showing (info or alert).
- _Steps:_
  1. User clicks × Dismiss -> setDismissed(true)
  1. Banner disappears; dismissed is local component state, so it stays hidden for the life of the island
  1. The query param (?paid_pending=1 etc.) remains in the URL; a manual page reload re-mounts the island -> dismissed resets to false -> banner reappears
- _Ends:_ Banner dismissible per mount; reappears on full reload because the URL param persists.
- _Gap:_ Dismiss doesn't strip the query param, so refresh resurrects the banner. Minor; not a blocker.

**S149 · Expired PDF link (/audits/expired)** — ✅ clear

- _Preconditions:_ auth: either. User clicks a PDF link in the audit email after the 7-day signed-URL window; the email link routes to /audits/expired.
- _Steps:_
  1. User lands on /audits/expired -> force-static page renders: nav (wordmark home, 'Run another audit' -> BRAND_URL), eyebrow 'Link expired · signed-URL window: 7 days'
  1. h1 'This download link expired.' + explanation that the PDF lives 90 days but the URL rotated
  1. CTA 'Run a new audit' -> BRAND_URL (homepage) with '~5 minutes.' meta
- _Ends:_ Calm explanation + route back to homepage to re-run.
- _Gap:_ Page implies re-running is the only path to a fresh PDF, but post-pivot a re-run is paid ($12.99) and there is no in-product re-mint of the still-stored PDF — the 90-day-stored PDF is effectively unreachable without paying again. Copy ('Need a fresh copy? Run the audit again') doesn't mention cost.

**S150 · PDF redirect hits a row with no PDF or signing failure** — ❌ broken

- _Preconditions:_ auth: either. User clicks 'Download the full PDF' but the run row has pdfBlobRef=null, or Supabase signing throws / local-fallback returns null.
- _Steps:_
  1. GET /api/audit-runs/{id}/pdf -> UUID ok but pdfBlobRef===null -> 404 {code:not_found}; OR getPdfSignedUrl throws -> 502 {signed_url_failed}; OR null store (dev) -> 501 {no_signed_url_store}
  1. Because the link opened in a NEW tab (target=_blank), the user sees a raw JSON error page in that tab
  1. Original results tab is unaffected
- _Ends:_ New tab shows a bare JSON error ({error:{code:…}}); no friendly fallback page.
- _Gap:_ PDF download failure renders raw JSON in a new tab instead of a styled error/retry. The results page won't even offer this button unless hasPdf=true, so the 404 path is rare, but the 502/501 (signing failure) paths surface ugly JSON to the user.

**S151 · Logged-in vs logged-out viewing the same results page** — ✅ clear

- _Preconditions:_ Two users: one with a valid dc_session, one anonymous. Both open the same /audits/{runId} URL.
- _Steps:_
  1. page.tsx is an unauthenticated server shell — it never calls getCurrentUser; both sessions render identical chrome
  1. Both poll GET /api/audit-runs/{id}; the API authorizes purely on UUIDv4 unguessability (no ownership/session check) -> both get the same snapshot + masked report + signed PDF URL
  1. Nav offers only 'Run another audit' -> '/'; no 'Account' link even for the authenticated owner
- _Ends:_ Identical experience regardless of auth; anyone with the UUID sees the full masked report and can download the PDF.
- _Gap:_ Authorization is bearer-by-UUID only (documented as intentional pre-magic-link). A logged-in owner gets no 'Account' affordance from this page (mirror of B1) and the report/PDF are accessible to anyone who obtains the link — acceptable per spec but worth noting.

**S152 · Owner returns to a long-completed run later (re-open URL)** — ✅ clear

- _Preconditions:_ auth: either. Run completed days ago; user re-opens the bookmarked /audits/{runId}.
- _Steps:_
  1. Island mounts in kind:'loading' -> ScanProgress 'queued' flash for one tick
  1. First poll returns status='completed' + report + hasPdf -> interval clears -> CompletedReport renders immediately, leakage count-up animates
  1. 'Download the full PDF' works (route re-mints a fresh signed URL even though the original email link long expired)
  1. 'Start nightly monitoring — $29/mo' -> /upgrade?audit_run={runId}
- _Ends:_ Old completed report fully re-accessible with a working PDF download and monitor CTA, indefinitely (until row/blob retention).
- _Gap:_ Brief 'queued' flash on every mount before the first poll resolves (no SSR of known status); cosmetic. PDF blob retention (~90d) eventually makes the download 404 -> raw JSON (see PDF-failure scenario).

**S153 · Start nightly monitoring CTA from results -> /upgrade** — ✅ clear

- _Preconditions:_ auth: either. Completed run (with or without findings).
- _Steps:_
  1. User clicks 'Start nightly monitoring — $29/mo' -> navigates to /upgrade?audit_run={runId}
  1. /upgrade prefills + locks email from the audit and offers 'Start the 14-day trial' -> Stripe Checkout
  1. On success Stripe -> /api/billing/redeem-success -> /account?welcome=1 (sets dc_session)
- _Ends:_ User leaves the results page into the monitor upgrade funnel.
- _Gap:_ none (within this entry point; the /upgrade no_audit/invalid_audit gaps belong to the upgrade surface).

### Entry point — upgrade-flow — /upgrade page: with/without audit_run param, email locked, start-trial -> checkout, gate bounce, already-subscribed, logged-out vs in.

**S154 · Happy path: arrive from audit CTA, start trial, complete checkout** — ✅ clear

- _Preconditions:_ auth:out (no dc_session); subscription:none; audit:completed; device carries the audit-completion email/PDF CTA link with audit_run UUID + owner email
- _Steps:_
  1. User clicks 'Start nightly monitoring — $29/mo' on /audits/[runId] -> lands on /upgrade?audit_run=<uuid> (no email param) -> page-gate passes (valid UUID), form renders, email input NOT readOnly (no emailPrefill)
  1. User types owner email -> clicks 'Start the 14-day trial' -> createCheckoutAction re-fetches owner email from audit_run, ignores typed value, builds Stripe subscription Checkout -> 302 to Stripe-hosted Checkout
  1. User completes Stripe Checkout (no card, 14-day trial) -> Stripe success_url -> /api/billing/redeem-success?welcome=1&session_id=... -> redeemCheckoutSession ok -> setSessionCookie -> redirect /account?welcome=1
  1. /account renders welcome banner 'Trial started. 14 days, $29/mo after.'
- _Ends:_ /account?welcome=1, authenticated, subscription trialing, monitor armed

**S155 · Arrive from email link with email prefilled and locked** — ✅ clear

- _Preconditions:_ auth:out; subscription:none; audit:completed; link is /upgrade?audit_run=<uuid>&email=<owner> (email param present)
- _Steps:_
  1. User opens /upgrade?audit_run=<uuid>&email=owner@x.com -> page-gate passes -> email input renders with defaultValue=owner@x.com and readOnly=true (auditRunId && emailPrefill both truthy)
  1. User cannot edit email; clicks 'Start the 14-day trial' -> action re-fetches DB owner email anyway -> 302 to Stripe Checkout
  1. User completes -> redeem-success -> /account?welcome=1
- _Ends:_ /account?welcome=1, trialing

**S156 · Cold visitor hits /upgrade with no audit_run (page-gate bounce, silent)** — ⚠️ confusing

- _Preconditions:_ auth:out; subscription:none; audit:none; URL is bare /upgrade (no audit_run); DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE not set
- _Steps:_
  1. User navigates to /upgrade directly -> page-gate: !auditRunId -> redirect('/?from=upgrade&reason=no_audit')
  1. Landing loads with ?from=upgrade&reason=no_audit -> bannerCopy = BANNER_COPY['no_audit'] = undefined (only 'invalid_audit' is mapped) -> NO banner renders
  1. User sees the normal homepage with zero explanation for why they were bounced off /upgrade
- _Ends:_ Landing /, no banner, no context
- _Gap:_ reason=no_audit has no BANNER_COPY entry (only invalid_audit is mapped); the page-gate's own bounce reason is unrepresented -> silent redirect, user gets no explanation for the bounce

**S157 · Malformed/forged audit_run UUID in URL (page-gate bounce)** — ⚠️ confusing

- _Preconditions:_ auth:out; subscription:none; audit:none; URL is /upgrade?audit_run=not-a-uuid
- _Steps:_
  1. User opens /upgrade?audit_run=garbage -> page-gate: UUID_RE.test fails -> redirect('/?from=upgrade&reason=no_audit')
  1. Landing renders with no banner (same no_audit gap as above)
- _Ends:_ Landing /, no banner
- _Gap:_ Malformed UUID is treated identically to missing audit_run -> reason=no_audit -> no banner copy; user with a corrupted link gets no signal it was the link

**S158 · Valid-shaped but nonexistent/expired audit_run (action-level reject)** — ✅ clear

- _Preconditions:_ auth:out; subscription:none; audit:none; URL carries a well-formed UUID that doesn't exist in DB (expired/forged)
- _Steps:_
  1. User opens /upgrade?audit_run=<valid-but-unknown-uuid> -> page-gate passes (shape only, no DB check) -> form renders normally
  1. User clicks 'Start the 14-day trial' -> createCheckoutAction: getAuditRunOwnerEmail returns null (or throws) -> redirect('/?from=upgrade&reason=invalid_audit')
  1. Landing renders banner 'We couldn't match that audit. Run a fresh one below...'
- _Ends:_ Landing /, invalid_audit banner shown

**S159 · DB owner email malformed (defensive invalid_email loop-back)** — 🔁 loop

- _Preconditions:_ auth:out; subscription:none; audit:completed but the stored owner email row is malformed (legacy/bad data)
- _Steps:_
  1. User on /upgrade?audit_run=<uuid> clicks 'Start the 14-day trial' -> action fetches ownerEmail, isValidEmail(email) fails -> redirect('/upgrade?audit_run=<uuid>&error=invalid_email')
  1. /upgrade re-renders with red alert 'That email doesn't look right — try again.' and the form below
  1. User clicks submit again -> same malformed DB email -> same redirect -> error repeats every time
- _Ends:_ /upgrade with invalid_email error, form redisplayed
- _Gap:_ The email is re-derived from the DB and is read-only — user can't fix it. 'try again' is unactionable; resubmitting reproduces invalid_email indefinitely. No support path offered for this code.

**S160 · Billing not configured on environment (missing price id)** — 🛑 dead end

- _Preconditions:_ auth:out; subscription:none; audit:completed; env.STRIPE_PRICE_ID_MONTHLY unset
- _Steps:_
  1. User on /upgrade?audit_run=<uuid> clicks 'Start the 14-day trial' -> action: priceId falsy -> redirect('/upgrade?audit_run=<uuid>&error=billing_unconfigured')
  1. /upgrade re-renders with alert 'Billing isn't configured on this environment yet. Email support@driftcheck.io...'
  1. User can only email support; resubmitting reproduces the same error
- _Ends:_ /upgrade with billing_unconfigured error
- _Gap:_ No self-serve recovery; correct support email shown but the user is fully blocked until ops sets the env var

**S161 · Stripe Checkout creation fails (transient outage)** — ✅ clear

- _Preconditions:_ auth:out; subscription:none; audit:completed; STRIPE_PRICE_ID_MONTHLY set but createCheckoutSession throws
- _Steps:_
  1. User on /upgrade?audit_run=<uuid> clicks 'Start the 14-day trial' -> createCheckoutSession throws -> caught -> redirect('/upgrade?audit_run=<uuid>&error=checkout_failed')
  1. /upgrade re-renders with alert 'We couldn't reach Stripe to start your trial. Try again, or email support...'
  1. User clicks submit again -> if Stripe recovered, proceeds to Checkout; else error repeats
- _Ends:_ /upgrade with checkout_failed error, retryable

**S162 · User cancels on the Stripe-hosted Checkout page** — ✅ clear

- _Preconditions:_ auth:out; subscription:none; audit:completed; user reached Stripe Checkout then clicked back/cancel
- _Steps:_
  1. On Stripe Checkout user abandons -> Stripe cancel_url -> /upgrade?audit_run=<uuid>&canceled=1
  1. /upgrade renders status notice 'Checkout canceled — nothing was charged. Pick up where you left off below.' with the form redisplayed (audit_run still in hidden input)
  1. User clicks 'Start the 14-day trial' again -> new Checkout session -> 302 to Stripe
- _Ends:_ /upgrade?canceled=1, form ready to retry

**S163 · Bare /upgrade?canceled=1 with no audit_run (canceled + gate collide)** — ⚠️ confusing

- _Preconditions:_ auth:out; subscription:none; audit:none; URL is /upgrade?canceled=1 (no audit_run — e.g. createCheckoutSession built a no-audit cancel_url, or hand-edited)
- _Steps:_
  1. User opens /upgrade?canceled=1 -> page-gate runs FIRST: !auditRunId -> redirect('/?from=upgrade&reason=no_audit') BEFORE the canceled notice can render
  1. Landing loads with no banner (no_audit unmapped) -> the 'canceled — nothing charged' reassurance is never shown
- _Ends:_ Landing /, no banner
- _Gap:_ The canceled notice in /upgrade is unreachable without audit_run because the gate redirects first; a no-audit cancel_url (checkout.ts fallback branch) loses its 'nothing was charged' message entirely

**S164 · Already-subscribed user re-enters /upgrade and starts a SECOND trial** — ❌ broken

- _Preconditions:_ auth:in; subscription:active OR trialing; audit:completed; user opens /upgrade?audit_run=<uuid> again (e.g. old email link)
- _Steps:_
  1. User opens /upgrade?audit_run=<uuid> -> page-gate passes; /upgrade does NOT call getCurrentUser or check existing subscription -> full pricing form renders as if never subscribed
  1. User clicks 'Start the 14-day trial' -> createCheckoutAction has no already-subscribed guard -> creates a brand-new subscription Checkout -> 302 to Stripe
  1. User completes -> Stripe creates a SECOND subscription -> redeem-success -> /account?welcome=1
- _Ends:_ Two Stripe subscriptions for one workspace; /account shows the latest
- _Gap:_ No idempotency/already-subscribed check on /upgrade or in createCheckoutAction; a paying customer can be double-charged/double-subscribed by reusing the upgrade link

**S165 · Logged-in user reaches /upgrade — no auth awareness on the page** — ⚠️ confusing

- _Preconditions:_ auth:in (valid dc_session); subscription:none; audit:completed; user navigates to /upgrade?audit_run=<uuid>
- _Steps:_
  1. Authenticated user opens /upgrade?audit_run=<uuid> -> page never calls getCurrentUser -> renders identical anonymous pricing form; nav shows only '← Back to the audit' and the wordmark (no Account link)
  1. User proceeds with trial as if anonymous -> Checkout -> redeem-success re-sets the session cookie -> /account?welcome=1
- _Ends:_ /account?welcome=1, trialing
- _Gap:_ /upgrade is auth-agnostic: a logged-in user gets no 'you're signed in as X' context and no Account nav; the email is still re-derived from audit_run, so a signed-in user on a different account's audit link could subscribe under the audit owner, not themselves

**S166 · Dev preview bypass renders /upgrade with no audit (form non-functional)** — 🛑 dead end

- _Preconditions:_ auth:any; DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE=1 (local/dev or e2e); URL bare /upgrade (no audit_run)
- _Steps:_
  1. Developer opens /upgrade with bypass on -> page-gate skipped -> full page renders for layout/copy preview; no hidden auditRunId input is emitted (auditRunId empty)
  1. Developer clicks 'Start the 14-day trial' -> createCheckoutAction: formData auditRunId empty -> redirect('/?from=upgrade&reason=no_audit')
- _Ends:_ Landing /, no banner (preview submit always bounces)
- _Gap:_ Bypass is preview-only by design, but submitting silently bounces to home with no banner (no_audit unmapped) — confusing if a dev expects a test checkout

**S167 · Mid-checkout: redeem-success called with no session_id** — ⚠️ confusing

- _Preconditions:_ auth:out; user manually hits /api/billing/redeem-success with session_id missing (hand-edited or truncated success URL)
- _Steps:_
  1. Browser hits /api/billing/redeem-success (no session_id) -> handler: !sessionId -> NextResponse.redirect('/upgrade')
  1. /upgrade loads WITHOUT audit_run -> page-gate: !auditRunId -> redirect('/?from=upgrade&reason=no_audit') -> landing with no banner
- _Ends:_ Landing /, no banner
- _Gap:_ redeem-success bounces a session-less success URL to bare /upgrade, which the gate immediately re-bounces to home with no banner; a user whose success URL lost its session_id ends up on the homepage despite having paid

**S168 · Checkout succeeded but session redemption throws** — ❌ broken

- _Preconditions:_ auth:out; user completed Stripe Checkout; redeemCheckoutSession throws (Stripe API error during redeem)
- _Steps:_
  1. Stripe success_url -> /api/billing/redeem-success?welcome=1&session_id=... -> redeemCheckoutSession throws -> caught -> redirect('/account?error=session_redeem_failed')
  1. /account loads: if cookie not yet set and no workspace -> may render NoWorkspaceError 'Your trial is starting…' OR error banner session_redeem_failed depending on workspace state
  1. User has paid but cookie was never set by this path; relies on the webhook (bindWorkspaceForCheckout) to have created the workspace
- _Ends:_ /account?error=session_redeem_failed (possibly without session cookie)
- _Gap:_ On redeem throw, no session cookie is set; if the user isn't otherwise authenticated they land on an error/NoWorkspace screen despite a completed payment, recoverable only via the async webhook + re-auth

**S169 · redeem-success returns user_not_found (structurally-unreachable fallback)** — ⚠️ confusing

- _Preconditions:_ auth:out; checkout complete; redeemCheckoutSession returns kind=user_not_found (defaultResolveUserIdByEmail normally upserts, so this is a guarded edge)
- _Steps:_
  1. redeem-success: result.kind==='user_not_found' -> redirect('/account?error=webhook_pending') (no cookie set)
  1. /account loads with error=webhook_pending banner; no session cookie -> if unauthenticated, page.tsx redirects to /signin?next=/account
- _Ends:_ /account?error=webhook_pending or bounced to /signin
- _Gap:_ Paid user with no cookie is pushed toward /signin with a 'webhook_pending' code; the copy frames it as propagation but the user has no clear next step beyond waiting

**S170 · Successful redeem without welcome flag (return visit via fresh session link)** — ✅ clear

- _Preconditions:_ auth:out; user re-opens a redeem-success URL where welcome param is absent/0; session still redeemable (~24h window)
- _Steps:_
  1. Browser hits /api/billing/redeem-success?session_id=... (no welcome) -> redeemCheckoutSession ok -> setSessionCookie -> redirect('/account') (no ?welcome=1)
  1. /account renders the normal subscription state (trialing/active) with NO welcome banner
- _Ends:_ /account, authenticated, subscription state shown

**S171 · Back-to-audit escape hatch from /upgrade** — ✅ clear

- _Preconditions:_ auth:any; subscription:none; audit:completed; user on /upgrade?audit_run=<uuid> decides not to subscribe
- _Steps:_
  1. User clicks '← Back to the audit' in /upgrade nav -> Link href='/' -> navigates to landing /
  1. Landing renders normally (no from=upgrade param, no banner)
- _Ends:_ Landing /
- _Gap:_ 'Back to the audit' actually returns to the homepage, not to /audits/[runId] — the label implies it goes back to the user's audit results but it does not

### Entry point — deep-links-and-auth-gates — Directly visiting /account, /audits/[runId], /upgrade, /account/sandbox with no auth or wrong user. There is NO middleware; each page self-gates. /account + /account/sandbox auth-gate; /audits/[runId] is UUID-gated (no per-user check); /upgrade is audit_run-gated (no auth). Source of truth: getCurrentUser() (src/lib/auth/identity.ts) over the HMAC dc_session cookie (src/lib/auth/session.ts); ?next= round-trips pass through sanitizeNext (src/lib/auth/safe-next.ts, DEFAULT_NEXT=/account).

**S172 · Unauthenticated deep-link to /account redirects to sign-in carrying next=/account** — ✅ clear

- _Preconditions:_ auth: out (no dc_session cookie). subscription: n/a. audit: n/a. device: any.
- _Steps:_
  1. User navigates directly to /account -> account/page.tsx awaits getCurrentUser(), returns null
  1. Page builds URLSearchParams({next:'/account'}) (no email hint since sp.email empty) -> redirect('/signin?next=/account')
  1. Browser lands on /signin step=email -> SignInForm renders with hidden next=/account; 'Email me a code' + (if configured) 'Continue with Google'
  1. User submits email -> requestOtpAction -> redirect('/signin?step=code&email=X&next=/account')
  1. User enters code -> verifyOtpAction success -> setSessionCookie -> redirect(next) = /account
  1. /account re-evaluates getCurrentUser() (now a user) -> renders AccountView (or NoWorkspace block)
- _Ends:_ User authenticated and returned to /account; the next= round-trip closes cleanly.

**S173 · Unauthenticated /account with email hint prefills sign-in** — ✅ clear

- _Preconditions:_ auth: out. A dashboard/billing email link of form /account?email=foo@bar.com opened on a new device.
- _Steps:_
  1. User opens /account?email=foo@bar.com -> getCurrentUser() null
  1. Page sets params next=/account AND email=foo@bar.com (emailHint non-empty) -> redirect('/signin?next=/account&email=foo@bar.com')
  1. /signin parses sp.email through emailSchema -> emailPrefill='foo@bar.com', step=email -> SignInForm email field prefilled, hidden next=/account
  1. User clicks 'Email me a code' -> redirect to step=code with same email+next -> verifies -> redirect('/account')
- _Ends:_ Returned to /account with the intended email pre-filled across the OTP flow.

**S174 · Already-authenticated visitor hits /signin and is bounced to next (or /account)** — ✅ clear

- _Preconditions:_ auth: in (valid dc_session). audit/sub: any.
- _Steps:_
  1. User navigates to /signin?next=/account (e.g. via a bookmark or the landing's hardcoded 'Sign In' B1 link) -> signin/page.tsx awaits getCurrentUser(), returns a user
  1. next = sanitizeNext(sp.next) = '/account' -> redirect(next) immediately; SignInForm never renders
  1. Browser lands on /account -> renders snapshot
- _Ends:_ Authenticated user short-circuits the sign-in surface straight to /account.
- _Gap:_ B1-adjacent: an already-logged-in user can only reach /account by clicking the landing's mislabeled 'Sign In' link, which then bounces them here — works, but the nav copy ('Sign In' vs 'Account') is the documented B1 confusion. Not a redirect bug per se.

**S175 · Sign-in next= pointed back at /signin is neutralized to /account** — ✅ clear

- _Preconditions:_ auth: out. URL crafted/leaked as /signin?next=/signin or /signin?next=%2Fsignin%3Fstep%3Dcode.
- _Steps:_
  1. User opens /signin?next=/signin... -> getCurrentUser() null -> form renders
  1. sanitizeNext sees v startsWith '/signin' -> returns DEFAULT_NEXT '/account'; hidden next input = /account
  1. User completes OTP/Google -> redirect('/account') not back to /signin
- _Ends:_ Lands on /account instead of bouncing through /signin again.
- _Gap:_ none — anti-bounce guard works as designed.

**S176 · Open-redirect attempt in next= falls back to /account** — ✅ clear

- _Preconditions:_ auth: out. Malicious link /signin?next=https://evil.com or //evil.com or /\evil.
- _Steps:_
  1. User (victim) opens /signin?next=https://evil.com -> form renders
  1. On submit, verifyOtpAction calls sanitizeNext(next): contains ':' (or starts '//', '/\\', backslash, whitespace) -> returns '/account'
  1. Success -> redirect('/account'), never the off-origin host
- _Ends:_ Authenticated and sent to same-origin /account; off-origin redirect blocked.
- _Gap:_ none — open-redirect guard holds at both render and action.

**S177 · Authenticated user with valid cookie but NO workspace row hits permanent 'trial is starting' dead-end** — 🛑 dead end

- _Preconditions:_ auth: in (signed in via OTP/Google straight to /account). subscription: none. audit: none. workspace: none.
- _Steps:_
  1. User navigates to /account -> getCurrentUser() returns a user
  1. loadAccountSnapshot throws NoWorkspaceError -> noWorkspace=true (deliberately NOT redirected to avoid an /account <-> error loop)
  1. Page renders the §Setting up / 'Your trial is starting… Stripe is propagating your checkout' block + support mailto
  1. No audit CTA, no AccountView, no link forward exists on this screen
- _Ends:_ Stuck on a 'trial starting' screen that will never resolve (no checkout is propagating).
- _Gap:_ A logged-in user with no workspace is told a trial is starting that never will. The only affordances are 'refresh' and a support mailto. No 'run an audit' action (B2) and the copy misdiagnoses a never-subscribed user as mid-checkout.

**S178 · Direct /upgrade with no audit_run bounces to landing — but with no banner copy (silent)** — ⚠️ confusing

- _Preconditions:_ auth: any (no auth gate on /upgrade). audit_run param absent. DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE unset (prod).
- _Steps:_
  1. User navigates to /upgrade with no query -> auditRunId='' -> UUID_RE fails
  1. bypassGate false -> redirect('/?from=upgrade&reason=no_audit')
  1. Landing renders; its BANNER_COPY maps only 'invalid_audit', NOT 'no_audit' -> no banner shows
  1. User sees a normal landing page with zero explanation for the bounce
- _Ends:_ On the landing, no error feedback; user doesn't know why /upgrade refused them.
- _Gap:_ The /upgrade page-gate uses reason=no_audit, but the landing's BANNER_COPY has no entry for it — the bounce is silent. Either add a no_audit banner or align the reason code with the existing invalid_audit copy.

**S179 · Direct /upgrade with a malformed audit_run UUID bounces to landing silently** — ⚠️ confusing

- _Preconditions:_ auth: any. audit_run present but not a UUIDv4 (e.g. /upgrade?audit_run=abc).
- _Steps:_
  1. User opens /upgrade?audit_run=abc -> UUID_RE.test fails
  1. redirect('/?from=upgrade&reason=no_audit') (same code path as missing)
  1. Landing shows no banner (no_audit unmapped)
- _Ends:_ Landing with no feedback.
- _Gap:_ Same no_audit unmapped-banner gap; a typo'd/forged upgrade link dead-ends silently with no guidance.

**S180 · Direct /upgrade with a well-formed-but-nonexistent audit_run renders the form, then bounces on submit** — ✅ clear

- _Preconditions:_ auth: any. audit_run is a syntactically valid UUIDv4 that doesn't exist in DB.
- _Steps:_
  1. User opens /upgrade?audit_run=<valid-uuid-not-in-db> -> page-gate passes (UUID_RE ok) -> pricing page + form render with the hidden auditRunId
  1. User clicks 'Start the 14-day trial' -> createCheckoutAction re-checks UUID (ok) -> getAuditRunOwnerEmail returns null
  1. redirect('/?from=upgrade&reason=invalid_audit') -> landing DOES show the invalid_audit banner
- _Ends:_ Lands on the landing WITH the invalid_audit banner explaining the audit couldn't be found.
- _Gap:_ none — the existence check is at the action, not the page-gate, so the page renders first; but the eventual feedback is correct. Mild: a forged valid-format UUID gets a full pricing page before rejection.

**S181 · Direct /upgrade with valid audit_run but billing not configured loops within /upgrade** — ✅ clear

- _Preconditions:_ auth: any. audit_run valid + owner email resolves. STRIPE_PRICE_ID_MONTHLY unset on this env.
- _Steps:_
  1. User opens /upgrade?audit_run=<valid> -> form renders
  1. Submit -> createCheckoutAction: ownerEmail ok, isValidEmail ok, priceId missing -> redirect('/upgrade?audit_run=<valid>&error=billing_unconfigured')
  1. /upgrade re-renders with the billing_unconfigured alert banner + form again
- _Ends:_ Back on /upgrade with an alert telling the user to email support; form still present.
- _Gap:_ none — self-consistent error round-trip back to the same page with copy. (Only a config-env case.)

**S182 · Direct /audits/[runId] with a malformed (non-UUID) id shows 'Audit not found'** — ✅ clear

- _Preconditions:_ auth: any (no auth gate). runId not a UUIDv4 (e.g. /audits/foo).
- _Steps:_
  1. User navigates to /audits/foo -> server shell renders, AuditStatus island polls /api/audit-runs/foo
  1. Route handler UUID_RE.test('foo') fails -> 404 {code:'not_found'}
  1. Island sets state kind='not_found' -> renders 'Audit not found.' with a 'run a new audit' link to /
- _Ends:_ Clear not-found screen with a link back to the homepage.

**S183 · Direct /audits/[runId] with a valid-format UUID that doesn't exist shows 'Audit not found'** — ✅ clear

- _Preconditions:_ auth: any. runId is a syntactically valid UUIDv4 with no DB row.
- _Steps:_
  1. User opens /audits/<valid-uuid-not-in-db> -> island polls /api/audit-runs/<uuid>
  1. UUID passes regex, DB query returns no row -> 404 not_found
  1. Island -> 'Audit not found.' + 'run a new audit' link
- _Ends:_ Not-found screen; user routed to homepage to start over.

**S184 · WRONG-USER deep-link to someone else's /audits/[runId] shows the full report (no per-user check)** — ❌ broken

- _Preconditions:_ auth: in as user B (or out entirely). runId belongs to user A's audit; URL obtained via a leaked/forwarded link.
- _Steps:_
  1. User B (or anonymous) opens /audits/<userA-run-uuid> -> island polls /api/audit-runs/<uuid>
  1. Route handler does NO ownership check — authorization rests solely on UUIDv4 unguessability (comment lines 165-167) -> returns A's status + masked report
  1. Once completed, B sees A's severity donut, KPIs, detector bars, top findings, and a working 'Download the full PDF' link (5-min signed URL minted per poll)
- _Ends:_ User B views user A's audit results and can download A's PDF.
- _Gap:_ No per-user authorization on /audits/[runId] or /api/audit-runs/[id]; anyone holding the run UUID (logged in as anyone, or logged out) gets the full masked report + a fresh signed PDF URL. Acknowledged as 'UUID unguessability' but a forwarded link / referer leak exposes another customer's findings. Magic-link tightening is deferred (V1.5).

**S185 · Direct /account/sandbox in production 404s (dev-only gate)** — ✅ clear

- _Preconditions:_ auth: any. Prod env (DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE unset).
- _Steps:_
  1. User navigates to /account/sandbox -> sandbox/page.tsx checks env flag !== '1' -> notFound()
  1. Next renders the 404 not-found page
- _Ends:_ 404 — the sandbox preview is unreachable in production.
- _Gap:_ none — and notably /account/sandbox does NOT run getCurrentUser, so it is purely env-gated, not auth-gated. In prod the env gate makes that moot.

**S186 · Direct /account/sandbox on localhost (flag set) renders a faux paying account with no real auth** — ✅ clear

- _Preconditions:_ auth: any (cookie irrelevant). dev env with DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1. ?state defaults to trialing.
- _Steps:_
  1. Dev opens /account/sandbox -> env flag === '1' -> bypasses notFound
  1. Page never calls getCurrentUser; pulls a real-ish snapshot (or mock) and renders AccountView isSandbox=true
  1. All mutating controls (Sign Out, Manage billing, CSV upload, Stage) are disabled buttons; state-toggle links (trialing/active/past_due/canceling/clean) switch ?state=
- _Ends:_ Static preview of /account in the requested subscription state; no server actions fire.
- _Gap:_ Dev-only. Inherits B3: the 'Continuous monitor' apparatus always renders even for the 'clean' (sub=null) state — but this is a preview surface, not a prod risk.

**S187 · Authenticated /account server action (Manage billing / reupload) re-checks auth and can re-trigger the sign-in round-trip** — ⚠️ confusing

- _Preconditions:_ auth: cookie present at page render but expired/cleared by the time the action POSTs (30d TTL boundary, or signed out in another tab).
- _Steps:_
  1. User on /account clicks 'Manage billing →' (openCustomerPortalAction) or submits 'Stage for next scan' (reuploadCsvAction)
  1. Action calls getCurrentUser() -> null -> redirect('/signin?next=/account')
  1. /signin renders; after OTP/Google -> redirect('/account') (next round-trips), but the original action (open portal / stage CSV) is NOT resumed
- _Ends:_ Back on /account signed in, but the billing-portal/CSV intent is lost — user must click the button again.
- _Gap:_ The next= round-trip returns to /account but drops the specific action intent (no deep-link back to the portal or a 're-try upload' affordance). For a past_due user trying to fix a card this adds friction.

**S188 · Google OAuth deep-link round-trip preserves next through the callback** — ⚠️ confusing

- _Preconditions:_ auth: out. User clicked 'Continue with Google' from /signin?next=/account.
- _Steps:_
  1. /signin renders googleHref=/api/auth/google/start?next=/account -> user clicks
  1. google/start sets dc_oauth_next cookie (=sanitized next) + state/verifier -> redirects to Google
  1. Google redirects to /api/auth/google/callback -> next = sanitizeNext(dc_oauth_next cookie) = /account
  1. On success: mint dc_session, clear oauth cookies, redirect(next) = /account
  1. On state mismatch/denied/failed: redirect('/signin?error=oauth_*') — back at /signin (next lost on the error path)
- _Ends:_ Success -> /account. Failure -> /signin with an error banner but WITHOUT the next param.
- _Gap:_ OAuth error redirects (/signin?error=oauth_state|denied|failed|unavailable) drop the next param, so after re-authing via code the user defaults to /account even if they originally deep-linked elsewhere. Benign while /account is the only protected target, but the round-trip silently loses next on every OAuth failure.

**S189 · Stripe redeem-success deep-link with no session_id bounces to /upgrade, which then bounces to landing (chained, possibly silent)** — ⚠️ confusing

- _Preconditions:_ auth: any. User hits /api/billing/redeem-success directly or via a truncated success URL with no session_id.
- _Steps:_
  1. GET /api/billing/redeem-success with no session_id -> redirect('/upgrade')
  1. /upgrade page-gate: no audit_run -> redirect('/?from=upgrade&reason=no_audit')
  1. Landing renders with no banner (no_audit unmapped)
- _Ends:_ User ends on the landing with no explanation after a two-hop redirect chain.
- _Gap:_ A malformed/replayed redeem-success link chains redeem-success -> /upgrade -> landing and lands silently (no_audit banner gap again). The intermediate /upgrade bounce is invisible; the user just sees the homepage.

**S190 · Stripe redeem-success deep-link with a stale/invalid session_id lands on /account?error=session_redeem_failed (auth-gated)** — ⚠️ confusing

- _Preconditions:_ auth: out (no prior cookie). session_id present but expired (>~24h) or already-consumed.
- _Steps:_
  1. GET /api/billing/redeem-success?session_id=<stale> -> redeemCheckoutSession throws OR returns non-ok -> redirect('/account?error=session_redeem_failed') WITHOUT setting a cookie
  1. /account -> getCurrentUser() null (no cookie was set) -> redirect('/signin?next=/account') — the error=session_redeem_failed param is DROPPED
  1. User signs in -> redirect('/account') with no error banner
- _Ends:_ User reaches /account after signing in, but the 'we couldn't confirm your checkout / email support' message is lost in the auth-gate redirect.
- _Gap:_ redeem-success routes failures to /account?error=… but when no session cookie was set the /account auth-gate immediately redirects to /signin and strips the ?error, so the failure copy (charged-but-not-confirmed, contact support) never renders. The error param survives only when a cookie already exists.

### Entry point — email-and-cross-device — Opening a report/dashboard/digest/PDF link from email on a new device (no dc_session cookie); includes the PDF-link-TTL-expired case. Real link targets in code: (a) audit-ready email CTA = a RAW 7-day Supabase signed PDF URL (send.ts EMAIL_PDF_URL_TTL_SECONDS=7d → audit-ready.tsx:106 href={pdfDownloadUrl}); the audit-ready email contains NO link to the /audits/[runId] results page. (b) monitor-digest "Open dashboard →" = bare ACCOUNT_URL (/account, no ?email hint). (c) trial-welcome + subscription-active "Open your dashboard →" = buildAccountUrl({email}) (/account?email=...). The /audits/[runId] poll route and /api/audit-runs/[id]/pdf re-mint route are gated only by UUID unguessability — no cookie required, so they work cross-device. The /audits/expired page exists but NO code path links to it.

**S191 · Audit-ready email PDF link clicked within 7 days, new device** — ✅ clear

- _Preconditions:_ No dc_session cookie. Completed paid audit. Email sent <7d ago. Supabase signed URL still valid.
- _Steps:_
  1. User taps 'Download your audit (PDF)' in the audit-ready email -> browser opens the raw Supabase signed URL directly (not a Driftcheck route)
  1. Supabase serves the PDF inline/as download -> file opens
- _Ends:_ PDF viewed on the new device. No Driftcheck page, no auth, no session established.

**S192 · Audit-ready email PDF link clicked AFTER 7 days (TTL expired)** — ❌ broken

- _Preconditions:_ No cookie. Audit-ready email is >7d old. The embedded URL is a raw Supabase signed URL whose JWT exp has passed.
- _Steps:_
  1. User taps 'Download your audit (PDF)' -> browser hits the stale Supabase signed URL
  1. Supabase returns a raw XML/JSON error (InvalidJWT / 'exp claim timestamp check failed' / AccessDenied), not a Driftcheck page
- _Ends:_ User sees an unstyled Supabase storage error in the browser. They are NOT routed to /audits/expired and get no recovery CTA.
- _Gap:_ The audit-ready email's CTA is a raw 7-day Supabase signed URL, not the never-expiring /api/audit-runs/[id]/pdf re-minting route. The styled /audits/expired recovery page exists but nothing links to it, so an expired PDF link dead-ends on a raw storage error with zero path back to re-run.

**S193 · User lands on /audits/expired directly (orphaned page)** — ✅ clear

- _Preconditions:_ No cookie. User somehow navigates to /audits/expired (manual URL, old bookmark, or a hypothetical future wiring).
- _Steps:_
  1. Navigate to /audits/expired -> static page renders: 'This download link expired.' + 7-day/90-day explanation
  1. User clicks 'Run a new audit' (or 'Run another audit' in nav) -> lands on / (landing)
- _Ends:_ On the landing page, can open the audit modal to start a new paid audit.
- _Gap:_ Page itself is fine and recovers gracefully — but it is orphaned: no real expired PDF link routes here, so the only way to see it is direct navigation. Recovery also forces paying for a brand-new audit rather than re-fetching the existing report.

**S194 · User saved the /audits/[runId] results URL and reopens it cross-device** — ✅ clear

- _Preconditions:_ No cookie. User previously had/kept the results page URL. Run completed, PDF exists.
- _Steps:_
  1. Open /audits/[runId] on new device -> server shell renders, AuditStatus polls /api/audit-runs/[id]
  1. Route is UUID-gated only (no cookie check) -> returns completed snapshot + masked report
  1. Page shows full dashboard + 'Download the full PDF' button -> click hits /api/audit-runs/[id]/pdf which re-mints a fresh 2-min signed URL and 302s to it -> PDF downloads
- _Ends:_ Full report + a never-expiring PDF download, no login required, on any device.
- _Gap:_ Works only because the user kept the /audits/[runId] URL. The audit-ready email never contains this URL — it only embeds the expiring raw PDF link — so most users never have the durable link.

**S195 · Monitor digest 'Open dashboard' clicked on new device (no session)** — ⚠️ confusing

- _Preconditions:_ No cookie. Active monitor subscriber. Nightly digest email received. Real workspace exists.
- _Steps:_
  1. Tap 'Open dashboard →' in digest -> navigates to bare /account (ACCOUNT_URL, no ?email)
  1. /account getCurrentUser()=null -> redirect to /signin?next=/account (no email hint attached)
  1. /signin renders with an EMPTY email field
- _Ends:_ On /signin, email field blank, must type email + request OTP (or Google).
- _Gap:_ Monitor-digest uses bare ACCOUNT_URL instead of buildAccountUrl({email}). trial-welcome and subscription-active emails correctly prefill ?email so /signin pre-fills the OTP field; the digest does not, adding avoidable friction on the email a subscriber clicks most often.

**S196 · Digest -> sign-in -> OTP success, lands on /account** — ✅ clear

- _Preconditions:_ No cookie. Real workspace + active sub + audit on file. Digest link followed; on /signin?next=/account.
- _Steps:_
  1. Enter email -> 'Email me a code' -> redirect to /signin?step=code&email=...&next=/account
  1. Enter 6-digit code -> 'Verify and Sign In' -> dc_session set, redirect to sanitized next (/account)
  1. /account renders AccountView: subscription status, last scan, findings, audit history, 'Latest run: open report ↗'
- _Ends:_ Authenticated on /account with full dashboard; can open latest report and manage billing.

**S197 · Digest -> sign-in via Google on new device** — ✅ clear

- _Preconditions:_ No cookie. GOOGLE_CLIENT_ID/SECRET configured. Real workspace. On /signin?next=/account.
- _Steps:_
  1. Click 'Continue with Google' -> full-page nav to /api/auth/google/start?next=/account (sets oauth state/verifier/next cookies)
  1. Complete Google consent -> /api/auth/google/callback validates state+token, resolveUserIdByEmail, sets dc_session -> redirect to sanitized next (/account)
  1. /account renders AccountView
- _Ends:_ Authenticated on /account.

**S198 · Digest -> sign-in, but Checkout email != audit email (stub workspace)** — 🛑 dead end

- _Preconditions:_ No cookie. Sub active under Checkout email; audit/key under a different email. Signs in with the Stripe/Checkout email -> workspace is a stub (no stripeKeyEncrypted).
- _Steps:_
  1. Follow digest -> /signin -> OTP/Google success -> /account
  1. loadAccountSnapshot returns isStub=true with sub present -> AccountView renders red alert: 'subscription active, but the monitor has nothing to scan… email support… or run a fresh audit at the homepage'
  1. CSV re-upload section is HIDDEN (gated by !isStub); only recovery is a text 'homepage' link or support mailto
- _Ends:_ On /account seeing a paid-but-empty monitor with no real action button to fix it.
- _Gap:_ B2: no real 'run an audit' / 'add Stripe key' action on /account; recovery is only a text homepage link or emailing support. Cross-device sign-in with the 'wrong' (but valid) email surfaces the stub state with no in-product fix.

**S199 · Digest -> sign-in succeeds but no workspace row exists** — 🛑 dead end

- _Preconditions:_ No cookie. Valid user identity (e.g. signed up via OTP) but loadAccountSnapshot throws NoWorkspaceError (no workspace yet).
- _Steps:_
  1. Follow digest -> /signin -> OTP/Google success -> redirect to /account
  1. /account catches NoWorkspaceError -> renders the static 'Your trial is starting… Stripe is propagating your checkout' block + support mailto
  1. No AccountView, no audit CTA, no refresh that will ever succeed (no checkout is actually propagating)
- _Ends:_ Stuck on a 'trial is starting' screen that will never resolve.
- _Gap:_ The NoWorkspace state always frames itself as 'checkout propagating', misdiagnosing a user who has no workspace at all. No 'run your first audit' CTA here (B2's most severe form) — the only escape is manually navigating to / or emailing support.

**S200 · Digest clicked right after Checkout while webhook still propagating** — ✅ clear

- _Preconditions:_ No cookie. Just completed Checkout; sub row not yet written (webhook race). Following a transactional/digest link.
- _Steps:_
  1. Follow link -> /account -> sign in -> AccountView with snapshot.subscription=null
  1. Renders headline 'Setting up your subscription…' (muted) + 'Stripe hasn't finished propagating…', Manage-billing hidden
  1. User refreshes after a few seconds -> webhook lands -> status flips to trialing/active
- _Ends:_ After refresh, /account shows real subscription state.
- _Gap:_ This legitimate propagating state is visually IDENTICAL to the B3 'no subscription ever' state (both render sub=null -> 'Setting up your subscription…'), so a no-sub user can't tell they're not actually mid-checkout.

**S201 · Trial-welcome / subscription-active email opened on new device (email prefilled)** — ✅ clear

- _Preconditions:_ No cookie. Real workspace + sub. Following trial-welcome or subscription-active 'Open your dashboard →' (built with buildAccountUrl({email})).
- _Steps:_
  1. Tap 'Open your dashboard →' -> /account?email=<recipient>
  1. /account getCurrentUser()=null -> redirect to /signin?next=/account&email=<recipient> (email hint preserved)
  1. /signin renders with email field PRE-FILLED -> user requests code, verifies -> /account
- _Ends:_ Authenticated on /account; sign-in friction minimized by the prefilled email.

**S202 · Cross-device sign-in completes, user navigates 'home' and sees 'Sign In' again** — ⚠️ confusing

- _Preconditions:_ Now authenticated (dc_session set) after following an email link and signing in.
- _Steps:_
  1. From /account, user clicks the 'Driftcheck' wordmark -> lands on / (landing)
  1. Landing nav is a server component but hardcodes <Link href="/signin">Sign In</Link>; it never calls getCurrentUser()
  1. User, though logged in, sees 'Sign In' (not 'Account') and no link back to /account
- _Ends:_ On the landing page as an authenticated user but presented as anonymous; no nav path back to /account.
- _Gap:_ B1: landing nav doesn't reflect auth state. A user who just signed in cross-device returns to '/' and is told to 'Sign In' again, with no 'Account' link — must re-type /account or dig back through email.

**S203 · Email link opened in webview that strips cookies, repeated /account bounces** — ⚠️ confusing

- _Preconditions:_ In-app email webview (Gmail/Outlook) that doesn't persist cookies across opens. User has real workspace.
- _Steps:_
  1. Tap digest/welcome link -> /account -> no cookie -> /signin?next=/account
  1. Sign in successfully -> dc_session set in webview -> redirect to /account renders
  1. Webview closes; reopening the same email link in a fresh webview again has no cookie -> /account -> /signin again
- _Ends:_ Dashboard reachable each session, but every fresh email-link open forces a new OTP sign-in.
- _Gap:_ No durable magic-link verification (H3 deferred); cookie-stripping webviews force repeated OTP. Digest's missing email hint (bare ACCOUNT_URL) compounds the re-entry friction each time.

**S204 · OTP code expired by the time user enters it (cross-device delay)** — ✅ clear

- _Preconditions:_ On a new device, requested an OTP from an email-link bounce; 10-minute code window elapsed (switching devices/checking inbox).
- _Steps:_
  1. On /signin?step=code, user pastes the now-stale 6-digit code -> 'Verify and Sign In'
  1. verifyOtpAction fails -> redirect to /signin?step=code&email=...&next=...&error=otp_expired
  1. Alert shows 'That code expired — request a new one.'; user clicks '← Use a different email' or re-requests via the same email
  1. New code requested -> entered in time -> /account
- _Ends:_ Recovers after requesting a fresh code; reaches /account.

**S205 · OTP locked out after too many tries on the new device** — ⚠️ confusing

- _Preconditions:_ New device, several wrong/expired code attempts.
- _Steps:_
  1. Submit code repeatedly -> redirect to /signin?...&error=otp_locked -> 'Too many tries — request a fresh code.'
  1. User must request a fresh code and wait; no other affordance on the page besides re-requesting / different email
- _Ends:_ Temporarily blocked on /signin; can recover only by requesting a new code (and waiting out the lock).
- _Gap:_ Lock copy says 'request a fresh code' but the lock may also throttle new requests; no countdown or explicit wait guidance shown, so the user can loop on retry.

**S206 · Google OAuth state cookie missing in cross-device/webview flow** — ⚠️ confusing

- _Preconditions:_ Following an email link, user starts Google sign-in; the dc_oauth_state/verifier cookies are dropped (webview, privacy mode) between /start and /callback.
- _Steps:_
  1. Click 'Continue with Google' -> /api/auth/google/start sets oauth cookies, redirects to Google
  1. Return to /api/auth/google/callback -> dc_oauth_state cookie absent (or state mismatch) -> redirect /signin?error=oauth_state, oauth cookies cleared
  1. /signin shows 'That Google sign-in didn't verify — please try again.'; user retries Google or falls back to OTP
- _Ends:_ Back on /signin with an error; can retry Google or use email code.
- _Gap:_ Cookie-restrictive webviews can break the OAuth state round-trip on first try; the user must know to fall back to OTP (the error copy hints it). No automatic fallback.

**S207 · Forwarded email — recipient opens someone else's audit/PDF link** — ❌ broken

- _Preconditions:_ No cookie. Original recipient forwarded the audit-ready email (or a /audits/[runId] URL) to a third party.
- _Steps:_
  1. Forwarded party taps the PDF link (within 7d) -> raw Supabase signed URL serves the PDF, OR opens /audits/[runId] -> UUID-only gate returns the masked report
  1. No identity/ownership check is performed on either route
- _Ends:_ A non-owner views the (masked) report and/or downloads the PDF.
- _Gap:_ Both /api/audit-runs/[id], /api/audit-runs/[id]/pdf, and the raw emailed Supabase URL authorize purely on UUID unguessability — no session/ownership check. A forwarded link grants full report+PDF access to anyone; cross-device 'recovery' has no auth boundary.

**S208 · Digest link -> sign-in -> /account, but latest audit FAILED (cross-device blind spot)** — ⚠️ confusing

- _Preconditions:_ No cookie. Real workspace; an audits row exists but the most recent run failed (no completed run).
- _Steps:_
  1. Follow digest -> sign in -> /account renders
  1. hasAudit=true (audits row) but getLatestCompletedRunId=null -> 'Latest run: open report ↗' HIDDEN; Next scan shows 'armed'; Audit history excludes the failed run
  1. No indication anywhere on /account that the last audit failed
- _Ends:_ On /account, monitor appears armed with no report link and no failure signal.
- _Gap:_ A failed audit is invisible on /account (history lists completed runs only; no report link). The only place the failure is visible is /audits/[runId], whose URL the email never provided — so a cross-device user has no way to learn the scan failed.

**S209 · User clicks digest expecting the new findings, but digest has no per-finding link** — ⚠️ confusing

- _Preconditions:_ No cookie. Active subscriber receives a digest listing new drifts.
- _Steps:_
  1. Read digest: lists top findings + '+N more in your dashboard'
  1. Only actionable link is 'Open dashboard →' (bare /account) -> sign-in bounce -> after auth, /account 'Top findings' shows up to 5 with no ack/dismiss controls (dashboard ack/dismiss is still TODO)
- _Ends:_ On /account viewing findings, but cannot acknowledge/dismiss them and there is no deep link to a specific finding.
- _Gap:_ Digest promises 'acknowledge or dismiss each in the dashboard' (monitor-digest subhead) but /account has no ack/dismiss affordance yet, and there is no per-finding deep link — the cross-device click delivers less than the email implies.

**S210 · PDF link opened cross-device while run still rendering (PDF not yet ready)** — ✅ clear

- _Preconditions:_ No cookie. User kept /audits/[runId] URL and opens it shortly after completion, before pdfBlobRef is written.
- _Steps:_
  1. Open /audits/[runId] -> poll returns completed but hasPdf=false -> CTA shows '⟳ Rendering your PDF…' spinner instead of a download button
  1. Polling continues every 5s; once pdfBlobRef lands, button 'Download the full PDF' appears -> /api/audit-runs/[id]/pdf re-mints + 302s -> PDF downloads
- _Ends:_ PDF download becomes available after the render lands; no login needed.

### Entry point — secondary-and-chrome — Footer nav, /detectors, /privacy, /terms, support/contact mailto, wordmark/home links, theme-toggle persistence, 404/unknown routes, and back-button behavior after each major action.

**S211 · Landing footer → Privacy → back to landing via footer Back link** — ✅ clear

- _Preconditions:_ Any auth state; on / (B1: nav always shows 'Sign In' regardless of session)
- _Steps:_
  1. User scrolls to landing footer (src/app/page.tsx:493-516) -> sees 'Privacy' and 'Terms' links under Footer nav
  1. Click 'Privacy' (href=/privacy) -> /privacy renders its own minimal header (wordmark + 'Start your audit'), policy body, footer
  1. In /privacy footer click '← Back to Driftcheck' (href=/) -> returns to landing /
- _Ends:_ Back on landing / with full dc-nav chrome restored

**S212 · Privacy ⇄ Terms cross-links are asymmetric (no direct Privacy link from privacy footer)** — ✅ clear

- _Preconditions:_ On /privacy
- _Steps:_
  1. On /privacy, footer shows '← Back to Driftcheck' (/) and a single 'Terms' link (src/app/privacy/page.tsx:138-142) -> no 'Privacy' self-link
  1. Click 'Terms' -> /terms renders
  1. On /terms footer, links are '← Back to Driftcheck' (/) and 'Privacy' (src/app/terms/page.tsx:128-132) -> click 'Privacy' returns to /privacy
- _Ends:_ User can hop Privacy↔Terms, but only one legal link is offered per page (each links only to the other, never itself)
- _Gap:_ Footer legal nav differs from the landing footer which shows BOTH Privacy and Terms; the legal pages only expose the opposite page, so there is no single consistent legal-nav cluster across surfaces

**S213 · Privacy/Terms 'Start your audit' header link drops user on landing top, not pricing** — ⚠️ confusing

- _Preconditions:_ On /privacy or /terms
- _Steps:_
  1. User reads policy, wants to act -> clicks header 'Start your audit' (src/app/privacy/page.tsx:25-31 / terms:25-32, href=/)
  1. Browser navigates to / (landing top, hero) -> NOT to /#pricing where the audit cards live
  1. User must scroll down or click 'Find my real number' / 'Pricing' to reach the AuditTrigger cards
- _Ends:_ On landing hero, one extra scroll/click from actually starting an audit
- _Gap:_ Inconsistent CTA target: /detectors 'Start your audit' points to /#pricing, but /privacy and /terms 'Start your audit' point to bare / — same label, different destination, lands short of the pricing cards

**S214 · Theme toggle cannot be reached on /privacy or /terms** — ⚠️ confusing

- _Preconditions:_ On landing in dark mode (localStorage driftcheck-theme=dark set via ThemeToggle)
- _Steps:_
  1. User toggles dark on landing -> data-theme=dark persisted to localStorage (theme-toggle.tsx:13-16)
  1. Navigate to /privacy -> pre-paint script in layout.tsx:57-62 reads localStorage and applies data-theme=dark, so page is dark
  1. User wants to switch back to light while on /privacy -> there is NO ThemeToggle in the privacy/terms header (only wordmark + 'Start your audit')
- _Ends:_ Page honors the persisted dark theme but offers no control to change it
- _Gap:_ Surface inventory claims theme toggle is 'inferred via shared layout chrome' on /privacy and /terms — it is not present; those pages render a bespoke Tailwind header with no toggle, so theme can only be changed on landing/detectors/audit pages

**S215 · Theme persists across chrome pages via pre-paint script** — ✅ clear

- _Preconditions:_ Fresh visitor, default light theme (html data-theme=light in layout.tsx:49)
- _Steps:_
  1. On landing click ThemeToggle (☾ glyph) -> data-theme flips to dark, localStorage driftcheck-theme=dark
  1. Navigate to /detectors -> layout pre-paint script applies dark before paint (no flash); /detectors header DOES include ThemeToggle so user can flip again here
  1. Toggle ☀ on /detectors -> back to light, persisted; navigate to / -> landing renders light
- _Ends:_ Theme choice is consistent and flash-free across landing and detectors

**S216 · Detectors page table-of-contents anchor jumps and bottom CTA** — ✅ clear

- _Preconditions:_ On /detectors (reached via landing proof-bar 'See how each one works' or detector cards)
- _Steps:_
  1. Click a TOC item e.g. 'D10 Uncollected subscription' (dc-toc anchor href=#d10) -> page scrolls to the #d10 section
  1. Read detector reference -> scroll to bottom CTA 'Run my audit' (href=/#pricing, detectors/page.tsx:312)
  1. Click 'Run my audit' -> lands on /#pricing with the three AuditTrigger cards in view
- _Ends:_ On landing pricing section, ready to open the audit modal

**S217 · Wordmark 'home' link from chrome pages returns to landing** — ✅ clear

- _Preconditions:_ On /detectors (or /privacy, /terms)
- _Steps:_
  1. Click the wordmark logo (dc-wordmark, href=/) in the header -> navigates to landing /
  1. Landing renders with full nav + hero + pricing
- _Ends:_ On landing /

**S218 · Expired audit link page sends user to PRODUCTION host via absolute BRAND_URL** — ⚠️ confusing

- _Preconditions:_ User clicked a stale PDF email link (>7d); served /audits/expired. Running on a non-prod host (preview/staging/localhost)
- _Steps:_
  1. /audits/expired renders 'This download link expired.' (force-static)
  1. User clicks wordmark, 'Run another audit', or 'Run a new audit' — ALL three use href={BRAND_URL} = https://driftcheck.io (expired/page.tsx:23,28,49)
  1. Browser leaves the current deployment and loads production driftcheck.io
- _Ends:_ On production landing https://driftcheck.io regardless of which host served the expired page
- _Gap:_ Expired page hardcodes absolute BRAND_URL for every link instead of root-relative '/'; on any preview/staging/local host this silently bounces the user to prod, breaking host continuity (the rest of the app uses relative '/')

**S219 · Unknown route → bare Next.js default 404, no brand chrome** — 🛑 dead end

- _Preconditions:_ Any auth state. User mistypes a URL or follows a dead link (e.g. /pricing, /docs, /detectors/d1 as a route, /account/foo)
- _Steps:_
  1. Navigate to a non-existent path -> no not-found.tsx exists anywhere in src/app (confirmed: none)
  1. Next.js serves its built-in default 404 page -> plain 'This page could not be found', no dc-nav, no wordmark, no theme, no footer, no link back to /
- _Ends:_ Stranded on an unstyled default 404 with no in-app navigation
- _Gap:_ No custom not-found.tsx — unknown routes get the framework default with zero brand chrome and no 'back home' affordance; user must edit the URL or hit browser back to recover

**S220 · Back button after navigating chrome pages (landing → detectors → back)** — ✅ clear

- _Preconditions:_ On landing /
- _Steps:_
  1. Click proof-bar 'See how each one works' or 'across all 10 detectors' -> /detectors
  1. Read, then press browser Back -> returns to landing / at prior scroll position (standard history pop, no client state to lose since landing chrome is server-rendered)
  1. Landing renders fully; any open AuditModal was not involved
- _Ends:_ Back on landing /

**S221 · Back button after opening the audit modal from a pricing card** — ⚠️ confusing

- _Preconditions:_ On /#pricing (e.g. arrived from /detectors 'Run my audit')
- _Steps:_
  1. Click an AuditTrigger card (e.g. 'Audit' tier) -> AuditModal opens as an in-page dialog (no URL/route change)
  1. Press browser Back -> because the modal did not push a history entry, Back navigates to the PREVIOUS page (e.g. /detectors), NOT just closing the modal
  1. User unexpectedly leaves the landing while the modal was the thing they wanted to dismiss
- _Ends:_ On the prior page (e.g. /detectors); modal gone but via full navigation, not a close
- _Gap:_ Modal open/close is not reflected in history; Back acts as page-nav instead of modal-dismiss, violating the common expectation that Back closes an open dialog (Escape/overlay/X are the only real close paths)

**S222 · Support/contact mailto from /privacy** — ✅ clear

- _Preconditions:_ On /privacy, user wants to revoke access or ask a data question
- _Steps:_
  1. Scroll to 'Revoking access' or 'Contact' section -> click privacy@driftcheck.io mailto link (privacy/page.tsx:108-114, 122-128)
  1. OS mail client opens a draft to privacy@driftcheck.io
- _Ends:_ Mail draft to privacy@driftcheck.io open
- _Gap:_ Contact is a raw mailto only (no form/confirmation); if the user has no configured mail client the link does nothing visible — but this is standard mailto behavior

**S223 · Support/contact mailto from /terms goes to a DIFFERENT address than privacy** — ✅ clear

- _Preconditions:_ On /terms
- _Steps:_
  1. Scroll to 'Contact' -> click hello@driftcheck.io mailto (terms/page.tsx:112-118)
  1. OS mail client opens draft to hello@driftcheck.io (note: privacy page uses privacy@…, account/stub notices use support@… — three distinct contact addresses across chrome)
- _Ends:_ Mail draft to hello@driftcheck.io open
- _Gap:_ Three different contact addresses surface across chrome (hello@ on terms, privacy@ on privacy, support@ in /account stub/error notices) with no single 'contact us' route — discoverability of the right address depends on which page you happen to be on

**S224 · Logged-in user uses chrome nav, finds no path to /account anywhere in chrome** — 🛑 dead end

- _Preconditions:_ Authenticated user (valid dc_session), returning to the site (B1 in effect)
- _Steps:_
  1. Land on / -> nav shows 'Pricing · Sign In · ThemeToggle' (page.tsx:212-214, hardcoded, no getCurrentUser check)
  1. Hoping for an account entry, user visits /detectors and /privacy and /terms -> none of these headers contain an 'Account' or 'Sign In' link either (detectors: 'Start your audit'; privacy/terms: 'Start your audit')
  1. Footer (landing) offers only Privacy/Terms; legal-page footers offer only Back + the opposite legal page -> no account link in any chrome surface
- _Ends:_ Logged-in user cannot reach /account through any chrome navigation; must type the URL or click 'Sign In' (which, since already authed, /signin redirects them onward)
- _Gap:_ B1 plus: NO chrome surface (landing nav, detectors nav, privacy/terms headers, any footer) exposes an authenticated 'Account' link; the only recovery is the hardcoded 'Sign In' which is mislabeled for a logged-in user, or manually entering /account

**S225 · Anonymous user clicks hardcoded 'Sign In' from landing nav (the one correct B1 case)** — ✅ clear

- _Preconditions:_ Logged-out visitor on /
- _Steps:_
  1. Click 'Sign In' (page.tsx:213, href=/signin) -> /signin renders email step + (if configured) 'Continue with Google'
  1. User can request OTP or use Google -> on success redirected to next (default /account)
- _Ends:_ On /signin, able to authenticate
- _Gap:_ Correct only because the user is actually logged out; the same hardcoded link is wrong for every authenticated state (see B1 dead-end scenario)

**S226 · Landing upgrade-bounce banner shows only for invalid_audit; no-audit bounce is silent** — ⚠️ confusing

- _Preconditions:_ User redirected to landing from the /upgrade page-gate
- _Steps:_
  1. /upgrade gate rejects and redirects to /?from=upgrade&reason=<code>
  1. If reason=invalid_audit -> landing renders the dc-notice banner above pricing (page.tsx:188-191, 347-351) explaining the miss
  1. If reason=no_audit (the actual gate bounce code) -> BANNER_COPY has no entry -> bannerCopy undefined -> NO banner renders; user lands on plain pricing with zero explanation
- _Ends:_ On landing /#pricing; explanatory banner present only for invalid_audit, absent for every other reason
- _Gap:_ BANNER_COPY maps only 'invalid_audit'; the upgrade gate's own no_audit redirect produces from=upgrade with no matching copy, so the user is bounced back silently with no reason shown

**S227 · Detectors footer Back link vs landing footer (different footer chrome per page)** — ✅ clear

- _Preconditions:_ On /detectors
- _Steps:_
  1. Scroll to /detectors footer -> it is the dc-foot variant with a SINGLE '← Back to driftcheck.io' link (detectors/page.tsx:327-337), no Privacy/Terms
  1. User wanting legal pages from here -> must go back to landing first; detectors footer exposes no Privacy/Terms
- _Ends:_ Returns to / via the Back link; no direct legal access from detectors
- _Gap:_ Footer composition is inconsistent across pages: landing footer = Privacy+Terms; detectors footer = Back only; legal footers = Back + one opposite legal link — no uniform global footer, so reachability of Privacy/Terms depends on the current page

**S228 · Audit-results error boundary is the only custom error chrome; recover via header link** — ⚠️ confusing

- _Preconditions:_ On /audits/[runId] when the page component throws (error.tsx boundary catches)
- _Steps:_
  1. A render error on /audits/[runId] -> src/app/audits/[runId]/error.tsx renders (the only error boundary in the app)
  1. User follows its recovery affordance back toward / -> no equivalent boundary exists on any chrome route, so an error on /detectors, /privacy, /terms, or landing would bubble to the framework default error page with no brand chrome
- _Ends:_ Recovered from the audit-results error; but no other route has a styled error fallback
- _Gap:_ Error boundary coverage is limited to /audits/[runId]; chrome/static routes have no error.tsx, so an unexpected error there yields the bare Next.js error screen with no navigation home

**S229 · Back button after Stripe Checkout redirect lands on landing with stale query params** — ⚠️ confusing

- _Preconditions:_ User completed/abandoned a billing redirect that lands on / (e.g. /?from=paid_audit&reason=… or /?rerun_pending=1 from api/billing handlers)
- _Steps:_
  1. Billing route redirects to / with query params -> landing renders (rerun_pending has no BANNER_COPY entry, so no banner; from=paid_audit reason also unmapped -> no banner)
  1. User presses Back -> returns into the billing redirect/Checkout flow URL, which may re-trigger or 404 depending on Stripe session state
  1. Forward/refresh keeps the stale params in the URL with no visible effect
- _Ends:_ On landing with stale, non-rendering query params; Back re-enters the billing redirect chain
- _Gap:_ Landing only renders banners for from=upgrade&reason=invalid_audit; billing-success/pending/paid_audit redirects to / carry params that map to no copy, so the user gets no acknowledgement of the payment outcome on the page they land on

## 7. Gap register (severity-sorted)

### G01 · [CRITICAL] No-workspace authed user is stranded on a permanent "Your trial is starting…" screen with only a support mailto

- **Surfaces:** /account when loadAccountSnapshot throws NoWorkspaceError (authed via OTP/Google, never audited/checked out)
- **Root cause:** src/app/account/page.tsx:100-125 — the noWorkspace branch renders a "Your trial is starting… / Stripe is propagating your checkout… Refresh in a moment" block whose only forward action is a mailto:SUPPORT_EMAIL link; no audit CTA, no link to /, no wordmark
- **Current:** A signed-in user who has no workspace row (e.g. signed in via OTP/Google but never ran an audit or checked out) hits NoWorkspaceError and is shown "Your trial is starting… Stripe is propagating your checkout. Refresh in a moment." This misdiagnoses the state as an in-flight checkout that doesn't exist. Refreshing never resolves (there is no async webhook to land), and the only escape is emailing support or hand-editing the URL — a permanent dead-end / futile refresh loop.
- **Expected:** A no-workspace authed user should be told plainly that they have no audit yet and given a real CTA to start one (run an audit / go to pricing), plus a link back to /. The "propagating your checkout / refresh" copy should only appear when a checkout is genuinely in flight.
- **Fix:** In the noWorkspace block, distinguish a genuine post-checkout race (only when ?welcome=1 or a recent checkout marker is present) from a plain no-audit user. For the no-audit case, render a "Run your first audit" headline with a primary CTA to the intake/checkout entry (/upgrade or the audit modal) and a secondary link back to / (and the wordmark/header chrome). Reserve the refresh/propagating copy for the verified pending-checkout case.

### G02 · [CRITICAL] No subscription guard — an existing subscriber can mint a SECOND subscription and get double-billed

- **Surfaces:** /upgrade?audit_run=<uuid>&email=owner, createCheckoutAction, Stripe Checkout, /account
- **Root cause:** src/app/upgrade/actions.ts:58-138 (createCheckoutAction has no check for an existing active/trialing subscription on the audit owner / workspace); src/app/upgrade/page.tsx:55-112 (page also never checks)
- **Current:** Neither the /upgrade page nor createCheckoutAction checks whether the audit owner's workspace already has an active or trialing subscription. A user who keeps their old audit-completion link can re-open /upgrade?audit_run=<uuid>&email=owner, click 'Start the 14-day trial', and createCheckoutSession mints a brand-new Stripe subscription session → a duplicate subscription / orphan Stripe customer for the same workspace, risking double-billing.
- **Expected:** Before creating a Checkout session, the action should look up the audit owner's workspace subscription; if one is already active or trialing, skip checkout and redirect to /account (optionally with an 'already_subscribed' notice) so the user manages the existing subscription instead of creating a second one.
- **Fix:** In createCheckoutAction (after resolving ownerEmail) resolve the owner's userId → workspace → subscription (reuse getWorkspaceForUser + the subscriptions query from loadAccountSnapshot). If status is 'active' or 'trialing' (and not cancelAtPeriodEnd), redirect('/account?notice=already_subscribed') instead of calling createCheckoutSession.

### G03 · [CRITICAL] Every post-checkout redeem failure drops a paid user on a blank /signin with the error message lost

- **Surfaces:** /api/billing/redeem-success, /account?error=session_redeem_failed|webhook_pending, /signin?next=/account
- **Root cause:** src/app/api/billing/redeem-success/route.ts:42-65 (all non-'ok' branches redirect to /account?error=... WITHOUT calling setSessionCookie); src/app/account/page.tsx:72-80 (getCurrentUser() null → redirect('/signin?...') dropping the ?error param)
- **Current:** redeemCheckoutSession throwing, result.kind==='user_not_found', and the unknown-kind fallthrough all redirect to /account?error=session_redeem_failed (or webhook_pending) WITHOUT setting the session cookie. /account's auth gate then sees no user and redirects to /signin?next=/account, discarding the ?error param. The post-checkout error copy in ERROR_COPY (account/page.tsx:53-56) is NEVER shown. A user who already paid Stripe silently lands on an unexplained sign-in screen. Collapses 3 scenarios (redeem throw, user_not_found, unknown-kind fallthrough).
- **Expected:** A paying user whose redemption failed should see the post-checkout error copy ('we couldn't confirm your checkout, email support' / 'still propagating, refresh') on a page that doesn't immediately bounce them to sign-in — they should never end on a bare /signin with no context.
- **Fix:** On the redeem failure branches in redeem-success/route.ts, redirect to a destination that survives the auth gate — e.g. /upgrade?error=session_redeem_failed (add those keys to its ERROR_COPY) or a dedicated public /checkout-failed page — instead of /account?error=. Alternatively, in account/page.tsx, when getCurrentUser() is null but a recognized ?error is present, render the error copy instead of redirecting to /signin.

### G04 · [CRITICAL] Audit-ready email links the raw Supabase signed URL, so an expired click dead-ends on a Supabase error page (never reaches /audits/expired)

- **Surfaces:** Audit-ready email (src/lib/email/audit-ready.tsx CTA button), Supabase storage host (off-origin error), /audits/expired (orphaned, never reached)
- **Root cause:** src/lib/email/send.ts:108-123 mints a 7-day raw Supabase signed URL (EMAIL_PDF_URL_TTL_SECONDS) and passes it as pdfDownloadUrl; src/lib/email/audit-ready.tsx:106 renders <Button href={props.pdfDownloadUrl}> pointing straight at Supabase — no Driftcheck route in between. The purpose-built src/app/audits/expired/page.tsx has nothing redirecting to it.
- **Current:** The 'Download your audit (PDF)' button navigates directly to the Supabase storage host. After 7 days Supabase validates the JWT exp claim and returns its own XML/JSON 'token has expired'/InvalidJWT error — no Driftcheck branding, no CTA, no link home. Re-clicking the only CTA in the email deterministically reproduces the same dead end (loop). The well-written /audits/expired page exists but is unreachable from this flow.
- **Expected:** An expired PDF click should land on a Driftcheck-branded page that explains the 7-day window (the existing /audits/expired copy) AND offers a one-click way to re-mint a working link for the already-stored PDF (it lives 90 days), not a bare off-origin error with no path back.
- **Fix:** Point the email CTA at a stable Driftcheck route carrying the run id — i.e. /api/audit-runs/[id]/pdf, which already re-mints a fresh 2-min signed URL on every click and 302s to it (src/app/api/audit-runs/[id]/pdf/route.ts). This makes the email link effectively never expire. As a backstop, when that route's mint fails or the row is gone, redirect to /audits/expired?run=[id] instead of returning bare JSON, and have /audits/expired link to /api/audit-runs/[id]/pdf and /audits/[id] when a run id is present.

### G05 · [CRITICAL] Wrong/alternate-email sign-in mints a workspace-less user and traps them on a permanent 'trial is starting…' screen with no escape

- **Surfaces:** /signin (OTP + Google), /account no-workspace branch (src/app/account/page.tsx:100-125), Digest 'Open dashboard' deep-link, src/app/api/auth/google/callback
- **Root cause:** src/app/account/page.tsx:88-125 — loadAccountSnapshot throws NoWorkspaceError (src/app/account/account-data.ts:113) for any signed-in user with no workspace; the only no-workspace state is the 'Stripe is propagating your checkout… refresh in a moment' block, which assumes a checkout is mid-flight. OTP/Google sign-in upserts a fresh users row for any email (resolveUserIdByEmail), so a typo/alternate email yields a valid session but no workspace.
- **Current:** A user who signs in with email B (typo or second address) after the digest bounce gets a valid cookie, lands on /account, and sees 'Your trial is starting… refresh in a moment' forever. Refreshing re-throws NoWorkspaceError every time (loop) — no webhook will ever populate a workspace under B. There is no 'wrong account? sign out / try another email' affordance, and their real account under A is invisible. Note this no-workspace screen is distinct from B3: B3 is about the monitor UI showing when sub==null for a legitimately-bound workspace; this is the page.tsx-level no-workspace short-circuit that has no sub at all.
- **Expected:** The no-workspace screen must distinguish 'checkout genuinely propagating' from 'this email owns nothing' and always provide an exit: sign out / switch email, plus a 'start an audit' CTA. A user should never be able to get stuck on a screen that can't resolve.
- **Fix:** In the noWorkspace branch of src/app/account/page.tsx, always render a Sign Out form (reuse signOutAction from account/actions.ts), a 'Sign in with a different email' link to /signin, and a 'Start an audit' button (see B2 fix). Optionally only show the 'propagating, refresh' copy when a recent checkout for this user/email is detectable; otherwise show 'We don't see an account for <email> yet — start an audit or switch email.'

### G06 · [HIGH] step=code is URL-reachable with no live code, and always claims a code was sent

- **Surfaces:** /signin?step=code (deep-link / stale bookmark), /signin?step=code&email=&next=… (empty/malformed email no-op), /signin?step=code after rate-limited request (3 codes/hr/email or 50/hr/IP)
- **Root cause:** src/app/signin/page.tsx:56 (step derived purely from URL: sp.step==="code") + src/app/signin/signin-form.tsx:71-75 (unconditional "We emailed a 6-digit code to <email>") + src/app/signin/actions.ts:44-45 (requestOtpAction always redirect()s to step=code regardless of requestOtp result)
- **Current:** The code form renders whenever ?step=code is present, with no server check that a live, unconsumed authOtp row exists. The help text always reads "We emailed a 6-digit code to <email>. It expires in 10 minutes." Three distinct precursors land here with no real code: (a) a deep-link/bookmark to ?step=code, (b) an empty/garbage email that normalizeEmail() collapsed to "" (no row, no email sent, help text falls back to "your inbox"), and (c) a throttled request where requestOtp returned rate_limited but the action still advanced. Every code the user types returns kind='invalid' (or 'expired'), so they see a generic "That code didn’t match" forever with no hint that no code was ever sent.
- **Expected:** The code step should only present as 'we sent you a code' when a code was actually issued. When step=code is reached without a confirmed send (no email param, or no live OTP row, or a throttled request), the UI should either redirect back to step=email or show neutral copy plus an explicit way to (re)send — never assert a code is in the inbox when none is.
- **Fix:** In page.tsx, when step==='code' require a non-empty validated emailPrefill; if it's empty, redirect to /signin?step=email&next=… instead of rendering the code form. Add a 'Resend code' affordance on step=code (a second form posting to requestOtpAction with the prefilled email + next) so the unconditional 'We emailed you a code' claim always has a recovery action behind it. Optionally soften the help copy to 'If we have your email on file, a 6-digit code is on its way' to avoid asserting a send that may have been a no-op.

### G07 · [HIGH] No 'resend code' affordance on step=code despite error copy telling users to request one

- **Surfaces:** /signin?step=code&error=otp_expired, /signin?step=code&error=otp_locked, /signin?step=code (correct code superseded after Back + re-request)
- **Root cause:** src/app/signin/signin-form.tsx:80-87 (only recovery control on step=code is the '← Use a different email' link to /signin?email=…) + src/app/signin/page.tsx:35-36 (ERROR_COPY otp_expired='request a new one', otp_locked='request a fresh code')
- **Current:** On step=code the only navigation control is the link '← Use a different email' (href /signin?email=<current>&next=<next>), which returns to step=email with the SAME email prefilled. But the error banners explicitly instruct 'request a new one' (otp_expired) and 'request a fresh code' (otp_locked). There is no button that resends a code for the same email. A user whose code expired or who got locked must guess that the mislabeled 'Use a different email' link — whose label implies changing the address — is the way to re-request for the same address. The copy and the available controls contradict each other.
- **Expected:** When the error copy says to request a fresh/new code, a clearly-labeled 'Resend code' (or 'Send a new code') control should be present on step=code that re-issues a code to the same email and returns to step=code.
- **Fix:** Add a 'Send a new code' submit on step=code that posts a form to requestOtpAction with hidden email=emailPrefill and next=next (reuses the existing action; requestOtp already invalidates the prior row and issues a new code). Keep '← Use a different email' for the change-address case. This directly satisfies the otp_expired/otp_locked banners with a matching action and removes the reliance on the mislabeled link.

### G08 · [HIGH] B3: /account shows full monitor chrome ("Setting up your subscription…", armed scan, CSV form) when no subscription exists or ever will

- **Surfaces:** /account (real ws, sub=null, never subscribed), /account (stub ws, sub=null), /account/sandbox?state=clean, /account?welcome=1 legit webhook race
- **Root cause:** src/app/account/account-view.tsx:33 (subStatusMeta returns headline "Setting up your subscription…" for sub===null) + lines 198-261 (statement + armed "Next scan" + CSV form render are gated on hasAudit/isStub, never on subscription state)
- **Current:** For any user with sub=null — including someone who never started a checkout — the "Continuous monitor" statement renders headline "Setting up your subscription…" with detail "Stripe hasn't finished propagating your checkout. Refresh in a few seconds.", an "armed" Next-scan dot with nextScanAt, and (if hasAudit && !isStub) the "Re-upload your CSV / Stage for next scan" form. This implies a subscription is mid-provisioning and a nightly monitor is armed when none exists. The legit post-checkout webhook-race state is visually identical to the never-subscribed state.
- **Expected:** When sub=null AND the user did not just check out (no genuine pending), /account should NOT claim a subscription is "setting up" and should NOT present an "armed" continuous monitor. It should show a clear "You're not subscribed to the monitor" state with a real CTA to start the monitor ($29/mo via /upgrade), and reserve the "Stripe hasn't finished propagating" copy for the actual post-checkout window (e.g. only when ?welcome=1 or a recent checkout marker is present).
- **Fix:** Branch the statement header on a real signal of intent to subscribe. Pass a `pendingCheckout` boolean (true only when sp.welcome==="1" or a recent stripe_billing_events / checkout marker exists) into AccountView. When sub=null && !pendingCheckout, render a distinct "No monitor yet" statement with a primary "Start the monitor — $29/mo" button linking to /upgrade (prefilled email), suppress the armed Next-scan dot (show "Monitor inactive"), and either hide the CSV re-upload form or relabel it as audit-only re-scan. Keep the current "Setting up your subscription…" + refresh copy only for sub=null && pendingCheckout.

### G09 · [HIGH] B2: No "run a new audit" action anywhere on /account — users with an audit on file are dead-ended to the landing page

- **Surfaces:** /account (real ws, hasAudit=true), /account (stub ws, hasAudit=false → only a text 'homepage' link)
- **Root cause:** src/app/account/account-view.tsx — no audit CTA in the JSX; the only forward affordances are the §01 CSV re-upload form (re-scans the EXISTING CSV, lines 288-370), the "Start one on the homepage" text Link rendered ONLY when hasAudit=false (lines 280-283), and the wordmark to / (line 103)
- **Current:** A signed-in user on /account cannot start a fresh audit from their account. When hasAudit=true the only controls are CSV re-upload (which re-scans the existing audit's CSV/key, not a new audit) and the Driftcheck wordmark linking to /. When hasAudit=false the only recovery is a text "homepage" link inside §01 body copy. Either way the user must leave to the landing page — where B1 then hides any account-aware nav.
- **Expected:** /account should offer an explicit, primary "Run a new audit" CTA that lands the user in the real intake/checkout flow (the paid audit modal or /upgrade) without bouncing through the landing page. The CTA should be present whether or not an audit already exists.
- **Fix:** Add a primary "Run a new audit →" button in the §01 head (and in the no-audit empty state) that links to the intake/checkout entry point — e.g. /upgrade?email=<user> or a dedicated /audit/new route that opens the paid audit modal with the user's email prefilled and key/CSV reuse where possible. Keep CSV re-upload as the secondary "re-scan existing" action, clearly distinguished from starting a fresh audit.

### G10 · [HIGH] B1: Landing nav always shows "Sign In" — a logged-in user returning to / cannot reach their account

- **Surfaces:** / (landing) for an authenticated user, every flow that bounces the user back to / (wordmark from /account, signOut redirect, audit-results 'Run another audit')
- **Root cause:** src/app/page.tsx:213 hardcodes <Link className="dc-nav__signin" href="/signin">Sign In</Link>; the landing is a server component (default export `async function Home`) but never calls getCurrentUser() (not imported, see lines 11-17)
- **Current:** The landing page is a server component but never reads the session, so it always renders a "Sign In" link pointing at /signin. A logged-in user who returns to / (or is redirected there by the wordmark, by signOut, or by an audit-results CTA) still sees "Sign In" and has no nav path to /account. Combined with B2 (no /account audit CTA) and the /signin auto-redirect, the user ping-pongs with no clean account entry from the marketing page.
- **Expected:** When a valid session exists, the landing nav should show an "Account" link to /account (and ideally hide "Sign In"); only logged-out visitors should see "Sign In".
- **Fix:** In src/app/page.tsx, import getCurrentUser from @/lib/auth/identity, call it in the async Home component, and conditionally render the nav: `{user ? <Link className="dc-nav__signin" href="/account">Account</Link> : <Link className="dc-nav__signin" href="/signin">Sign In</Link>}`. The page is already force-dynamic, so reading cookies is safe.

### G11 · [HIGH] B1 — Logged-in active subscriber sees 'Sign In' on the landing nav, no path back to /account

- **Surfaces:** / (landing nav), /account (sign-out destination), /signin (only path back)
- **Root cause:** src/app/page.tsx:211-216 (nav) — Home is an async server component but never calls getCurrentUser(); link hardcoded at src/app/page.tsx:213
- **Current:** The landing nav always renders 'Pricing · Sign In · ThemeToggle'. A logged-in active subscriber who clicks the wordmark to reach '/' sees 'Sign In' (identical to a logged-out visitor) and no 'Account' entry. The only way back to /account is to click 'Sign In' (a paying customer clicking a logged-out-looking button) and rely on /signin's already-authenticated redirect — a confusing detour/loop. After a correct sign-out the nav is also unchanged, so there is no positive confirmation sign-out worked.
- **Expected:** On '/', a logged-in user sees an 'Account' link (and ideally a 'Sign Out' affordance) instead of / in addition to 'Sign In'; a logged-out user sees 'Sign In'. The nav reflects session state so the page is a reliable signal of auth status.
- **Fix:** Make the landing nav auth-aware: in src/app/page.tsx call `const user = await getCurrentUser()` (from @/lib/auth/identity) and conditionally render — when user, show `<Link href="/account">Account</Link>` (replacing or alongside 'Sign In'); when no user, keep 'Sign In'. Page already has `export const dynamic = 'force-dynamic'`, so reading cookies is safe. This gives an authenticated user a direct route back to /account and gives a freshly-signed-out user a visible nav change confirming logout.

### G12 · [HIGH] B2 — /account has no real 'run an audit' action; only a plain text link to the homepage

- **Surfaces:** /account (§ Continuous monitor statement, §01 Update the monitor)
- **Root cause:** src/app/account/account-view.tsx:192 and :282 — the only 'start an audit' affordances are inline `<Link href="/">homepage</Link>` text links; no button/form to launch an audit
- **Current:** A signed-in user (stub workspace, or an active subscriber who wants a fresh baseline) cannot start an audit from /account. The CSV re-upload form (account-view.tsx:325) only STAGES a CSV for the nightly tick — it does not run an audit now. The only routes to a real audit are prose links pointing at '/', where the user must re-open the audit modal and re-enter their Stripe key.
- **Expected:** /account exposes a primary, button-styled 'Run an audit' action that takes the user straight into the intake flow (audit modal / a dedicated /account audit start), ideally reusing the workspace's stored Stripe key so an existing subscriber doesn't re-paste it.
- **Fix:** Add a prominent 'Run an audit →' button (dc-btn) on /account that links to the homepage audit modal (e.g. `<Link href="/?audit=open">` wired to AuditTrigger) or, better, a server action that re-runs against the workspace's already-stored encrypted Stripe key (the reuploadCsvAction path already proves the key + CSV are on file). Make it the headline CTA in the stub-workspace banner (replacing the bare 'the homepage' text link at line 192) and surface it for active subscribers who want an on-demand fresh report rather than waiting for the nightly tick.

### G13 · [HIGH] B3 — /account always shows the 'Continuous monitor' + CSV-update UI even with no real subscription

- **Surfaces:** /account (§ Continuous monitor statement header, §01 Update the monitor)
- **Root cause:** src/app/account/account-view.tsx:198-371 — the statement section and §01 render unconditionally; subStatusMeta(null) returns headline 'Setting up your subscription…' (account-view.tsx:33) while the monitor framing still renders
- **Current:** When `sub == null` (webhook hasn't landed, or the user never subscribed), /account still renders the 'Continuous monitor' eyebrow, a 'Setting up your subscription…' headline with a muted dot, and the '§01 · Update the monitor' section. A user with no active monitor is shown monitor management UI and an implied active product. (Manage billing is correctly hidden when sub is null, but the monitor framing is not.)
- **Expected:** When there is no active/trialing subscription, /account should NOT present the continuous-monitor statement or the 'Update the monitor' CSV section as if monitoring is live. It should instead show a clear 'You're not subscribed to the monitor — start it' state with an upgrade CTA, and reserve the monitor UI for users whose sub is active/trialing/past_due.
- **Fix:** Gate the statement header + §01 section on subscription presence/status. When `sub` is null or terminal (canceled/incomplete), replace the monitor block with a 'Start continuous monitoring — $29/mo' card linking to /upgrade?audit_run=<latestAuditRunId>. Keep the webhook-race 'Setting up…' copy only for the brief post-checkout window (e.g. when arriving with ?welcome=1) rather than as the default null-sub headline, so a never-subscribed user isn't told their subscription is 'setting up'.

### G14 · [HIGH] Phantom ack/dismiss — '/account §02 N unacknowledged' promises an interaction that exists nowhere

- **Surfaces:** /account (§02 Top findings), /audits/{runId} (top-findings cards)
- **Root cause:** src/app/account/account-data.ts:210-213 (getTopFindings filters isNull(acknowledgedAt)/isNull(dismissedAt)) + src/app/account/account-view.tsx:383 ('N unacknowledged') + FindingRow at account-view.tsx:489-519 renders no control; no server action writes acknowledgedAt/dismissedAt
- **Current:** §02 is headed 'N unacknowledged' implying findings can be acknowledged, but FindingRow renders only a label, masked id, $ amount, and severity badge — no button, link, checkbox, or menu. The report cards at /audits/{id} are equally static. The acknowledgedAt/dismissedAt columns are only ever read (to filter the query) and written null in mocks. The count can only decrease if a future re-scan drops the finding. This is a dead end and compounds the 'clean last scan yet N findings shown' contradiction (a clean nightly scan still lists old unacknowledged findings because the §02 query is workspace-scoped, not job-scoped).
- **Expected:** Either (a) findings are acknowledgeable/dismissible from /account (and ideally the report), decrementing the count and clearing the 'clean scan but findings shown' contradiction, or (b) the UI stops promising acknowledgement — drop the word 'unacknowledged' and present a neutral 'Top findings' / 'N open findings' label until the feature ships.
- **Fix:** Ship the ack action: add an `acknowledgeFindingAction(findingId)` / `dismissFindingAction(findingId)` server action (auth-gated, workspace-scoped) that writes acknowledgedAt/dismissedAt = now(), and render an 'Acknowledge'/'Dismiss' control on each FindingRow (and report card). As a minimum stopgap before that lands, rename the §02 heading from 'N unacknowledged' to 'N open findings' so the copy doesn't promise a nonexistent interaction.

### G15 · [HIGH] Logged-in user still sees "Sign In" on the landing nav (B1) — no path back to their account

- **Surfaces:** / (landing nav), src/app/page.tsx
- **Root cause:** src/app/page.tsx:211-214 — nav hardcodes <Link href="/signin">Sign In</Link> and <a href="#pricing">Pricing</a>; the async server component never calls getCurrentUser()
- **Current:** The landing page is an async server component but never reads the session. A signed-in user who returns to "/" (e.g. clicks the wordmark from /account, or just navigates home) sees a "Sign In" link and no "Account" link. Clicking "Sign In" sends an already-authenticated user back through the sign-in form instead of to their dashboard. There is no nav affordance to reach /account from the landing at all.
- **Expected:** When getCurrentUser() returns a user, the nav should render an "Account" link (to /account) in place of (or alongside) "Sign In", so a returning logged-in user lands in their dashboard in one click and is never asked to re-authenticate.
- **Fix:** Make Home() await getCurrentUser() (already imported pattern exists in account/page.tsx). Branch the nav: `{user ? <Link className="dc-nav__signin" href="/account">Account</Link> : <Link className="dc-nav__signin" href="/signin">Sign In</Link>}`. Keep force-dynamic (already set) so the auth-dependent nav isn't cached.

### G16 · [HIGH] Signed-in user cannot start an audit from /account (B2) — only a text link to the homepage

- **Surfaces:** /account, src/app/account/account-view.tsx, src/app/account/page.tsx
- **Root cause:** src/app/account/account-view.tsx:279-285 and :441-447 — the "start an audit" affordance is a prose <Link href="/">homepage</Link>, never a button; the real intake modal lives only on the landing (src/app/audit-modal.tsx, opened by AuditTrigger)
- **Current:** On /account, the only way to run a new audit is a sentence-embedded link: "Start one on the homepage" (no-audit state) or "run a fresh audit at the homepage" (stub state). There is no "Run an audit" button. The audit intake (IntakeForm/AuditModal) is mounted exclusively on "/", so a signed-in user must navigate back to the marketing page, find the pricing cards, and re-enter their email even though the account already knows it.
- **Expected:** A signed-in user should be able to launch an audit directly from /account — ideally the same AuditModal, opened from a primary "Run an audit" button, with the email field pre-filled from user.email and locked (it must match the workspace owner for the run to attach).
- **Fix:** Add a primary "Run an audit" CTA to AccountView (in the §01 "Update the monitor" block and the "Not armed" next-scan cell). Mount <AuditModal /> on /account and pass an initialEmail prop down to IntakeForm so the email input defaults to user.email and is readOnly (mirroring /upgrade's readOnly email-lock at upgrade/page.tsx:217). At minimum, make the homepage link deep-link to #pricing.

### G17 · [HIGH] Monitor UI renders on /account when there is no subscription (B3)

- **Surfaces:** /account, src/app/account/account-view.tsx
- **Root cause:** src/app/account/account-view.tsx:198-261 — the "Continuous monitor" statement + §01 "Update the monitor" sections are gated on snapshot.hasAudit, never on `sub`; subStatusMeta(null) returns the headline "Setting up your subscription…" at :33
- **Current:** When the snapshot loads but subscription is null (page.tsx:130-139 renders AccountView whenever a workspace exists, regardless of sub), the "Continuous monitor" header shows a muted dot + "Setting up your subscription…" with detail "Stripe hasn't finished propagating your checkout. Refresh in a few seconds." — even for a user who ran an audit but never subscribed. The §01 monitor / CSV-reupload section also renders (gated only on hasAudit && !isStub). A user with no monitor is told their subscription is "setting up" forever and is shown monitor controls for a monitor they don't have.
- **Expected:** With sub === null, /account should not imply a pending subscription. It should show an explicit "No active monitor" state with a primary CTA to subscribe (/upgrade?audit_run=<latestRunId>&email=<user.email>), and suppress the "Update the monitor" CSV-reupload block (the monitor isn't running, so re-upload is meaningless).
- **Fix:** In subStatusMeta, add a distinct no-subscription branch (e.g. {tone:'muted', headline:'No active monitor.'}) instead of reusing the propagating-checkout copy. Gate the §01 "Update the monitor" section and the "Continuous monitor" propagating detail on `sub` (or a snapshot.justCheckedOut flag) rather than hasAudit alone, and render a "Start the monitor — $29/mo" CTA when sub is null. Reserve "Setting up your subscription…" for the genuine post-checkout webhook-pending window.

### G18 · [HIGH] Canceling Stripe Checkout wipes the just-typed email, key, and CSV — modal reopens empty

- **Surfaces:** / (audit modal), Stripe Checkout cancel_url, src/app/audit-modal.tsx, src/app/intake-form.tsx
- **Root cause:** src/app/audit-modal.tsx:120-137 (cancel effect dispatches dc:audit-open) → :99-109 onOpen bumps openSeq → src/app/page.tsx:285 <IntakeForm key={openSeq}> remounts fresh
- **Current:** After a live audit, the user is on Stripe Checkout. Clicking Back/Cancel bounces to /?audit_canceled=1&tier=…; the cancel effect re-dispatches the open event, which bumps openSeq, which remounts IntakeForm from scratch. The banner says "Payment canceled — nothing was charged… Check your details and submit again," but the email, Stripe key, and (on the data tier) the CSV file + full column mapping are all cleared. The user must re-enter everything — on the $20 tier, re-attach the CSV and redo the AI/manual mapping — to retry a purchase they were one click from completing.
- **Expected:** On a cancel bounce, the modal should reopen with the previously entered email, key, and CSV/mapping intact (or at least email + key), so retrying is one click. The banner copy ("check your details") should be truthful — there should be details to check.
- **Fix:** Persist the intake fields across the Stripe round-trip. Simplest: write {email, tier, csvFileName/mapping summary} to sessionStorage on submit and rehydrate IntakeForm's initial state on a payment_canceled open (CSV file objects can't be persisted, so at minimum restore email+key and keep the mapping; re-prompt only for the file). Alternatively, don't bump openSeq on the cancel reopen so the existing mounted form state survives. Either way, change the banner to reflect what's preserved.

### G19 · [HIGH] Upgrade-gate bounces (no_audit) land on a banner-less homepage — user has no idea why they were redirected

- **Surfaces:** /upgrade (page gate), /?from=upgrade&reason=no_audit, src/app/page.tsx pricing banner, /api/billing/redeem-success (missing session_id)
- **Root cause:** src/app/page.tsx:188-191 (BANNER_COPY only maps 'invalid_audit'); emitters: src/app/upgrade/page.tsx:76-80 and src/app/upgrade/actions.ts:71-73 redirect with reason=no_audit; src/app/api/billing/redeem-success/route.ts:27-29 bounces missing session_id to bare /upgrade which then re-gates to no_audit
- **Current:** Every path that fails the /upgrade audit_run gate (no audit_run, malformed non-UUID audit_run, bare /upgrade?canceled=1, dev-bypass form submit, and redeem-success with a missing session_id) redirects to /?from=upgrade&reason=no_audit. BANNER_COPY has no 'no_audit' key, so bannerCopy is undefined and the landing renders with zero explanation. Cancel-without-audit_run also silently swallows its 'nothing was charged' notice. Collapses 6 scenarios (no audit_run, malformed audit_run, missing-session_id success route, bare-cancel, dev-bypass submit).
- **Expected:** A user who tried to reach /upgrade without a valid audit should land on the homepage with a clear status banner explaining they need to run an audit first (the same affordance invalid_audit already gets), with the pricing/audit CTA in view.
- **Fix:** Add a 'no_audit' entry to BANNER_COPY in src/app/page.tsx (e.g. 'Start with an audit first — run one below and we'll set up the monitor from there.'). Optionally add a distinct reason for the bare-cancel path so the 'nothing was charged' message survives. This single map entry clears 5 of the 6 confusing endings and routes the user to the audit CTA.

### G20 · [HIGH] /upgrade is auth-blind: logged-in subscribers see the anonymous sales pitch with no path to /account (B1-class)

- **Surfaces:** /upgrade?audit_run=<uuid>, src/app/upgrade/page.tsx nav, /account
- **Root cause:** src/app/upgrade/page.tsx:55-112 never calls getCurrentUser(); the nav (lines 96-112) only offers the wordmark and '← Back to the audit', both → /
- **Current:** The /upgrade page never reads the session. An authenticated user — including one who already pays — gets the identical generic $29/mo pitch with no acknowledgment they're signed in, no 'You're already subscribed — manage billing' affordance, and no link to /account. The only navigation off the page is the wordmark/back-link (→ /) or submitting the form (→ a fresh checkout). Same root-cause class as B1 on the landing nav.
- **Expected:** For a signed-in user, /upgrade should detect the session via getCurrentUser() and surface an account-aware shortcut: if they already have an active/trialing subscription, replace the form with a 'You already have the monitor — Manage billing →' panel linking to /account; otherwise at least add an 'Account' nav link.
- **Fix:** In src/app/upgrade/page.tsx call getCurrentUser() (it's a server component, exactly like the B1 landing fix). If a user exists, render an 'Account →' nav link; if that user's workspace has an active/trialing subscription (getWorkspaceForUser + the subscriptions query loadAccountSnapshot uses), short-circuit the pricing form to a 'manage billing' state pointing at /account.

### G21 · [HIGH] invalid_email error is an unbreakable loop — copy says 'try again' but the action always re-reads the bad DB email

- **Surfaces:** /upgrade?audit_run=<uuid>&error=invalid_email, createCheckoutAction, email input
- **Root cause:** src/app/upgrade/actions.ts:103-108 (email = ownerEmail.toLowerCase(); isValidEmail fails → redirect error=invalid_email, while the form-posted email is always ignored at lines 77-103)
- **Current:** When the audit owner's stored email is malformed, isValidEmail(email) fails and the action redirects to error=invalid_email. The page shows 'That email doesn't look right — try again.' and (because no &email= is preserved) the field becomes editable. But the user's typed email is ignored — createCheckoutAction always overrides it with the same bad DB owner email — so every resubmit loops on invalid_email forever. There is no self-serve escape.
- **Expected:** Either the error copy should not invite a fix the form can't honor, or the action should accept a corrected email for this specific bad-stored-email case (then bind/update the owner). At minimum the user should get a non-looping escape (support/CTA path) instead of a button that can never succeed.
- **Fix:** Change the invalid_email handling in src/app/upgrade/page.tsx to non-actionable copy ('The email on this audit is invalid — email support@driftcheck.io to fix it') OR, in actions.ts, when the DB owner email fails validation, fall back to the validated form-posted email and persist it as the owner email before creating checkout. Pick one so the loop is broken.

### G22 · [HIGH] /audits/expired only offers 'run a new audit' — no way to re-fetch the already-stored PDF/report

- **Surfaces:** /audits/expired (src/app/audits/expired/page.tsx)
- **Root cause:** src/app/audits/expired/page.tsx:48-56 — both 'Run another audit' (nav) and 'Run a new audit →' (CTA) hard-link to BRAND_URL (/). The page takes no run id and never references /api/audit-runs/[id]/pdf or /audits/[id].
- **Current:** Even when a user reaches the friendly expiry page, the only exit funnels them to a brand-new PAID audit ($12.99/$20). The PDF is still in storage for 90 days and /api/audit-runs/[id]/pdf could re-mint a link instantly, but the page surfaces no path to it.
- **Expected:** When the expired link carries a run id, the page should offer 'Get a fresh link to your existing report' (→ /api/audit-runs/[id]/pdf) and 'Open your results' (→ /audits/[id]) as the primary actions, with 'run a new audit' as the secondary fallback.
- **Fix:** Make /audits/expired read a ?run=[id] param; when present, render primary CTAs to /api/audit-runs/[id]/pdf (re-mints the PDF) and /audits/[id] (live report). Keep the 'run a new audit' link as secondary. Pair with the email-link fix so the run id actually arrives here.

### G23 · [HIGH] No 'resend my report' / email-recovery on the landing page; logged-out users with a dead email link can't reach their completed audit (ties to B1)

- **Surfaces:** Landing / (src/app/page.tsx), Landing nav (src/app/page.tsx:205-216)
- **Root cause:** src/app/page.tsx offers only pricing cards that open the audit modal (a new paid audit) and a hardcoded <Link href="/signin">Sign In</Link> at lines 205-216 that never reflects auth (B1). There is no 'find my report' / 'resend link' affordance, and a returning logged-in user still sees 'Sign In' instead of 'Account'.
- **Current:** A user who only has the dead email link edits the address bar to driftcheck.io and finds no 'my report' or 'resend' path — only pricing cards that start a brand-new paid audit. A logged-in returning user sees 'Sign In' (B1), so even they aren't routed to /account where their audit history lives.
- **Expected:** The landing should (a) reflect auth — show 'Account' when getCurrentUser() resolves (the page is a server component and CAN call it), routing returning users to /account where audit history and 'open report' links live; and (b) offer a lightweight 'Already ran an audit? Sign in to see your reports' entry so a logged-out user can recover via OTP rather than re-paying.
- **Fix:** Fix B1: in src/app/page.tsx call getCurrentUser() and conditionally render <Link href="/account">Account</Link> vs <Link href="/signin">Sign In</Link> in the nav. Add a secondary 'Already ran an audit? Sign in' link near the pricing cards pointing at /signin (which, after OTP, lands the user on /account with their audit history and per-run 'open report' links). This gives email-only/cross-device users a recovery path without re-paying.

### G24 · [HIGH] Signed-in user cannot start an audit from /account (ties to B2)

- **Surfaces:** /account (src/app/account/account-view.tsx), /account no-workspace branch (src/app/account/page.tsx:100-125)
- **Root cause:** src/app/account/account-view.tsx — the only 'start an audit' affordances are plain text Links to the homepage (e.g. lines 280-284 'Start one on the <Link href="/">homepage</Link>' and the isStub notice at 192-194). There is no real 'Run an audit' button/action; the no-workspace screen in page.tsx (100-125) offers nothing at all.
- **Current:** A signed-in user on /account who needs to run/re-run an audit is told to go to the homepage via inline text, then must re-enter email + Stripe key in the modal as if brand new — and the no-workspace screen offers no action whatsoever. After OTP/Google sign-in lands them on /account (the digest and email-recovery flows funnel here), there is no first-class way to act.
- **Expected:** /account should expose a prominent 'Run an audit' button (and 'Re-run latest' when an audit exists) that starts the intake flow with the signed-in email prefilled, so the cross-device sign-in path ends in clear functionality rather than a text breadcrumb to the homepage.
- **Fix:** Add a primary 'Run an audit →' CTA in AccountView (both the hasAudit and no-audit states) and in the page.tsx no-workspace branch, linking to the intake flow with ?email=<user.email> prefilled. Where an audit already exists, surface the existing $12.99 re-run path (createRerunCheckoutAction) directly from /account instead of only from /audits/[runId].

### G25 · [HIGH] Unauthenticated full data exposure: /audits/[runId], the PDF redirect, and /upgrade gate only on UUID unguessability (forwarded link on an untrusted device exposes the unmasked PDF)

- **Surfaces:** /audits/[runId] (src/app/audits/[runId]/page.tsx), /api/audit-runs/[id] poll route, /api/audit-runs/[id]/pdf redirect (src/app/api/audit-runs/[id]/pdf/route.ts:34), /upgrade
- **Root cause:** src/app/api/audit-runs/[id]/pdf/route.ts:34 comment 'Same authorization model as the poll endpoint: UUIDv4 unguessability' — no session check on any of these routes. /audits/[runId]/page.tsx renders with no auth gate; /upgrade is also un-gated and prefills the audit email.
- **Current:** Anyone with a forwarded /audits/[runId] link — a teammate on a device that never authenticated — sees the masked report AND can click 'Download the full PDF' to get the UNMASKED PDF (raw Stripe IDs, emails) with zero authentication. The in-code comments flag magic-link auth as the intended tightening, still deferred.
- **Expected:** At minimum the full unmasked PDF download should require proof the viewer owns the audit's email (the masked on-page report is the deliberately shareable surface). A forwarded link on an untrusted device should not hand over raw Stripe IDs/emails.
- **Fix:** Gate /api/audit-runs/[id]/pdf behind getCurrentUser() matching the audit's owner email (the magic-link/OTP session already exists via lib/auth). Keep the masked /audits/[runId] view shareable but require sign-in for the unmasked PDF; unauthenticated clicks redirect to /signin?next=/api/audit-runs/[id]/pdf (or /audits/[id]). This closes the unauthenticated data exposure while preserving the cross-device 'kept the results URL' happy path for the real owner.

### G26 · [HIGH] Logged-in user always sees "Sign In" on landing/chrome and has no path to /account (B1)

- **Surfaces:** src/app/page.tsx (landing nav), src/app/detectors/page.tsx (chrome nav), src/app/privacy/page.tsx (chrome nav), src/app/terms/page.tsx (chrome nav), src/app/signin/page.tsx (bounce target)
- **Root cause:** src/app/page.tsx:213 hardcodes <Link href="/signin">Sign In</Link> with no getCurrentUser() call; detectors/privacy/terms nav has no account link at all (detectors:215-218, privacy:25-31, terms:25-31)
- **Current:** Landing is a server component that could call getCurrentUser() (src/lib/auth/identity.ts:29) but never does — it always renders "Sign In". An authenticated user returning to / sees "Sign In", not "Account". Clicking it goes to /signin, which (signin/page.tsx:51-52) detects the session and redirect(next) bounces them right back to / — still showing "Sign In". A loop with no signposted route to /account. Detectors/Privacy/Terms expose no sign-in or account affordance whatsoever.
- **Expected:** When getCurrentUser() returns a user, the nav should render an "Account" link to /account instead of "Sign In". Chrome pages (detectors/privacy/terms) should carry the same auth-aware affordance so a logged-in user always has a one-click route to their account.
- **Fix:** In src/app/page.tsx make the nav auth-aware: await getCurrentUser() (page is already dynamic='force-dynamic') and render <Link href="/account">Account</Link> when a user exists, else the current "Sign In". Extract this into a shared server nav component (or a small AccountNavLink) and drop it into the detectors/privacy/terms headers so all chrome reflects session state and signposts /account.

### G27 · [HIGH] /account has no real "run an audit" action — only a text link home (B2)

- **Surfaces:** src/app/account/account-view.tsx, src/app/account/page.tsx, src/app/page.tsx (#pricing target the link points at)
- **Root cause:** src/app/account/account-view.tsx — the only audit affordance is a text Link to the homepage; no AuditTrigger/intake entry point on the account surface (B2 as reported)
- **Current:** A signed-in user on /account cannot start an audit from their account. The only path offered is a text Link back to the landing, where they must re-open the pricing modal and re-enter their email — even though the account already knows who they are.
- **Expected:** /account should expose a primary, obvious "Run an audit" action (button/card) that opens the intake flow directly — pre-filled with the account email and, ideally, the stored workspace key — so a returning user can re-run without bouncing to the marketing page.
- **Fix:** Add a primary "Run an audit" CTA on account-view.tsx that opens the AuditModal/IntakeForm in-context (the same component used by AuditTrigger on the landing), pre-seeding the known email. If a stored key/CSV exists for the workspace, offer a one-click "Re-run last audit" alongside it (the rerun pipeline already exists per V1.7). At minimum, link to /#pricing with the email prefilled rather than a bare homepage link.

### G28 · [HIGH] /account shows continuous-monitor UI even when no subscription exists (B3)

- **Surfaces:** src/app/account/account-view.tsx, src/app/account/account-data.ts, src/app/account/actions.ts
- **Root cause:** src/app/account/account-view.tsx — the "Continuous monitor" statement + "Update the monitor / Re-upload your CSV" section render unconditionally; when sub == null the headline degrades to "Setting up your subscription…" instead of being hidden (B3 as reported)
- **Current:** When the user has no active monitor subscription (sub == null), /account still renders the "Continuous monitor" block and the monitor-management controls, with a misleading "Setting up your subscription…" headline — implying a subscription is provisioning when none was ever purchased.
- **Expected:** Monitor UI (the statement, "Update the monitor", "Re-upload your CSV") should only render when there is an active/trialing subscription. With no monitor, the surface should instead show an upsell to start the monitor, not management controls for a thing that doesn't exist.
- **Fix:** In account-view.tsx, gate the monitor section on a truthy subscription with an active/trialing status. When sub == null, replace it with a "Start the monitor" CTA (link to /upgrade or the Monitor pricing tier) rather than the "Setting up your subscription…" placeholder and management controls.

### G29 · [HIGH] No custom 404 page — unknown routes dead-end on bare Next.js framework 404

- **Surfaces:** (missing) src/app/not-found.tsx, entire app — any unmapped path e.g. /pricing, /dashboard, /audits, /detector
- **Root cause:** No src/app/not-found.tsx exists (verified: only src/app/audits/[runId]/error.tsx is present)
- **Current:** Any mistyped or stale URL — including plausible ones like /pricing, /dashboard, or /audits — renders the unstyled Next.js default 404 ("This page could not be found") with zero Driftcheck chrome: no wordmark, no nav, no footer, no link home. The user's only escape is editing the URL or the browser back button. A hard dead-end.
- **Expected:** A branded not-found page with the standard nav (wordmark + Pricing/Sign-In-or-Account + theme toggle) and a clear "Back to Driftcheck" / "Start your audit" CTA, so a user who hits a bad URL is always one click from clear functionality.
- **Fix:** Add src/app/not-found.tsx rendering the dc-page chrome (reuse the landing/chrome header + footer) with a calm "Page not found" statement and primary links to / (and /#pricing). This catches every unmapped route app-wide.

### G30 · [HIGH] audit-status.tsx ReportBlock Category type omits D10 — the results dashboard cannot type a D10 finding

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** In src/app/audits/[runId]/audit-status.tsx line 17-18, extend the `Category` union to include "D10" (`| "D1" | … | "D9" | "D10"`). D10 (Uncollected subscription) is a shipped key-only detector (runs on EVERY audit, no CSV needed), so any audit can produce a D10 finding; the results page's perDetector/topFindings arrays are typed against this union and will mistype or fail to label real D10 findings on the live dashboard. account-view.tsx's CATEGORY_LABEL already includes D10 — the results page is the outlier.

### G31 · [MEDIUM] Transient verify rate-limit is shown as a permanent per-code lock ('request a fresh code'), misdirecting recovery

- **Surfaces:** /signin?step=code&error=otp_locked (when the true cause is the per-IP VERIFY_OTP_IP_BUCKET, 30/hr/IP)
- **Root cause:** src/app/signin/actions.ts:60-62 (verifyOtpAction maps result.kind==='rate_limited' → errorKind='otp_locked') + src/lib/auth/otp-service.ts:124-125 (VERIFY_OTP_IP_BUCKET consumed before any DB work) + src/app/signin/page.tsx:36 (otp_locked copy='Too many tries — request a fresh code.')
- **Current:** verifyOtp returns kind='rate_limited' when the per-IP verify bucket is empty; the action collapses that into errorKind='otp_locked', which renders 'Too many tries — request a fresh code.' A fresh code does NOT help here — the IP verify bucket refills on time, not on a new code — so a user who follows the instruction (request a new code, then verify) is immediately rate-limited again. The transient time-based block is indistinguishable from the per-row 5-attempt lock, and the suggested remedy is actively wrong for it.
- **Expected:** A transient rate-limit should tell the user to wait and try again shortly, not to request a fresh code (which won't clear the IP verify bucket). At minimum it must not actively misdirect.
- **Fix:** Keep the rate_limited→user mapping distinct from the per-row lock: add an ERROR_COPY entry (e.g. otp_throttled='Too many attempts just now — wait a minute and try again.') and have verifyOtpAction redirect with error=otp_throttled when result.kind==='rate_limited' (instead of otp_locked). Leave the genuine per-row cap on otp_locked. This removes the false 'request a fresh code' instruction for the time-based case.

### G32 · [MEDIUM] Empty/invalid email at step=email silently dead-ends the user on a code screen for a code that was never sent

- **Surfaces:** /signin step=email (blank or malformed email submitted with client validation bypassed), /signin?step=code&email= (resulting screen)
- **Root cause:** src/app/signin/actions.ts:32 + 26-29 (normalizeEmail returns '' on invalid) then 44-45 (still redirect to step=code with email=) + src/lib/auth/otp-service.ts:63-64 (requestOtp returns ok with no row on parse failure) + src/lib/auth/otp-service.ts:117-118 (verifyOtp returns invalid for empty email)
- **Current:** If the email input is blank or malformed (HTML required/type=email can be bypassed with JS off or a crafted POST), normalizeEmail collapses it to '', requestOtp no-ops but returns ok, and the action still advances to /signin?step=code&email= . The code screen renders with the fallback 'your inbox' text and no email shown. No code exists; every verify returns kind='invalid' → error=otp_invalid indefinitely. The only escape is the '← Use a different email' link, and nothing tells the user the email itself was the problem.
- **Expected:** An unusable email should keep the user on step=email with a correctable hint, not advance to a code screen that can never succeed.
- **Fix:** In requestOtpAction, when normalizeEmail yields '' redirect back to /signin?step=email&next=… (optionally error=email_invalid with ERROR_COPY 'Enter a valid email address.') instead of advancing to step=code. This preserves anti-enumeration for VALID-but-unknown emails (which still advance) while not stranding users on a code screen for a structurally invalid address.

### G33 · [MEDIUM] In-progress / failed / pending audit is invisible on /account — armed monitor but no report link and no status

- **Surfaces:** /account (real ws, audits row exists so hasAudit=true, but latest run is pending/running/failed → no completed run)
- **Root cause:** src/app/account/account-data.ts: getLatestCompletedRunId (lines 183-199) and getRecentAuditRuns (lines 227-255) both filter status='completed'; account-view.tsx:241-248 only renders the "Latest run: open report ↗" link when latestAuditRunId is non-null
- **Current:** When an audits row exists but its latest run is pending/running/failed, hasAudit=true drives the "armed" Next-scan UI and (if !isStub) the CSV form, but getLatestCompletedRunId returns null so the "Latest run: open report ↗" link is absent, and getRecentAuditRuns excludes non-completed runs so Audit history is empty too. The user sees an armed monitor with no way to view, track, or retry the in-progress or failed audit — there is no link from /account to the live /audits/{runId} page.
- **Expected:** A pending/running audit should surface a link to its live /audits/{runId} status page; a failed audit should surface its status with a retry/support path. The user should always be able to see and reach the most recent run regardless of status.
- **Fix:** Add a getLatestRunId (any status) dep and surface the most-recent run's id + status in the snapshot. In account-view, when the latest run is pending/running, render "Audit in progress — view status ↗" linking to /audits/{runId}; when failed, render a failure notice with a retry action and support link. Optionally include non-completed runs in audit history with a status badge instead of a report link.

### G34 · [MEDIUM] Stub workspace with no subscription shows neither a stub explanation nor a billing affordance — only the misleading "Setting up your subscription…"

- **Surfaces:** /account (stub ws: workspace.stripeKeyEncrypted falsy, sub=null)
- **Root cause:** src/app/account/account-view.tsx:182 — the stub explanatory alert is gated on `isStub && sub`; with sub=null it never renders, leaving only the sub=null "Setting up your subscription…" headline (line 206/211) and no Manage-billing button
- **Current:** A stub workspace (no Stripe key) with sub=null shows no stub red alert (gated on isStub && sub) and no Manage-billing button (gated on sub), so the user gets only the generic "Setting up your subscription…" / "Stripe hasn't finished propagating" copy with no explanation of why nothing is armed and no path to fix it. They can't tell that they need to run an audit (to set a Stripe key) versus wait on a checkout.
- **Expected:** A stub/no-key, no-sub workspace should explain the actual state ("No audit on file / add your Stripe key by running an audit") and give a real CTA to run an audit — not a subscription-propagation message.
- **Fix:** Decouple the stub explanation from `sub`. When isStub (regardless of sub), render a clear "Run an audit to arm the monitor — we scan against the Stripe key from your audit" notice with a primary audit CTA (shared with the B2 fix), and suppress the "Setting up your subscription…" headline for non-pending, non-subscribed states.

### G35 · [MEDIUM] Re-uploaded CSV cannot be scanned now — active subscriber must wait up to ~24h for the nightly tick

- **Surfaces:** /account (§01 Update the monitor, success notice)
- **Root cause:** src/app/account/actions.ts:90-146 (reuploadCsvAction inserts an audits row but deliberately does NOT trigger a scan — see comment at actions.ts:13-17); success notice at src/app/account/account-view.tsx:171-175
- **Current:** After 'Stage for next scan →' the user gets 'CSV uploaded. The next nightly scan (06:00 UTC) will use it.' but §02 findings and §03 history are unchanged. There is no 'scan now' affordance and no concrete timestamp of when the staged CSV runs beyond '06:00 UTC'. A user wanting fresh findings after re-upload has no in-product way to trigger it and may refresh repeatedly expecting results that never come until the next tick.
- **Expected:** Either an explicit 'Re-scan now' action that runs the staged CSV immediately (reusing the recon→pdf→email pipeline), or at minimum a surfaced, concrete next-run timestamp (the page already computes nextScanAt via nextNightlyTickFrom) shown in the success notice so expectations are set.
- **Fix:** Add an on-demand re-scan: after the audits-row insert in reuploadCsvAction, optionally insert a fresh audit_runs row and fire 'audit.run.requested' (the same event the rerun/monitor paths use) so the new CSV scans immediately, then redirect to /audits/{newRunId} to show live progress. If immediate scan stays out of scope, change the success notice to include the concrete nextScanAt datetime (e.g. 'will run at <date> 06:00 UTC') instead of the bare '06:00 UTC'.

### G36 · [MEDIUM] Already-subscribed user is invited to start a duplicate trial/checkout from the report CTA

- **Surfaces:** /audits/{runId} (ReportCtaRow 'Start nightly monitoring — $29/mo'), /upgrade (trial checkout form)
- **Root cause:** src/app/audits/[runId]/audit-status.tsx:665-673 (ReportCtaRow renders the /upgrade link unconditionally) + src/app/upgrade/page.tsx:55-241 and src/app/upgrade/actions.ts:58 (createCheckoutAction never checks for an existing active subscription)
- **Current:** An active subscriber who opens the latest run via '/account → Latest run: open report ↗' sees an always-on 'Start nightly monitoring — $29/mo' ghost button. Clicking it lands on /upgrade with the trial form ('Start the 14-day trial'), with no awareness the user already subscribes. They can mint a second Checkout / duplicate subscription.
- **Expected:** A user with an active/trialing subscription should not be offered a duplicate trial. The report CTA should detect an existing subscription and either hide the upgrade button or swap it for 'Manage your subscription →' (to the billing portal / /account); /upgrade should likewise short-circuit a logged-in active subscriber to /account.
- **Fix:** In the report's report-snapshot API (the source feeding RunSnapshot), include a boolean like `alreadySubscribed` resolved via getSubscriptionForUser for the run's owner, and in ReportCtaRow (audit-status.tsx:635) render 'Manage your subscription →' (link to /account) instead of the trial CTA when true. Defense-in-depth: in upgrade/page.tsx call getSubscriptionForUser and redirect active/trialing users to /account, and have createCheckoutAction bail to /account if the owner already has a live subscription.

### G37 · [MEDIUM] Active subscriber with no completed baseline run sees an 'armed' monitor and nothing to open

- **Surfaces:** /account (§ Next scan, §01, §02, §03)
- **Root cause:** src/app/account/account-view.tsx:234-260 — Next-scan shows the 'armed' dot whenever snapshot.hasAudit is true (an audits row exists), independent of whether any run completed; latestAuditRunId is null when getLatestCompletedRunId (account-data.ts:183-199) finds no completed run, so the 'Latest run: open report ↗' link is suppressed
- **Current:** When an audits row exists (hasAudit=true) but no run ever completed (latestAuditRunId null, findings 0), /account shows headline 'Active subscription.', an 'armed' next-scan dot, the CSV re-upload form, but NO 'open report' link, NO §02 findings, NO §03 history. A failed or never-completed first run produces silent under-delivery: the paying subscriber gets no report, no error, and no signal the audit didn't produce a baseline.
- **Expected:** /account should surface when the latest audit run failed or never completed — show a 'Your last scan didn't finish / no baseline yet' state with a retry or support path, rather than an 'armed' monitor with nothing behind it.
- **Fix:** In account-data.ts, also load the latest run's STATUS (not just the latest COMPLETED run id) so the view can distinguish 'completed', 'running', and 'failed'. In account-view.tsx, when hasAudit is true but latestAuditRunId is null, render a distinct next-scan state (e.g. 'Last scan failed — re-run' or 'Baseline pending') with a re-run/support CTA instead of the bare 'armed' dot, so a subscriber whose first run failed isn't shown a falsely-healthy monitor.

### G38 · [MEDIUM] Enter-key submit with incomplete CSV mapping silently no-ops

- **Surfaces:** / (audit modal, data tier), src/app/intake-form.tsx
- **Root cause:** src/app/intake-form.tsx:264-273 — onSubmit guard returns early when csvActive && mapping.kind==='active' && missingRequiredFields>0 with no state change/feedback
- **Current:** On the $20 data tier with a CSV attached but a required canonical field still unmapped, the submit button is visually disabled, but pressing Enter still fires onSubmit. The guard returns early with no request and no visible change — the only signal is the pre-existing "Still required: …" mapping status line elsewhere in the form. To a keyboard user it reads as a dead Enter key.
- **Expected:** Pressing Enter with an incomplete mapping should give explicit feedback — e.g. focus/scroll to the first unmapped field and surface a "Finish mapping your columns before submitting" message — so the user understands why nothing happened.
- **Fix:** In the early-return guard, instead of a bare `return`, set an inline error/notice (e.g. setState({kind:'error', status:422, error:{code:'mapping_incomplete', detail:'Map every required column before submitting.'}})) and/or focus the first IntakeMappingTable select with a missing value. Add a 'mapping_incomplete' case to mapError.

### G39 · [MEDIUM] Finalize accepts the audit but returns no link — user stranded on the modal with no in-app path to the run

- **Surfaces:** / (audit modal), src/app/intake-form.tsx
- **Root cause:** src/app/intake-form.tsx:438-447 — 202 with neither checkoutUrl nor auditRunId → error code 'accepted_no_id'; banner copy at :921-927 points only to email
- **Current:** If finalize returns 202 with a body missing both checkoutUrl and auditRunId, the form shows "Audit accepted — link unavailable… your PDF will arrive in your inbox." The modal stays open, no redirect happens, and there is no in-app way to reach the running audit. Recovery depends entirely on the emailed PDF arriving. There's no link to /account (where audit history would list the run) and no retry.
- **Expected:** Even without an auditRunId in the response, the user should be routed somewhere durable — /account (which lists completed runs in audit history) or a "check status" path — rather than told to watch their inbox with no fallback.
- **Fix:** On accepted_no_id, after showing the banner, offer an explicit action: a link to /account ("See your audits") for signed-in users, or surface the email the report will go to. Better: have finalize always return the auditRunId on 202 (it's known server-side at insert time) so this branch becomes unreachable; treat a truly empty 202 as a server bug, not a user-facing dead end.

### G40 · [MEDIUM] /upgrade gate bounces to landing with reason=no_audit, which has no banner copy — silent redirect

- **Surfaces:** / (landing pricing banner), /upgrade gate, src/app/page.tsx, src/app/upgrade/page.tsx
- **Root cause:** src/app/page.tsx:188-191 BANNER_COPY maps only 'invalid_audit', but src/app/upgrade/page.tsx:78 redirects with reason=no_audit
- **Current:** The /upgrade page-level gate redirects cold/invalid visitors to /?from=upgrade&reason=no_audit (upgrade/page.tsx:78). The landing's BANNER_COPY only has an 'invalid_audit' entry, so bannerCopy is undefined and no notice renders. The user is silently kicked from /upgrade back to the marketing page with zero explanation for why monitor signup didn't open.
- **Expected:** Every reason the gate emits should map to explanatory copy on the landing, so a bounced user understands they need to run an audit first before subscribing to the monitor.
- **Fix:** Add a 'no_audit' entry to BANNER_COPY in src/app/page.tsx (e.g. "The monitor starts with an audit. Run one below, then turn on nightly monitoring from your results."). Audit the full set of reason codes /upgrade and the billing routes can emit and map each; add a default fallback string so an unmapped reason still renders a generic notice instead of nothing.

### G41 · [MEDIUM] billing_unconfigured is a self-service dead end — only an email-support path, and the email field flips editable on retry

- **Surfaces:** /upgrade?audit_run=<uuid>&error=billing_unconfigured, createCheckoutAction, email input
- **Root cause:** src/app/upgrade/actions.ts:112-115 (priceId falsy → redirect error=billing_unconfigured, audit_run preserved but &email= dropped); src/app/upgrade/page.tsx:217 (readOnly requires both auditRunId && emailPrefill)
- **Current:** When STRIPE_PRICE_ID_MONTHLY is unset, the action redirects to error=billing_unconfigured. The page shows 'Billing isn't configured… Email support@driftcheck.io.' Because the redirect preserves audit_run but not &email=, emailPrefill is empty so the input becomes editable (cosmetic regression vs the locked state). Retrying just loops the same error until env is fixed — the only real recovery is emailing support.
- **Expected:** This is an env-config failure, so a hard self-serve fix isn't possible, but the page should (a) keep the email locked on retry by re-deriving it, and (b) not present a retry button that silently loops — ideally disable/relabel the submit while unconfigured.
- **Fix:** Preserve the email param on the billing_unconfigured redirect (src/app/upgrade/actions.ts:114 → include &email=) so the field stays locked, and in src/app/upgrade/page.tsx render the submit disabled with 'Billing temporarily unavailable' when error===billing_unconfigured so the user isn't invited into a silent loop.

### G42 · [MEDIUM] 'Audit not found' (404) and failed-audit screens collapse all causes to 'run/try again' — which means re-paying for a paid audit, with no stored-context retry

- **Surfaces:** /audits/[runId] not_found state (src/app/audits/[runId]/audit-status.tsx:250-267), /audits/[runId] failed state (src/app/audits/[runId]/audit-status.tsx:288-316)
- **Root cause:** audit-status.tsx:261 (not_found → 'run a new audit' link to /) and 303-309 (failed → 'Try again' link to /) both route to the homepage modal, discarding the original key/CSV context; no distinction between 'wrong/typo link', 'expired/GC'd run', and 'genuinely failed'.
- **Current:** A bad/typo'd or purged run UUID and a genuinely failed audit both push the user to start over at / — for a paid audit that means paying again and re-entering the Stripe key/CSV. The not-found copy assumes a free re-run; the failed copy offers only 'Try again' with no automatic re-run credit or stored-context retry.
- **Expected:** 404 should distinguish 'this link looks wrong — check your email' from 'this audit expired'. A FAILED paid audit should offer a no-charge re-run using the stored key/CSV (the rerun pipeline already re-uses the same audit's CSV+key), not a fresh paid checkout.
- **Fix:** On the failed state, when a stored key exists for the run, surface a 'Re-run at no charge' action (the fulfillRerun/handleRerunCheckout path already re-runs the same audit's CSV+key deterministically; gate it to failed-without-charge). On not_found, soften copy to 'This link may be mistyped — the link in your email is the reliable one' and link to /signin so an owner can find the run via /account history rather than only 're-pay at /'.

### G43 · [MEDIUM] Most upgrade/rerun/paid-audit bounce redirects land on the landing with no banner — only from=upgrade & reason=invalid_audit is mapped

- **Surfaces:** src/app/page.tsx (banner logic), src/app/upgrade/page.tsx, src/app/upgrade/actions.ts, src/app/api/billing/rerun-success/route.ts, src/app/api/billing/audit-success/route.ts
- **Root cause:** src/app/page.tsx:188-191 BANNER_COPY maps only 'invalid_audit', and page.tsx:199-200 only renders a banner when sp.from === 'upgrade'
- **Current:** The landing only shows a recovery banner when redirected with from=upgrade AND reason=invalid_audit. But the gate actually emits several other bounce paths that all land silently: /?from=upgrade&reason=no_audit (upgrade/page.tsx:78, actions.ts:72), /?from=rerun&reason=* (actions.ts:154, rerun-success/route.ts:50 — never matched because the banner checks from==='upgrade'), and /?from=paid_audit&reason=* (audit-success/route.ts:54). In each, the user is dropped at the top of the landing with no explanation for why they were bounced off the paid flow.
- **Expected:** Every bounce-to-landing reason should surface an explanatory recovery banner above the pricing grid, regardless of the from value (upgrade / rerun / paid_audit).
- **Fix:** In page.tsx, derive bannerCopy whenever sp.from is one of the known bounce origins (upgrade, rerun, paid_audit) and add BANNER_COPY entries for every reason the gates emit (no_audit and any rerun/paid_audit reasons). Provide a sensible default copy for unrecognized reasons so no bounce is ever silent.

### G44 · [MEDIUM] Privacy/Terms header CTA "Start your audit" links to / instead of /#pricing

- **Surfaces:** src/app/privacy/page.tsx, src/app/terms/page.tsx, src/app/detectors/page.tsx (correct comparison)
- **Root cause:** src/app/privacy/page.tsx:25-31 and src/app/terms/page.tsx:25-31 use href="/"; detectors/page.tsx:216 correctly uses href="/#pricing"
- **Current:** On /privacy and /terms the header CTA labelled "Start your audit" links to plain "/", dropping the user at the hero top, not the pricing grid the label implies. They must then scroll/seek pricing to actually start. The detectors page gets this right with /#pricing — an inconsistency. This is the weakest entry point for a cold visitor arriving via a shared legal link.
- **Expected:** "Start your audit" should land the user on the pricing grid (/#pricing) where the audit modal triggers are, matching the label and the detectors-page behavior.
- **Fix:** Change href="/" to href="/#pricing" for the "Start your audit" links in privacy/page.tsx:25 and terms/page.tsx:25.

### G45 · [MEDIUM] Re-upload-staged audits create an 'armed monitor with no openable report' dead state

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** reuploadCsvAction (account/actions.ts) inserts an `audits` row with no `audit_runs`. loadAccountSnapshot derives hasAudit from getLatestAuditId (any audit row) but latestAuditRunId from getLatestCompletedRunId (completed runs only). Result: after a re-upload on a workspace whose only run was the staged CSV, /account shows 'Next scan: armed' with a time, but the 'Latest run: open report' link silently disappears and there is nothing to open until the nightly tick runs. Either gate hasAudit on a completed run, or surface a 'staged, first scan pending' sub-state so the armed indicator isn't misleading.

### G46 · [MEDIUM] Logged-in user can fork their own account from the landing audit modal

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** The IntakeForm (opened from pricing cards) is fully session-blind: it posts the typed email + key to /api/audit/presign with no link to getCurrentUser(). A signed-in user who runs an audit from the landing modal with a different email creates a separate workspace/owner, producing exactly the stub/email-mismatch condition the /account stub alert tries to recover from. Pre-fill and lock the email from the session when a user is authenticated, or warn that the audit will attach to the typed email's account, not the current login.

### G47 · [MEDIUM] reuploadCsvAction stages a CSV for a 'next nightly scan' even when no subscription exists

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** The action only checks workspace + stripeKey presence, never subscription status. A non-subscriber (sub=null) who reaches the reupload form (hasAudit=true, non-stub) can stage a CSV and gets 'CSV uploaded. The next nightly scan (06:00 UTC) will use it' — but the nightly monitor.tick only scans subscribed workspaces, so the promised scan never runs. Either hide the reupload form when sub is null/inactive, or change the success copy to not promise a scan the user isn't paying for. Compounds B3.

### G48 · [LOW] Re-requesting a code silently invalidates the previously-sent code with no UI signal

- **Surfaces:** /signin?step=code after browser Back → re-submit email, /signin?step=code after any second 'Email me a code'
- **Root cause:** src/lib/auth/otp-service.ts:84-87 (requestOtp updates consumedAt on all prior live rows before inserting the new one) + src/app/signin/signin-form.tsx (no messaging that an earlier code was superseded)
- **Current:** Requesting a new code marks all prior unconsumed rows consumed, so only the newest code verifies. A user who Backs out of step=code, re-requests, but then types the FIRST code still sitting in their inbox gets a generic 'That code didn’t match' (kind='invalid') with no indication an older code was superseded — they may have two codes in their inbox and no way to know which is live.
- **Expected:** When multiple codes have been sent, the user should be steered to the most recent one, or at least not be left guessing why a real, recently-emailed code 'didn’t match'.
- **Fix:** Add a one-line note on step=code such as 'Use the most recent code — older codes stop working once you request a new one.' (Behavioral copy only; no logic change needed, since latest-row-only is intentional.)

### G49 · [LOW] Unmapped ?error= codes on /signin render no banner — silent zero-feedback

- **Surfaces:** /signin?error=<anything not in ERROR_COPY> (hand-edited URL, or any future redirect using an unmapped reason code)
- **Root cause:** src/app/signin/page.tsx:33-41 + 57 (error = ERROR_COPY[sp.error]; only 7 keys mapped, unknown → undefined → no alert rendered in signin-form.tsx:46-50)
- **Current:** Only the 7 mapped codes (otp_invalid/expired/locked, oauth_state/denied/failed/unavailable) produce a banner. Any other ?error= value resolves to undefined and renders no alert at all, so a redirect that arrives with an unmapped code shows the user a plain step=email form and zero explanation for why they were bounced.
- **Expected:** An error param the page doesn't recognize should still surface a generic 'something went wrong, please sign in again' notice rather than rendering nothing.
- **Fix:** In page.tsx compute error as ERROR_COPY[sp.error] ?? (sp.error ? GENERIC_SIGNIN_ERROR : undefined), where GENERIC_SIGNIN_ERROR is a fallback like 'Something went wrong — please try signing in again.' This guarantees any ?error= produces feedback while keeping the specific copy for known codes.

### G50 · [LOW] ?error=portal_unavailable on /account with sub=null is a dangling error — the alert says "try again" but there is no retry control

- **Surfaces:** /account?error=portal_unavailable when sub=null (stale link or cross-state portal attempt)
- **Root cause:** src/app/account/page.tsx:40 (ERROR_COPY.portal_unavailable says "Try again, or email support") + account-view.tsx:213-229 (Manage-billing button only renders when sub is non-null)
- **Current:** Arriving at /account?error=portal_unavailable with sub=null renders the alert "Couldn't open the billing portal. Try again, or email support," but the Manage-billing button is hidden because sub=null, so there is no control to retry — a dangling error with no matching action.
- **Expected:** Either the portal_unavailable alert should not show when there is no subscription to manage, or it should include the retry/support affordance inline so the instruction "try again" maps to an actual control.
- **Fix:** When sub=null, suppress the portal_unavailable alert (it's not actionable) or replace its copy with a no-subscription explanation. When sub exists, keep the alert and ensure the Manage-billing retry button is co-located so "try again" has a target.

### G51 · [LOW] reuploadCsvAction lets a non-subscriber stage a CSV for a "next nightly scan" that is not guaranteed to run

- **Surfaces:** /account CSV re-upload (hasAudit=true, !isStub, sub=null), /account?reuploaded=1 success notice
- **Root cause:** src/app/account/actions.ts:90-146 (reuploadCsvAction gated only on user+workspace+stripeKeyEncrypted, never on subscription) + account-view.tsx:171-175 success notice "The next nightly scan (06:00 UTC) will use it."
- **Current:** The CSV re-upload is offered to any non-stub workspace with an audit regardless of subscription. A non-subscriber can stage a CSV and is told "The next nightly scan (06:00 UTC) will use it," but with sub=null the nightly monitor is not active for them, so the promised scan may never run.
- **Expected:** The re-upload should either be gated to active-subscription workspaces, or the success copy should not promise a nightly scan to non-subscribers (and should instead nudge them to subscribe to the monitor).
- **Fix:** Gate the CSV re-upload form / success copy on an active subscription. For non-subscribers, either hide the form or reframe it as "re-run this audit" with the appropriate paid/upgrade path, and change the post-upload notice to reflect whether a nightly scan is actually scheduled (tie into the B3 monitor-state fix).

### G52 · [LOW] Already-authed /signin auto-redirects to next, so Back from /account ping-pongs back to /account

- **Surfaces:** browser Back from /account after arriving via /signin?next=/account
- **Root cause:** src/app/signin/page.tsx:51-52 (getCurrentUser() → redirect(next) for any authed visitor)
- **Current:** After reaching /account via /signin?next=/account, pressing browser Back returns toward /signin, which immediately redirects authed users to next (=/account), bouncing them right back. Combined with B1 (landing nav can't reach /account), the user's only reliable navigation is the wordmark to /.
- **Expected:** Back navigation should land somewhere usable (e.g. / or /account) without an invisible bounce, and the overall nav graph should give authed users a clear, non-looping path between /, /account, and sign-out.
- **Fix:** This loop is largely neutralized by the B1 fix (landing nav reaches /account) — once / shows an Account link, the user has a stable forward path and Back-to-/signin matters less. Optionally, when already authed, send /signin's redirect to /account explicitly (or render a brief "You're signed in — go to account" page) rather than echoing an arbitrary next, so Back doesn't silently re-trigger the redirect.

### G53 · [LOW] csv_missing error copy references a non-existent 'Upload' button; label mismatch

- **Surfaces:** /account (error notice after empty re-upload submit), §01 Update the monitor (submit button)
- **Root cause:** src/app/account/page.tsx:45 (ERROR_COPY.csv_missing = 'Pick a CSV file before clicking Upload.') vs the actual button label 'Stage for next scan →' at src/app/account/account-view.tsx:342-347
- **Current:** If the required file input is bypassed and reuploadCsvAction hits csv_missing (actions.ts:102-104), the notice says 'Pick a CSV file before clicking Upload.' but there is no 'Upload' button — the button reads 'Stage for next scan →'. Minor but confusing copy/label mismatch.
- **Expected:** Error copy references the actual control the user sees.
- **Fix:** Change ERROR_COPY.csv_missing in src/app/account/page.tsx:45 to 'Pick a CSV file before staging it for the next scan.' (or rename the button to 'Upload') so the message matches the on-screen button label.

### G54 · [LOW] Audit history hides failed/running runs, so a user can't tell from /account if a recent scan errored

- **Surfaces:** /account (§03 Audit history), § Next scan subline
- **Root cause:** src/app/account/account-data.ts:227-255 (getRecentAuditRuns filters status='completed' only; comment at :229-231 explicitly excludes pending/running/failed)
- **Current:** §03 lists only completed runs. A failed or still-running re-upload/monitor run never appears, so a user has no in-product signal that a recent scan errored — it simply isn't listed, indistinguishable from 'no scan ran'.
- **Expected:** The history (or at least the next-scan status line) should surface a recent failed/running run so the user knows a scan was attempted and what happened, rather than silently omitting it.
- **Fix:** Either widen getRecentAuditRuns to include recent failed/running runs with a status badge (rendering non-completed rows without a report link), or add a 'last run failed' indicator to the next-scan subline (account-view.tsx:240) driven by the latest run's status, so an errored scan is visible on /account.

### G55 · [LOW] portal_unavailable conflates a transient Stripe error with a permanently-broken subscription-customer mapping

- **Surfaces:** /account (Manage billing → error notice)
- **Root cause:** src/app/account/actions.ts:62-86 — both a thrown lookup, a null customerId (getSubscriptionCustomerIdForUser returns null), and a Stripe create() failure all redirect to /account?error=portal_unavailable; copy at src/app/account/page.tsx:40
- **Current:** A user whose sub→customer mapping is structurally missing (null customerId) gets the same 'Couldn't open the billing portal. Try again, or email support.' as a transient Stripe outage. The 'Try again' framing makes the permanently-broken case loop with no resolution.
- **Expected:** A structurally-missing customer id should produce a distinct, actionable message (e.g. 'We can't locate your billing record — email support and we'll fix it') rather than 'Try again', which can never succeed.
- **Fix:** Split the null-customerId branch (actions.ts:70) from the transient catch branches: redirect with a distinct error code (e.g. ?error=billing_unlinked) and add copy in page.tsx ERROR_COPY directing the user straight to support instead of suggesting a retry that can't work.

### G56 · [LOW] Billing-portal cancel return shows stale 'Active subscription.' until the webhook lands

- **Surfaces:** /account (statement header after returning from Stripe portal)
- **Root cause:** Async webhook propagation — return_url is {origin}/account (src/app/account/actions.ts:77) but the DB sub row updates only when customer.subscription.updated/deleted reaches /api/billing/webhook; /account reads the row directly with no staleness hint
- **Current:** If the user cancels in the Stripe portal and returns to /account before the webhook is processed, the header still shows 'Active subscription.' / 'Canceling at period end.' may not yet reflect. There's no in-page indication the status could be momentarily stale, so the user may think their cancel didn't take.
- **Expected:** After returning from the portal, /account should either reflect the new status promptly or indicate the status may be updating (a 'syncing your latest billing change…' hint with a refresh prompt), so a just-canceled user isn't told they're still 'Active'.
- **Fix:** Append a marker to the portal return_url (e.g. {origin}/account?billing=returned) and, when present, render a brief 'Your billing change may take a few seconds to reflect — refresh if this looks stale.' notice above the statement header, mirroring the existing webhook-race 'Setting up…' handling for checkout.

### G57 · [LOW] Accidental landing refresh mid-fill silently discards all modal input

- **Surfaces:** / (audit modal), src/app/audit-modal.tsx
- **Root cause:** src/app/audit-modal.tsx:84 open state defaults to false on mount; intake fields aren't URL- or storage-backed, so a reload resets everything
- **Current:** Modal open-state and form contents live only in component state. Reloading "/" while the modal is open re-renders with open=false (no audit_canceled param to reopen it), so the modal closes and all typed email/key/CSV/mapping is gone with no warning. The user must reopen a fresh modal and start over.
- **Expected:** An accidental refresh shouldn't silently destroy in-progress intake. At minimum a beforeunload prompt while the form is dirty; ideally reopen the modal and restore fields after reload.
- **Fix:** Add a beforeunload guard in IntakeForm when email/key/csv are non-empty and not submitting. Optionally back the open state + non-sensitive fields (email, tier, csv filename) with sessionStorage so a reload reopens the modal and restores them — this dovetails with the cancel-clears-fields fix above.

### G58 · [LOW] Rate-limit (429) banner gives no countdown or remaining-quota signal, and the in-memory bucket is per-instance

- **Surfaces:** / (audit modal), /api/audit/presign, src/app/intake-form.tsx
- **Root cause:** src/app/intake-form.tsx:857-863 maps rate_limit to fixed "Try again in an hour" copy; the token bucket is per-process in-memory (CLAUDE.md known infra gap)
- **Current:** On a 429, the banner says "Slow down a moment… Try again in an hour." The "1 hour" is approximate and there's no countdown, no remaining-quota indicator, and (per CLAUDE.md) the per-process bucket multiplies across Vercel instances so the actual limit is fuzzy. A blocked user has no concrete signal of when they can retry.
- **Expected:** The rate-limit response should carry a Retry-After / reset timestamp and the banner should surface a concrete "try again in N minutes" derived from it, so the user isn't guessing.
- **Fix:** Return a reset/Retry-After value from the presign 429 and render a real countdown in the rate_limit banner instead of the static "an hour" string. (Longer term, the tracked Upstash Redis limiter fixes the multi-instance inaccuracy.) This is the smaller, in-scope half of the fix.

### G59 · [LOW] Monitor digest 'Open dashboard' link carries no ?email= hint, so the new-device sign-in starts with a blank email field despite a helper built for exactly this

- **Surfaces:** Monitor digest email (src/lib/email/monitor-digest.tsx:149), /signin email step
- **Root cause:** src/lib/email/monitor-digest.tsx:149 links bare ACCOUNT_URL (https://driftcheck.io/account, no query). buildAccountUrl({email}) exists at src/lib/brand.ts:158-162 specifically to attach the recipient's email so /account→/signin can prefill, but the digest doesn't use it.
- **Current:** Clicking 'Open dashboard →' on a new device redirects /account → /signin?next=/account with an empty email field (page.tsx:74-79 only sets the hint when ?email= is present). The user must type their email even though the system already knows the recipient.
- **Expected:** The digest deep-link should prefill the recipient's email at /signin, shaving a step — the email is the recipient's own non-sensitive address (the helper's own doc comment says so).
- **Fix:** In src/lib/email/monitor-digest.tsx, replace the bare ACCOUNT_URL href with buildAccountUrl({ email: recipientEmail }) so the link becomes /account?email=… and /account forwards the hint into /signin's prefill.

### G60 · [LOW] Expired-code sign-in screen has no one-click 'resend code'; user must back out via 'Use a different email' and re-enter

- **Surfaces:** /signin step=code (src/app/signin/signin-form.tsx:52-88)
- **Root cause:** src/app/signin/signin-form.tsx renders only 'Verify and Sign In' plus a '← Use a different email' link at the code step. On error=otp_expired/otp_invalid/otp_locked (page.tsx ERROR_COPY) there is no 'resend code' action that re-fires requestOtpAction with the same email.
- **Current:** After an OTP expires (>10 min), the alert says 'That code expired — request a new one,' but the only way to request one is to click '← Use a different email,' return to the email step, re-type/confirm the email, and resubmit. Minor friction detour on every expired code.
- **Expected:** The code step should offer a direct 'Resend code' button that re-invokes requestOtpAction with the already-known emailPrefill, keeping the user on the code step.
- **Fix:** Add a 'Resend code' form on the code step in signin-form.tsx that posts requestOtpAction with the hidden email=emailPrefill (and next), so a stale code is one click from a fresh one without re-entering the email.

### G61 · [LOW] Theme toggle is absent on /privacy and /terms — first-touch visitors can't change theme

- **Surfaces:** src/app/privacy/page.tsx, src/app/terms/page.tsx, src/components/dc/theme-toggle.tsx (only imported by / and /detectors)
- **Root cause:** ThemeToggle is imported/rendered only in src/app/page.tsx:214 and src/app/detectors/page.tsx:217; privacy and terms never import it
- **Current:** /privacy and /terms inherit the persisted theme via the layout pre-paint script (layout.tsx:57-62) but render no ThemeToggle control. A visitor who lands on a shared legal link first (e.g. dark-preferring) has no way to change theme without first navigating to / or /detectors.
- **Expected:** Every chrome page that renders a header nav should expose the theme toggle, so theme can be changed from any entry point.
- **Fix:** Import and render <ThemeToggle/> in the header nav of privacy/page.tsx and terms/page.tsx (mirroring detectors/page.tsx). Ideally fold the nav into one shared chrome header component so the toggle and auth-aware account link are consistent everywhere.

### G62 · [LOW] Expired-audit page hardcodes absolute production BRAND_URL for all links and offers no way to re-download the original PDF

- **Surfaces:** src/app/audits/expired/page.tsx
- **Root cause:** src/app/audits/expired/page.tsx:23,28,49 use href={BRAND_URL} (https://driftcheck.io from brand.ts:19) instead of relative "/"
- **Current:** The wordmark, "Run another audit", and "Run a new audit" all point at the absolute production origin. Harmless in prod, but on a Vercel preview/staging host or localhost they silently jump the user OFF the current deployment to production. Worse, the page only offers a brand-new audit — there is no path to re-fetch the same expired PDF, so the original report is effectively lost even though the PDF stays in storage for 90 days.
- **Expected:** Links should be relative ("/" / "/#pricing") so the user stays on the current deployment. And because the PDF persists 90 days past the 7-day URL window, the page should offer a way to mint a fresh signed URL for the SAME audit (re-download), not only a brand-new run.
- **Fix:** Replace BRAND_URL with relative hrefs ("/" for the wordmark, "/#pricing" for the audit CTAs) in expired/page.tsx:23,28,49. Add a "Re-send my report" / "Get a fresh link" action that re-issues a signed URL for the existing audit_run (it accepts the run id via query param), so a late click recovers the original PDF instead of forcing a paid re-run.

### G63 · [LOW] Audit modal does not push history state — browser Back exits the page instead of closing the modal

- **Surfaces:** src/app/page.tsx (AuditModal mounted at :517), src/app/audit-modal.tsx
- **Root cause:** Modal open/close is local React state in audit-modal.tsx with no history.pushState entry; opening from an AuditTrigger never adds a history record
- **Current:** After opening the audit modal from a pricing card, pressing the browser Back button — the instinctive "close this overlay" gesture — navigates away from / entirely (to the prior site/blank tab) rather than dismissing the modal. The user loses landing context and must re-navigate and re-open. Close only works via the X button or Escape/overlay click.
- **Expected:** Back should close the modal and keep the user on the landing, matching the universal overlay convention.
- **Fix:** In audit-modal.tsx, push a history state when the modal opens (history.pushState or a hash like #audit) and add a popstate listener that closes the modal, calling history.back() when the user closes via X/Escape so Back and the close button converge on the same dismiss behavior.

### G64 · [LOW] csv_missing error copy on /account references a non-existent 'Upload' button

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** account/page.tsx ERROR_COPY.csv_missing reads 'Pick a CSV file before clicking Upload.' but the actual submit button (account-view.tsx) is labeled 'Stage for next scan'. Align the error copy to the real label ('…before clicking Stage for next scan').

### G65 · [LOW] audit_canceled modal-reopen restores tier from the URL but discards email/key/CSV, and can desync tier

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** audit-modal.tsx's cancel-return effect reads only `tier` from the query and remounts IntakeForm via openSeq (key=openSeq), wiping the user's typed email, Stripe key, and attached CSV. Worse, if the live key was rk_live_ data-tier but the cancel_url only carried tier=key, the reopened modal shows the wrong tier under the 'Payment canceled' banner. Persist the in-flight email/key (and tier) across the Stripe round-trip (e.g. sessionStorage keyed to the canceled session) so the user resumes where they left off.

### G66 · [LOW] /account unknown ?error= code renders no banner (silent failure), mirroring the signin gap

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** account/page.tsx does `sp.error ? ERROR_COPY[sp.error] : undefined`; an error code not in ERROR_COPY yields undefined and shows nothing. A redirect that sets an unmapped error code (e.g. a future billing route) silently swallows feedback. Add a generic fallback message for unrecognized error codes.

### G67 · [LOW] How-it-works walkthrough videos are an untested, env-gated interactive surface

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** page.tsx renders real <video controls> players for steps whose *_VIDEO_URL env vars are set (KEY_WALKTHROUGH/STEP_FIND/STEP_REPORT). No scenario covers play/pause/scrub, poster fallback, missing-source, or autoplay/reduced-motion behavior of these players. Add coverage for the videos-present render path; today they only ever appear when env-configured, so they're invisible to the current scenario set.

### G68 · [LOW] LedgerPanel shows an indefinite skeleton on a zero-real-findings or always-failing feed

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** By design the ledger never falls back to sample data; loading is purely findings.length===0. On a fresh production deploy with no real findings (or a persistently failing /api/landing/recent-findings), the hero ledger shows 6 skeleton rows forever, and 'Total at risk' stays a skeleton. Render an explicit empty state ('No public findings yet') instead of perpetual skeleton so the hero doesn't look broken/loading on a clean deploy.

### G69 · [LOW] Account 'Top findings' header promises 'N unacknowledged' but no ack/dismiss control exists anywhere

- **Surfaces:** —
- **Root cause:** see critic
- **Fix:** account-view.tsx renders '{findings.length} unacknowledged' (getTopFindings filters on acknowledgedAt IS NULL AND dismissedAt IS NULL), implying an acknowledge/dismiss workflow — but no UI ever sets those columns. The word 'unacknowledged' is a phantom affordance. Either ship ack/dismiss controls or drop the word until the workflow exists (corroborates the listed phantom-ack gap, now traced to the exact query/column).

## 8. Completeness critic — coverage check

**Missed elements:** [LANDING] How-it-works step videos (`<video controls>` with poster) — page.tsx renders a real <video> player per STEP when KEY_WALKTHROUGH_VIDEO_URL / STEP_FIND_VIDEO_URL / STEP_REPORT_VIDEO_URL env vars are set. The inventory lists only the inline /detectors link in step 02 and never the three interactive video players (play/pause/scrub controls + figcaption). These are env-gated, so they appear/vanish based on config — an entire interactive element class is unmapped.; [LANDING] Hero 'Live' status pill (page.tsx:229) — a visible non-interactive status indicator in the hero masthead; not catalogued.; [LANDING] Proof-bar third cell 'Read-only' has NO link (ANCHORS[2] has no href) — inventory implies all proof cells link out; this cell is text-only. The two link cells were captured but the no-link variant render path was not.; [LANDING/INTAKE] FieldCheck green validation check icons (intake-form.tsx FieldCheck) — render next to email + Stripe key inputs and stroke in when each field becomes valid. A distinct visual state element per field, never listed.; [INTAKE] Tier segment radio 'dot' + active-state styling (dc-tierseg__dot) — the radio toggle is listed but the per-option selected indicator and disabled-while-submitting state on BOTH radios is not.; [INTAKE] The hidden `<input type=file id=csv>` is ALWAYS mounted in every tier (intake-form.tsx:666) with tabIndex/aria-hidden toggled — on the key tier it is present-but-removed-from-a11y-tree. Inventory says CSV input is 'only visible when tier=data'; the always-mounted hidden input (and its tier-flip behavior) is a real, load-bearing element that was not mapped.; [INTAKE] Submit button beam loader (dc-btn__beam) + 'ready' state class — the button has a sweeping-beam animation element and a distinct dc-btn--ready visual when enabled; only the label text was captured.; [INTAKE-MAPPING] Per-row mapping badges 'suggested' / 'edited' / 'unsure' and the 'All required columns mapped / Still required: …' status line — listed under audit-modal surface but NOT under the landing-islands IntakeMappingTable entry; and the AI-degraded `aiNote` banner ('Automatic mapping is unavailable…' / 'We couldn't reach the mapping service…') is a distinct element never listed.; [ACCOUNT] 'Document meta' bar (account-view.tsx:94 — `BRAND · DOMAIN · Account[ · sandbox preview]`) — a persistent chrome element on every /account render, not catalogued.; [ACCOUNT] The intake-side `<dl>` ('What scans' / 'What you get') rendered beside the reupload form — informational element only present in the non-stub, has-audit reupload block; not listed.; [AUDIT-RESULTS] Severity donut SVG (interactive aria-img), KPI strip cells, detector bars, top-finding cards — audit-status.tsx renders a full dashboard (SeverityDonut, KpiStrip, DetectorBars, finding cards). The inventory for audit-results lists only header/CTA/dismiss/download elements and the partial-errors accordion; the entire completed-report dashboard visualization is absent from the element list.; [AUDIT-RESULTS] The `Category` type in audit-status.tsx (line 17-18) only enumerates D1–D9 — **D10 is missing** from the report-block Category union, SEVERITY mapping is fine but a D10 finding's per-detector/top-finding entry has no typed name. This is a real defect, not just a doc gap: the shipped D10 detector's findings can't be represented on the results dashboard's typed ReportBlock.; [SIGNIN] The `<input type=hidden name=next>` carried through both the email and code forms, and `<input type=hidden name=email>` on the verify form — the next-param round-trip mechanics are an element the open-redirect/next scenarios depend on but were not enumerated as elements.; [UPGRADE] The §02 mock 'Nightly monitor' digest ledger and §03 'What runs / What we never do' trust grid — static content blocks on /upgrade with their own CheckIcon/CrossIcon rows; the upgrade surface inventory lists only the email input + submit button, omitting the entire lower page.; [EXPIRED] All three links on /audits/expired use absolute `BRAND_URL` (production host), not relative `/` — a behavioral element property (cross-environment redirect to prod) that the inventory records as destination '/' rather than the absolute prod URL.

**Missed states:** [ACCOUNT] hasAudit=true but latestAuditRunId=null (audit row with NO completed run) — reuploadCsvAction inserts an `audits` row with no `audit_runs`; getLatestAuditId returns it (hasAudit=true → monitor shows 'armed' + next-scan time) but getLatestCompletedRunId returns null, so the 'Latest run: open report' link is HIDDEN. The armed-but-no-report state via the reupload path (distinct from the pending/running audit case) is unmapped.; [ACCOUNT] topFindings present while auditHistory empty (or vice-versa) — findings come from driftFindings by workspace (any run), history only from COMPLETED auditRuns. A workspace whose only completed run was purged, or whose findings predate run-completion bookkeeping, can show 'Top findings' with an empty 'Audit history' (or the reverse). The two sections are independently gated; the inventory treats them as co-varying.; [ACCOUNT] errorMsg present but error code NOT in ERROR_COPY → `sp.error ? ERROR_COPY[sp.error] : undefined` yields undefined for unknown codes → silent no-banner (same class as the signin unknown-error gap, but on /account, and not listed).; [ACCOUNT] stub workspace (isStub=true) AND sub=null simultaneously — account-view.tsx only shows the stub alert when `isStub && sub`; with isStub && !sub the user sees the misleading 'Setting up your subscription…' with NO stub explanation AND no reupload form (gated by !isStub). A specific dead-end render state not enumerated.; [ACCOUNT] lastMonitorJob exists but status != 'completed' (running/failed nightly job) — scanSubLine falls back to 'Nightly check · 06:00 UTC', hiding that the last scan failed. A monitor-failure-invisible state distinct from the 'no job' state.; [INTAKE-MODAL] notice='payment_canceled' AND a fresh tier mismatch — the cancel-return effect reads `tier` from the URL but the form remounts at `initialTier` from the dispatched event; if the user originally bought 'data' but the URL only carries tier=key (or vice-versa), the reopened modal can show the wrong tier with the canceled banner. Tier-vs-URL desync on cancel-return is unmapped.; [INTAKE] dropError set AND global ErrorBanner set simultaneously — raiseDropError() writes BOTH the in-dropzone alert AND the top-of-form ErrorBanner (status 413). The double-rendered error state (same message in two places) is a real render combination not listed.; [INTAKE] mapping.kind='active' with suggestions=null AND aiNote set (AI 503/non-ok/throw) — the table renders in pure-manual mode with the degraded note; distinct from 'active with suggestions' which IS listed. The three aiNote variants (503 / non-ok / network-throw) each produce different copy.; [INTAKE] keyMode transitions: a key starting rk_live_ then edited to rk_test_ (or to garbage) flips the submit LABEL between 'Pay $X', 'Run my free test audit', and 'Run my Stripe audit' live — the three submit-label states keyed on keyMode were not enumerated as render states.; [INTAKE] Submit blocked purely on email OR key invalid while CSV+mapping are complete (requiredMissing path) — the inventory lists CSV-incomplete disabled states but not the email-only-invalid / key-only-invalid disabled states on the DATA tier specifically.; [AUDIT-RESULTS] completed status but findingsCount=0 WITH report!=null vs report===null — CompletedReport short-circuits to the 'No silent leaks' view when findingsCount===0 OR report===null; the inventory lists 'completed_no_findings' but not that a non-null report with 0 findings and a null report with >0 count collapse to the same view (and that report-null-but-completed is a transient distinct from compiling).; [LANDING-LEDGER] LedgerPanel永 stuck-on-skeleton state when the API returns empty/non-array/non-ok forever — it NEVER falls back to sample data, so a fresh deploy with zero real findings shows skeleton rows indefinitely (loading=findings.length===0). The 'permanent skeleton / empty real-data' state is distinct from the 'loading then populated' state listed.; [LANDING-LEDGER] Staggered intro-reveal state (revealCount 0→6, introDone=false) gating rotation — a real multi-frame render state (rows filling top-down) distinct from both 'loading' and 'rotating'; not listed.; [LEAK-ESTIMATOR] Both inputs cleared to empty → subsStr/planStr='' and total reads $0; and clamp-to-max states (SUBS_MAX 1,000,000 / PLAN_MAX 10,000) where a pasted huge number is silently capped. The zero-input and clamped-input states were not enumerated.; [SANDBOX] ?source=mock vs realish-DB-pick vs empty-DB-fallback — three distinct data-source render paths; and ?state= value not in STATES set silently coerces to 'trialing'. The mock-vs-real source branching and invalid-state coercion are unmapped (only the 5 state variants were listed).

**Missed paths:** [B-class, distinct] Logged-in user opens the audit modal from a pricing card and successfully runs a SECOND audit with a different Stripe key/email — nothing binds the modal's email to the session; the new audit creates a parallel workspace/owner keyed on the typed email, NOT the logged-in user. A signed-in user can silently fork their own account into two workspaces from the landing modal. (Account-merge/stub territory, but originating from the landing modal, not checkout.); [ACCOUNT→MONITOR data path] Re-upload CSV on /account inserts an `audits` row with NO `audit_runs` → user returns and sees hasAudit=true 'armed' monitor but the 'Latest run: open report' link is GONE (latestRunId from completed runs only). The staged-CSV-with-no-runnable-report path is a real divergence between hasAudit and a viewable report, uncovered.; [RERUN] Always-free-email re-run path (createRerunCheckoutAction → isAlwaysFreeEmail → fulfillRerun directly, skipping Stripe) → redirect straight to /audits/{freeRunId}. An entire BILLING-BYPASS branch (internal allowlist) that never touches Checkout — not represented in any rerun/checkout scenario.; [RERUN] Re-run preflight loadContext SUCCEEDS but owner-email lookup THROWS → proceeds with email=null → Stripe collects a fresh email at Checkout → fulfillment binds it back. The 'legacy audit with no stored email, re-run still works via Stripe-collected email' path is uncovered.; [RERUN] Re-run Stripe error where code='resource_missing'/type='StripeInvalidRequestError' routes to billing_unconfigured, but ANY OTHER Stripe error routes to checkout_failed — the two-way error-classification branch in the rerun action (config vs transient) is collapsed in scenarios to a single 'error' notice.; [UPGRADE] /upgrade reached with a valid audit_run whose DB owner-email is malformed → action redirects to /upgrade?error=invalid_email, but on that reload the email input flips EDITABLE (readOnly only when auditRunId && emailPrefill, and the error redirect drops the email param) → user can now type a DIFFERENT email, but the action re-reads the audit_run's bad DB email and loops forever. The 'invalid_email makes the field editable yet still unbreakable' interaction is sharper than the listed gap.; [CROSS-SURFACE] Audit-results 'Start nightly monitoring' → /upgrade?audit_run=X → createCheckoutAction re-fetches owner email and ALWAYS overrides the form email with the audit owner's → a logged-in DIFFERENT user clicking through gets a Checkout for someone else's audit-owner email. The owner-email-override-ignores-session path is uncovered.; [SIGNIN] step=code reached via the '← Use a different email' link which actually goes to `/signin?email=…&next=…` WITHOUT step=code → so it returns to the EMAIL step (step defaults to 'email'). The link label says 'different email' and it does reset to email entry — but a user who lands on step=code by URL (no code sent) and clicks it just loops back to request. The exact reset-vs-resend semantics path is muddier than captured.; [THEME] Theme toggle is rendered by ThemeToggle ONLY where page.tsx/account/etc. include it; /privacy and /terms render via their own pages — need to confirm, but the layout-chrome theme persistence path on chrome pages (pre-paint script vs missing toggle) means a first-touch /privacy visitor inherits localStorage theme but CANNOT change it. The 'theme set on landing, persists to chrome, but unchangeable there' path is real.; [AUDIT-RESULTS] A run that completes, the poll stops (hasPdf+pdfDownloadUrl present), then the 7-day-window passes and the user clicks 'Download the full PDF' → hits /api/audit-runs/{id}/pdf which RE-MINTS a fresh URL (never expires via this route). The download-after-long-open path (re-mint) is mentioned in a code comment but not exercised as a scenario distinct from the email-link 7-day expiry.; [MODAL HISTORY] Opening the modal does NOT push history state; browser Back from an open modal EXITS the landing page entirely (listed as a gap) — but the COMPOUND path 'open modal → start Stripe Checkout redirect → browser Back → lands on Stripe or a stale page' compounds with the audit_canceled reopen effect and is not traced end-to-end.

---

_Totals: 12 surfaces · 21 state combinations · 229 scenarios · 69 distinct gaps._