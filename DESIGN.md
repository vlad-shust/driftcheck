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
| `caption` | 12px | Footer-note, doc-meta strip |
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
  rows, tabular numeric tables, doc-meta strips at top of pages,
  small-caps section eyebrows.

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

- **Marketing landing (`/`):** doc-meta strip → hero (split) → proof bar
  (4 hairline-divided cells) → intake form section → FAQ → footer note.
- **Audit results (`/audits/[runId]`):** doc-meta strip with run ID +
  date + 90d window → display-size summary line ("12 findings ·
  $9,313.00 total directional impact") → ghost button "Download PDF" →
  full audit table (severity pill · type · stripe object · app user ·
  age · impact). Table style: hairline rows, monospace IDs,
  tabular-nums amounts, firebrick on impact column.
- **Expired (`/audits/expired`):** same chrome, single centered
  display-size sentence, single ghost button.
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
