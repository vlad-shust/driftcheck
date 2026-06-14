# Design System — Driftcheck

> Single source of truth for every visual decision in driftcheck.io and the
> Driftcheck product UI. Read this first. Do not deviate without explicit user
> approval. In QA, flag any code that doesn't match this doc.

## Product Context

- **What this is:** $29/mo continuous Stripe-vs-app-DB drift detector.
  Free Stripe Leak Audit PDF as lead magnet, $29/mo monitor as conversion.
- **Who it's for:** Solo SaaS founders with paying Stripe customers who can't
  see silent revenue leaks (silent webhook fails, ghost customers, stuck
  dunning, plan/price drift, trial drift).
- **Space/industry:** SaaS-revenue-recovery / payments observability.
  Adjacent: Stunning, Churnkey, SaveMRR (recovery lane — Driftcheck is
  detection-only). Visual peers: Stripe, Stripe Press, Linear, Resend,
  Sentry, Checkly.
- **Project type:** Marketing site (driftcheck.io) + audit results pages
  (`/audits/[runId]`, `/audits/expired`) + intake form. Future V1.5: monitor
  dashboard. PDF + email visual style live in the same system.

## Memorable Thing (forcing principle)

> "Without this app they might lose part of revenue and not even being aware
> of it. But not pushy. Stripe-adjacent."

Every design decision serves this. Quiet evidence over alarm. Stripe-adjacent
calm over fintech fun. The page itself is the proof — show findings, don't
claim outcomes.

## Aesthetic Direction

- **Direction:** Editorial-statement / audit-document. Looks like a
  forensic accounting deliverable, not a SaaS dashboard.
  Closest references: Stripe Press, a Bloomberg terminal printout, a
  Pitchbook report, a high-end bank statement.
- **Decoration level:** Intentional but minimal. No gradients. No
  illustration. No icon-in-circle. Hairlines (1px rules) and tabular
  numbers do all structural work.
- **Mood:** Quiet confidence. The document already knows what it found.
- **Reference sites:** stripe.com (anchor), press.stripe.com,
  linear.app (dark calm), resend.com (dev-tools restraint).
  Anti-references (do NOT look like): sentry.io's playful pivot,
  churnkey.co's chart-led marketing.

## Typography

- **Display / Hero:** **Source Serif 4** (Adobe variable serif, opsz axis 8–60).
  Used at 48px+ only. Hero `font-variation-settings: 'opsz' 60`, weight 400.
  Italic accent uses the same opsz 60 + weight 400 with `font-style: italic` —
  the italic must harmonize with the upright as the same family
  (this is the reason we chose Source Serif 4 over Fraunces, whose
  display italic read as a different typeface).
  Section h2 uses opsz 48; FAQ questions use opsz 24; wordmark uses opsz 32 weight 500.
- **Body / UI:** **Geist Sans** (variable). Weights 300–600. Used
  everywhere headlines aren't.
- **Numbers / Data / Findings:** **Geist Mono** with global
  `font-variant-numeric: tabular-nums`. Mandatory for any element
  containing a dollar amount, date, audit-run ID, or Stripe object ID.
  Numbers must align vertically.
- **Code:** Same as numbers (Geist Mono).
- **Loading:** `next/font` self-hosted. Source Serif 4 variable + Geist Sans
  variable + Geist Mono variable. Subset Latin. Display swap.
  Total wire ~80kb.
- **Forbidden:** Inter, Roboto, Open Sans, Poppins, Space Grotesk,
  any system-ui-only stack for display, any Google-Fonts top-50 default.

### Modular scale (1.250 minor third)

| Token | Size | Usage |
|---|---|---|
| `caps` | 11px / 0.16em tracking, uppercase | Section eyebrows, table headers, ledger captions |
| `caption` | 12px | Footer-note |
| `small` | 14px | Tight UI labels, audit table cells |
| `body` | 16px | Default paragraphs |
| `lede` | 19–20px | Hero sub-paragraph |
| `h3` | 24px | Section subheads |
| `h2` | 32–48px (clamp) | Section headlines (Source Serif 4 opsz 48) |
| `h1-mobile` | 48px | Mobile hero |
| `h1-desktop` | 72–80px (clamp 6.6vw) | Desktop hero (Source Serif 4 opsz 60) |
| `display` | 96px+ | Reserved for the audit-summary "$X total" line |

## Color

Single restrained palette. Indigo means *meaningful*; firebrick means
*dollars you've lost*; everything else is paper and ink.

### Light (default)

| Token | Hex | Usage |
|---|---|---|
| `bg` | `#FAF8F3` | Page background. Warm off-white. **Not** pure white. |
| `surface` | `#FFFFFF` | Forms, ledger panel, cards. Contrasts with paper bg. |
| `text` | `#0E0E0F` | Primary text. Near-black, slightly warm. |
| `muted` | `#6B6660` | Secondary text. Warm gray. |
| `hairline` | `#D4CFC5` | All structural rules (1px). |
| `accent` | `#3D3D85` | The single accent. Stripe-adjacent indigo, document-leaning. |
| `critical` | `#A12C2C` | Loss markers (dollar amounts indicating leaked revenue). Muted firebrick. **Never bright red.** |
| `good` | `#2F6B3A` | Resolved / acknowledged states only. Not used for CTAs. |

### Dark (V1.5 dashboard)

| Token | Hex | Notes |
|---|---|---|
| `bg` | `#1A1816` | Paper-dark, warm. |
| `surface` | `#232120` | One step up from bg. |
| `text` | `#E5E0D7` | Warm cream. |
| `muted` | `#94908A` | |
| `hairline` | `#3A3733` | |
| `accent` | `#8B86E0` | Indigo lifted ~+45 lightness. |
| `critical` | `#D87878` | Firebrick desaturated for dark surfaces. |

### Color rules

- The CTA button uses `accent` solid background, white text. **No gradient.
  No glow.**
- Dollar amounts indicating leakage always render in `critical`.
- All structural division uses 1px `hairline`. **No drop shadows.
  No `box-shadow` on anything.**
- `accent` italic Fraunces is reserved for the close-out clause of the
  hero headline ("We find the gap.") and headline rhymes — it's the
  signature, don't overuse.
- **Marketing accent discipline (2026-06-03):** on the landing, `accent`
  indigo is reserved for *actions* — the hero CTA and the single filled
  Monitor pricing button. Eyebrows, nav-link hover, and proof-bar numbers
  render in ink/muted, not indigo. Firebrick (`critical`) carries every
  loss figure: the hero leak-estimator total and the ledger "$ at risk"
  tally, in addition to the per-row amounts. The hero headline italic keeps
  its indigo as the one signature exception.

## Spacing

- **Base unit:** 4px.
- **Density philosophy:** Dense in evidence rows (8–14px between findings),
  generous in narrative sections (96–128px between hero blocks).
- **Scale:**
  - `2xs` 4 · `xs` 8 · `sm` 12 · `md` 16 · `lg` 24 · `xl` 32
  - `2xl` 48 · `3xl` 64 · `4xl` 96 · `5xl` 128

## Layout

- **Approach:** Hybrid editorial. Strict 12-column grid, deliberate
  asymmetry where it matters. Hero splits 60/40: serif headline left,
  ledger evidence panel right.
- **Container max-width:** 1200px. Body text capped at 65ch.
- **Border radius:** 0–2px max. Inputs and buttons 2px. Everything
  else rectangular. **Documents do not have rounded corners.**
- **Forbidden:** card stacks with shadows, 3-column icon-in-circle
  feature grids, centered-everything, bubble-radius UIs, hero
  illustrations or mascots.
- **Encouraged:** hairline-divided proof bars, ledger-style finding
  rows, tabular numeric tables, small-caps section eyebrows.

### Sanctioned exception: results-dashboard data-viz

The audit **results dashboard** (`/audits/[runId]` completed state) MAY use
hand-rolled SVG/CSS data-visualisation — a **severity donut** and **detector
bars** — as a deliberate exception to "no charts." Scope + rules:

- **Only** on the product results surface (`/audits/*`), never on marketing
  pages. The landing stays chart-free.
- Brand palette only: firebrick (critical/loss), indigo accent (high/other),
  muted hairline (medium/low/track). No third-party charting library; no
  gradients; no shadows. Tabular-nums + mono labels still do the captions.
- Animations (donut draw-in, bar fill, count-up) are subtle and **must** be
  gated on `prefers-reduced-motion`.
- The loading state uses a **staged checklist + live id ticker** (reuses the
  ledger/pulse motif), not a generic spinner.

Approved by user 2026-05-30 ("consider some charts… work hard on loading
screen, dynamic and elite"). Classes are namespaced `.dc-rpt-*` / `.dc-scan-*`.

### Signature element: live ledger evidence panel

The right column of the hero is a vertically stacked list of 5–7
anonymized real findings. Each row has two lines:

```
$2,317.00 · silent webhook fail · 11 mo
acct_1Q••••3K · cus_4f••••7n
```

- Line 1: amount in Geist Mono firebrick · type in Geist Sans · age in
  Geist Mono muted.
- Line 2: redacted Stripe IDs in Geist Mono muted.
- Hairline between rows. Live indicator (pulsing indigo dot) in the header.
- Real anonymized findings. One new row eases in at the top every ~7s
  (others shift down); rotation pauses while hovered so rows stay readable.
- This is the product's value prop made visible without scrolling. **Do not
  replace with a static product screenshot or a marketing illustration.**

## Motion

- **Approach:** Minimal-functional. **Documents do not animate.**
- **Easing:**
  - Enter: `ease-out`
  - Exit: `ease-in`
  - Move: `ease-in-out`
- **Duration:**
  - Micro (color, opacity): 100ms
  - Short (button hover, focus): 150ms
  - Medium (page enter fade): 200ms
- **Forbidden:** scroll-triggered animation, parallax, hover transforms
  beyond color changes, page transitions on route change.
- **The one exception:** ledger panel ticks a new entry in at the top every
  ~7s (pauses on hover).
  Single 200ms ease-out fade per new row.

## Page-level patterns

- **Marketing landing (`/`):** hero (split: serif headline + **audit-statement
  leak estimator** + CTA, with the live ledger panel right) → proof bar
  (3 hairline-divided cells) → how-it-works → pricing → intake form → FAQ →
  footer note. (Top-of-page doc-meta strip removed entirely 2026-06.)
- **Audit results (`/audits/[runId]`):** sticky nav (wordmark + actions) →
  display-size summary line ("12 findings · $9,313.00 total directional impact") →
  ghost button "Download PDF" → full audit table (severity pill · type ·
  stripe object · app user · age · impact). Table style: hairline rows,
  monospace IDs, tabular-nums amounts, firebrick on impact column.
- **Expired (`/audits/expired`):** same nav + single centered display-size
  sentence + single ghost button.
- **PDF surface:** same palette, denser spacing, paper texture
  acceptable here only. Headers in Fraunces, body in Geist Sans,
  every numeric column in Geist Mono.
- **Email (transactional, sent via Resend):** subject in plain text;
  HTML body uses Geist Sans + Geist Mono; bg `#FAF8F3`; one indigo
  CTA button; no images; no gradients; mirrors the audit results page
  visual style.

## Pills, severity, status

- Severity pill = 1px border, 0 radius, 10px Geist Mono caps, 0.1em
  tracking, no fill.
  - `Critical`: border + text `critical` (#A12C2C)
  - `High`: border + text `accent` (#3D3D85)
  - `Medium`: border + text `muted` (#6B6660)
- Status indicator dots are 6px circles in the matching severity color
  with 2s pulse when "Live."

## Accessibility (non-negotiable)

- Every text/bg pair tested at WCAG AA (4.5:1) at body sizes, AAA
  (7:1) for body text on `bg`. Current palette passes.
- The italic Fraunces `accent` line at display size passes AAA on
  `bg` (#3D3D85 on #FAF8F3 = 8.7:1).
- Focus visible on all interactive elements: 2px `accent` outline,
  2px offset.
- Tabular numerals enforced via CSS, never via spacing hacks.
- Motion respects `prefers-reduced-motion: reduce` (disables ledger
  tick + entry fade).

## What this design system will NEVER ship

- Purple-violet gradient hero
- 3-column icon-in-circle feature grid
- Centered-everything narrative layout
- Drop shadows on cards or buttons
- Bubble-radius UI elements
- Inter or system-ui as primary display font
- Hero illustration / mascot character
- "Built for X / Designed for Y" stock marketing copy
- Sparkle / AI / magic-wand icons
- Glow on the CTA button
- Animated scroll narratives, parallax, sticky chrome
- Stock photography of "founders working"
- Toast notifications with check-mark icons in green circles

## Decisions Log

| Date | Decision | Rationale |
|---|---|---|
| 2026-05-02 | Initial design system created | Generated by /design-consultation. Visual research across stripe.com, resend.com, linear.app, sentry.io, checkly.com, churnkey.co. EUREKA: every peer is either dev-tools-monochrome or marketing-maximalist; Driftcheck's product is a forensic accounting deliverable, so editorial-statement is the differentiation. |
| 2026-05-02 | Fraunces serif for display (RISK 1) | Differentiates from Inter/Geist/Söhne sans-serif convergence in the SaaS-recovery + dev-tools space. Closest reference: Stripe Press. Reading-time premium without spending on production. |
| 2026-05-03 | Display serif swapped Fraunces → Source Serif 4 | First TSX-rendered iteration showed Fraunces' italic reading as a *different typeface* than its upright (Cooper-Black-y display italic vs. austere upright). Source Serif 4's italic harmonizes with the upright as the same family. Aligns better with the actual audit-document lineage (Pitchbook/Bloomberg financial reports use Source Serif). Italic-to-upright gap bumped from 0.04em to 0.22em so the italic close-out reads as a deliberate beat. |
| 2026-05-02 | Warm off-white `#FAF8F3` background (RISK 2) | Ties the website to the PDF artifact. Paper-leaning bg reduces reading fatigue vs `#FFFFFF`. One step from convention; reversible if QA shows users find it strange. |
| 2026-05-02 | Live ledger evidence panel in hero (RISK 3) | Product value prop made visible in the first viewport. No SaaS competitor does this; everyone shows screenshots or illustrations. We show actual product output. |
| 2026-05-02 | Indigo `#3D3D85` accent over Stripe's `#635BFF` | Stripe-adjacent without copying. Document-leaning (more clinical, less fintech-fun). Passes AAA on `#FAF8F3` at display size. |
| 2026-05-02 | Firebrick `#A12C2C` reserved for loss only | Loss is sober, not panicked. Bright red would feel pushy — explicitly contradicted by the user's "not too pushy" constraint. |
| 2026-05-30 | Sanctioned SVG data-viz on the results dashboard | User asked for charts + an elite loading screen on `/audits/[runId]`. Hand-rolled severity donut + detector bars (brand palette, no lib, reduced-motion-gated) + a staged-checklist/live-ticker loader. Scoped to the product results surface only; marketing stays chart-free. See "Sanctioned exception" under Layout. |
| 2026-06-03 | Landing declutter — indigo for actions only | Advisor feedback: page read as cluttered, "I don't know where to look," CTA not dominant (too many competing indigos). Indigo pulled off the eyebrow, nav-link hover, and the proof-bar numbers (now ink); the only indigo above the fold is the hero CTA + the one filled Monitor button. Proof bar trimmed 4→3 cells, hero/pricing copy cut, pricing CTAs promoted from faint mono labels to real buttons (2 outline + 1 filled). |
| 2026-06-03 | Hero leak estimator + count-up | Interactive worksheet (subscribers × avg plan × 12 × 5% → firebrick "$X/yr likely leaking") answers "how much can I save?" in the first viewport. The count-up is the only new landing motion; it is reduced-motion-gated (snaps to value), so "documents do not animate" still holds for motion-sensitive users. The looping scan demo was deliberately NOT shipped — the Motion section is unchanged. Leak rate centralised as `BILLING_LEAK_RATE` in `brand.ts`. |
| 2026-06-03 | Hero headline opsz fix | The hero `.dc-display` was stuck at `opsz 48` (section-h2 scale) while its italic accent line was `opsz 60` — so the two lines were different optical cuts of Source Serif 4 and read as disjointed ("something doesn't click"). Set the upright to `opsz 60` to match the accent (one cohesive display cut), size `clamp(40px,5vw,64px)`, line-height 1.06, tracking -0.021em. Note: capped at 64px (below the 72–80px ideal) because the italic close-out "You just don't see it." must stay on one line inside the 60/40 hero column. |
| 2026-06-03 | Estimator → audit-statement; doc-meta strip dropped | "Generic calculator box" felt un-elite. Re-rendered the hero estimator as a line from a forensic audit statement: mono-caps header with a fill-rule, dot-leader line items with inline-editable figures (`.dc-stmt-*`), a firebrick total band ruled in ink, and a bare "Sources · Stripe · Baremetrics · Paddle" line (references only — the prose disclosure was cut). It now rhymes with the live ledger panel opposite. Also removed the top doc-meta strip from the landing (user request) — the nav is now the top edge. |
| 2026-06   | Full removal of doc-meta strip | User request: the thin uppercase meta strip (BRAND | PAGE TITLE) above the sticky nav is removed from *all* pages for a cleaner, more elite top edge. Landing/signin never had it; audits, upgrade, demo, detectors, account, and error boundaries now start directly with the nav. |
| 2026-06-03 | Honest sourcing of the landing numbers | Source-verification sweep found NO published source for "5% of webhooks fail silently" — every "~20% of webhooks fail" stat online is fabricated/misattributed, and the only real measured figure is ~0.3% (Dodo Payments), ~16× below our claim. Fix: (a) the estimator's 5% is reframed as a CONSERVATIVE share-of-revenue modeling assumption (5% of ARR sits below the cited 3–9% billing-leak range), labeled as ours, with a "How we estimate this" disclosure citing Stripe / Baremetrics / Paddle; (b) the proof-bar "5%" cell is replaced with Stripe's own primary stat — "25% of lapsed subscriptions are purely payment failures" — linked to [stripe.com/blog/how-we-built-it-smart-retries]. Rule going forward: never present an unsourced rate as fact on marketing; cite a primary source or label it our estimate. |
| 2026-06-04 | Audit intake moved to a modal + rounded panel | The inline "§ 01 · Run your audit" landing section was removed; the intake form (`IntakeForm`) now lives in `<AuditModal>` (`src/app/audit-modal.tsx`), opened from the pricing cards with a `$12.99 / $20` tier toggle (key-only hides the CSV field; key+CSV makes it required). The Monitor card links to `/upgrade`. **Sanctioned radius exception (user-approved):** `.dc-modal` uses `border-radius: 14px` (vs the 0–2px rule) — the dialog reads as a window, not a document. Scoped to the modal panel only; inner controls keep their 2px radius. Do NOT flag this in QA. |
| 2026-06-04 | Estimator declutter + hero lede → mono (user request) | Hero felt cluttered. (a) Dropped the estimator's **dot-leaders** and the **header fill-rule** (`.dc-stmt__head-rule`, `.dc-stmt__leader` removed); rows are now label-left / mono-figure-right via `justify-content: space-between`. The audit-statement identity is preserved by the mono-caps header, right-aligned tabular figures, the ink-ruled firebrick total band, and the Sources citation (all kept — Sources stays per the 2026-06-03 honest-sourcing rule). This walks back the dot-leader motif from 2026-06-03 in favor of restraint. (b) The hero lede (`.dc-lede`, "Failed payments, expired cards…") switched from Geist Sans to **Geist Mono** to rhyme with the pricing foot-note ("Read-only Stripe key…"); size stepped down to clamp(14–15.5px) since mono runs larger/wider, column widened to 52ch. |
| 2026-06-10 | Marc Lou feedback round — one-sentence hero, "losing" not "leaking", Stripe mark, dashboard exhibit | Four changes from advisor feedback. (1) **Headline is ONE sentence**: "Your Stripe is losing money / *you just can't see.*" — the italic signature now *completes* the sentence instead of being a second one; indigo italic close-out unchanged. (2) **Diction rule:** marketing copy says "losing / lost money", not "leaking" — more direct. Swept the hero, estimator ("Likely losing"), pricing straps, FAQ, and audit-modal title; "leak" survives only in SEO strings (`BRAND_TAGLINE`, calculator URL — keyword value) and internal detector language. (3) **Stripe mark in the hero eyebrow** (and the exhibit chrome): the third-party logo keeps its native rounded square + `#635BFF` — a sanctioned exemption from the radius/palette rules, scoped to logo reproduction only. Footer colophon now says "not affiliated with Stripe". (4) **Stripe-dashboard exhibit** (`.dc-exhibit` / `.dc-shot`, between proof bar and how-it-works): a recreated Subscriptions screen framed as a **macOS browser window** — traffic-light dots, a centered `dashboard.stripe.com/subscriptions` URL pill, Stripe page head (mark + "Subscriptions" + Export / purple "+ New"), and filter tabs where "Past due 1" sits quietly (the dashboard knows; it doesn't say what it costs). Inside `.dc-shot` ONLY, system-ui type, Stripe badge colors, the purple button, and window radii are allowed — it depicts browser+Stripe UI, like a screenshot quoted in a report. ALL colors inside the shot are hardcoded light-mode: a screenshot is a fixed artifact and must not re-theme in dark mode. Our annotation layer is stitched INTO the table: a firebrick rule around the past-due row + a paper-bg mono firebrick "DRIFTCHECK · $297.00 uncollected…" band hanging beneath it. Static — documents do not animate. This does NOT replace the live ledger panel, which remains the hero's right column. |
| 2026-06-05 | Hero lede mono → Geist Sans (standfirst) — **supersedes the 2026-06-04 (b) mono experiment** | A 12-agent design study (web-researched elite editorial patterns + adversarial judge panel; winning variant 38/40, every sans-lede variant 37–38 at 10/10 design-compliance, keep-mono 27) confirmed the user's suspicion: a 28-word prose paragraph in Geist Mono under the Source Serif 4 opsz-60 display read as terminal output — the one un-editorial element above the fold. The "rhyme with the pricing foot-note" rationale inverted the type system's own logic (mono = NUMBERS/DATA/IDs; sans = "body everywhere headlines aren't"). Fix: `.dc-lede` → Geist Sans at the `lede` token (`clamp(17px,1.4vw,19px)`, restoring the headline→deck size step), `line-height` 1.5→1.6 (standfirst air), `margin-top` 24→32px (a beat after the italic close), closer weight 500→**600** (the value pop sans gives that mono's flat axis couldn't). Mono reclaimed for data only (eyebrow, LIVE, estimator $, the meta line). Emphasis is **value, not color** — muted body, one near-black closer; no indigo/firebrick added to the deck. Closer kept whole (`.dc-lede strong { white-space: nowrap }`) so "We surface every one." stamps its own line rather than orphaning "every one." `max-width` 52→60ch (the hero column ~625px binds on desktop; 60ch caps the stacked layout). Headline + indigo italic accent **untouched**. Copy: italic accent "You just don't see it." → **"You just can't see it."** — flips the frame from negligence to structural invisibility (the product wedge; matches "never show up in your MRR"). User approved variant 02 on 2026-06-05. |
| 2026-06-14 | Stripe mark updated to Stripe's 2024 rebrand | The hero eyebrow's Stripe logo was the retired "S" glyph on `#635BFF`. Replaced with Stripe's current mark — a `#533AFD` squircle (rx 12.5%) + white tilted-card glyph (`M120 392L392 334.317V120L120 178.357V392Z`) — copied verbatim from stripe.com's live `favicon.svg`. The third-party-logo exemption now covers `#533AFD` + the card glyph (was `#635BFF` + "S"). Mark lives only in the hero eyebrow ("Deep Stripe audit"); it is NOT used as a per-section decorative motif (a repeating third-party logo would over-use the trademark, imply affiliation despite the footer's "not affiliated with Stripe", and break the editorial no-decorative-icons rule). |
