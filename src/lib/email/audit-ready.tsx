// src/lib/email/audit-ready.tsx
//
// react-email component for the audit-ready notification. Single source of
// truth for HTML + plain-text — `render(component, { plainText })` toggles
// between the two so the wire formats can never drift.
//
// Three variants driven by the `variant` prop, mapped at the orchestrator
// boundary (see `pickVariant` in render.ts) from RunScanResult:
//   - happy:   findings > 0, no partial-errors. The lead-magnet hero.
//   - partial: same as happy + an amber warn block. Fewer findings but the
//              email is honest about which inputs degraded.
//   - zero:    findings === 0. Reframes "nothing to flag" as a baseline
//              and seeds the $29/mo monitor pitch (drift shows up later).
//
// Design tokens mirror DESIGN.md so the email and the live site feel like
// the same product: warm off-white #FAF8F3 paper bg, single indigo #3D3D85
// accent, firebrick #A12C2C reserved for loss, Geist Sans body, Geist Mono
// for every dollar amount, 1px hairlines instead of shadows, 0–2px radii.
// 600px container, mobile-stacking via @react-email component defaults.

import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { BRAND_NAME, SUPPORT_EMAIL } from "@/lib/brand";
import { formatDollars } from "@/lib/util/format-dollars";

// DC tokens — DESIGN.md §Color (Light)
const DC_BG = "#FAF8F3";
// One step darker than DC_BG, used as the page background behind the card so
// the cream content surface visibly separates from the frame. Only used in
// this email — the rest of the product treats DC_BG as the page color.
const DC_PAGE = "#EFEAE0";
const DC_TEXT = "#2D2A26";
const DC_MUTED = "#6B6660";
const DC_FAINT = "#9C968E";
const DC_HAIRLINE = "#D4CFC5";
const DC_ACCENT = "#3D3D85";
const DC_CRITICAL = "#A12C2C";

const FONT_STACK =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO_STACK =
  "'Geist Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

export type AuditReadyVariant = "happy" | "partial" | "zero";

export interface AuditReadyEmailProps {
  variant: AuditReadyVariant;
  findingsCount: number;
  totalLeakageCents: number;
  pdfDownloadUrl: string;
  /** Last 4 of the audited Stripe acct, surfaced in the footer for trust. */
  stripeAccountIdLast4: string;
  /** Deep-link target for the secondary "Start the trial" CTA. Built
   *  upstream via `buildUpgradeUrl({ email, auditRunId })`. */
  upgradeUrl: string;
}

export function AuditReadyEmail(props: AuditReadyEmailProps): React.ReactNode {
  const { variant } = props;
  const headline = pickHeadline(props);
  const heroCaveat = pickHeroCaveat(props);
  const dollars = formatDollars(props.totalLeakageCents);

  return (
    <Html lang="en">
      <Head />
      <Preview>{pickPreview(props)}</Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={wordmarkSection}>
            <Text style={wordmarkText}>{BRAND_NAME}</Text>
          </Section>

          <Section style={cardSection}>
            <Heading as="h1" style={headlineStyle}>
              {headline}
            </Heading>

            {variant === "partial" ? (
              <Section style={warnSection}>
                <Text style={warnText}>
                  <strong>Heads up.</strong> One or more inputs failed mid-scan.
                  Webhook-delivery findings ran; some other checks skipped. The
                  cover page of the PDF lists exactly which.
                </Text>
              </Section>
            ) : null}

            <Section style={heroSection}>
              <Text style={heroLabel}>Estimated leakage · last 90 days</Text>
              <Text style={heroValue}>{dollars}</Text>
              <Text style={heroCaveatStyle}>{heroCaveat}</Text>
            </Section>

            <BodyCopy {...props} />

            <Section style={ctaWrap}>
              <Button href={props.pdfDownloadUrl} style={ctaButton}>
                {variant === "zero"
                  ? "Download your clean-scan PDF"
                  : "Download your audit (PDF)"}
              </Button>
              <Text style={expiryText}>
                {variant === "zero"
                  ? "Link expires in 7 days. Worth saving as a baseline."
                  : "Link expires in 7 days. Save the PDF locally if you want to keep it."}
              </Text>
            </Section>

            <Methodology variant={variant} />

            <UpgradeCta variant={variant} upgradeUrl={props.upgradeUrl} />

            <Hr style={hrStyle} />

            <Section>
              <Text style={footerText}>
                {props.stripeAccountIdLast4 && props.stripeAccountIdLast4 !== "????"
                  ? `Audit for acct ****${props.stripeAccountIdLast4}.`
                  : "Audit for your Stripe account."}
              </Text>
              <Text style={footerText}>
                Reply to{" "}
                <Link href={`mailto:${SUPPORT_EMAIL}`} style={footerLink}>
                  {SUPPORT_EMAIL}
                </Link>{" "}
                with anything that looks wrong.
              </Text>
              <Text style={footerText}>One-time send. No drip, no follow-ups.</Text>
            </Section>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

// ─── Variant-specific copy ────────────────────────────────────────────────

function BodyCopy(props: AuditReadyEmailProps): React.ReactNode {
  if (props.variant === "zero") {
    return (
      <Section>
        <Text style={paragraphStyle}>
          All seven checks ran clean. That&rsquo;s good — but worth re-running
          monthly. Drift tends to show up after pricing changes, webhook
          endpoint moves, or migration cleanups.
        </Text>
      </Section>
    );
  }
  if (props.variant === "partial") {
    return (
      <Section>
        <Text style={paragraphStyle}>
          We found{" "}
          <strong>
            {props.findingsCount}{" "}
            {props.findingsCount === 1 ? "thing" : "things"} worth looking at
          </strong>{" "}
          in the parts that did run.
        </Text>
      </Section>
    );
  }
  // happy
  return (
    <Section>
      <Text style={paragraphStyle}>
        We found{" "}
        <strong>
          {props.findingsCount}{" "}
          {props.findingsCount === 1 ? "thing" : "things"} worth looking at
        </strong>
        . The top 5 we&rsquo;d fix first are on page 2 of the PDF; the full list
        is on page 6.
      </Text>
    </Section>
  );
}

function Methodology({ variant }: { variant: AuditReadyVariant }): React.ReactNode {
  if (variant === "zero") {
    return (
      <Section style={methodSection}>
        <Text style={methodText}>
          <strong>Worth re-running monthly.</strong> Drift tends to show up
          after pricing changes, webhook endpoint moves, or migration
          cleanups. If you&rsquo;d rather not babysit it, the continuous
          monitor below catches the next one automatically.
        </Text>
      </Section>
    );
  }
  if (variant === "partial") {
    return (
      <Section style={methodSection}>
        <Text style={methodText}>
          <strong>What&rsquo;s next.</strong> If a transient Stripe outage
          caused this, re-run the audit. If it keeps failing, reply to this
          email and we&rsquo;ll look at it together.
        </Text>
      </Section>
    );
  }
  return (
    <Section style={methodSection}>
      <Text style={methodText}>
        <strong>How we got the numbers.</strong> We compared 90 days of Stripe
        activity (events, subscriptions, invoices, webhook endpoints) against
        the app-DB CSV you uploaded. Findings cover seven kinds of drift —
        webhook delivery, customer existence, plan drift, trial &amp;
        period-end drift, dunning, subscription state, silent webhooks. Numbers
        are directional, not accounting-precise.
      </Text>
    </Section>
  );
}

// Spec 7: secondary CTA for the $29/mo monitor. Sits below the
// Methodology block and above the footer. Distinct copy per variant —
// "zero" leans into "be alerted when it shows up later"; "happy" /
// "partial" lean into "catch the next one before it costs you". The
// button is intentionally ghost-styled (border + accent text, no fill)
// so it doesn't compete with the primary "Download your audit" PDF CTA.
function UpgradeCta({
  variant,
  upgradeUrl,
}: {
  variant: AuditReadyVariant;
  upgradeUrl: string;
}): React.ReactNode {
  const copy =
    variant === "zero"
      ? "Want to be alerted the moment drift appears? The $29/mo monitor scans nightly. 14-day free trial — no card required."
      : "Catch the next one before it costs you. $29/mo monitor, 14-day free trial, no card required.";
  const buttonLabel =
    variant === "zero" ? "Start the monitor" : "Start the trial";
  return (
    <Section style={upgradeSection}>
      <Text style={upgradeCopy}>{copy}</Text>
      <Button href={upgradeUrl} style={upgradeButton}>
        {buttonLabel} &rarr;
      </Button>
    </Section>
  );
}

function pickHeadline(props: AuditReadyEmailProps): string {
  switch (props.variant) {
    case "happy":
      return "Your audit is ready.";
    case "partial":
      return "Your audit ran, but light.";
    case "zero":
      return "Nothing to flag.";
  }
}

function pickHeroCaveat(props: AuditReadyEmailProps): string {
  switch (props.variant) {
    case "happy":
      return "Directional, severity-weighted. Methodology in PDF.";
    case "partial":
      return "Partial scan — actual number is likely higher.";
    case "zero":
      return "Either a tight integration or a light scan window.";
  }
}

function pickPreview(props: AuditReadyEmailProps): string {
  switch (props.variant) {
    case "happy":
      return `${props.findingsCount} findings, ${formatDollars(props.totalLeakageCents)} estimated leakage.`;
    case "partial":
      return `${props.findingsCount} findings — partial scan, actual number likely higher.`;
    case "zero":
      return "All seven checks ran clean. Worth saving as a baseline.";
  }
}

// ─── Style tokens ─────────────────────────────────────────────────────────

const bodyStyle = {
  margin: 0,
  padding: 0,
  backgroundColor: DC_PAGE,
  fontFamily: FONT_STACK,
  color: DC_TEXT,
  fontSize: "15px",
  lineHeight: "1.55",
} as const;

const containerStyle = {
  maxWidth: "600px",
  margin: "0 auto",
  padding: "24px 16px",
  backgroundColor: DC_PAGE,
} as const;

// Card wrapping the main content (headline through footer) so the cream
// surface separates from the darker page bg. Hairline + 2px radius keep the
// editorial-statement aesthetic — no shadows, no rounded corners > 2px.
const cardSection = {
  backgroundColor: DC_BG,
  border: `1px solid ${DC_HAIRLINE}`,
  borderRadius: "2px",
  padding: "32px 28px",
  margin: "0",
} as const;

const wordmarkSection = {
  paddingBottom: "24px",
  borderBottom: `1px solid ${DC_HAIRLINE}`,
  marginBottom: "24px",
} as const;

const wordmarkText = {
  margin: 0,
  color: DC_ACCENT,
  fontWeight: 600,
  fontSize: "14px",
  letterSpacing: "0.02em",
  fontFamily: MONO_STACK,
  textTransform: "uppercase" as const,
} as const;

const headlineStyle = {
  fontSize: "26px",
  fontWeight: 500,
  letterSpacing: "-0.01em",
  margin: "0 0 16px 0",
  color: DC_TEXT,
} as const;

const warnSection = {
  borderTop: `1px solid ${DC_ACCENT}`,
  borderBottom: `1px solid ${DC_ACCENT}`,
  borderLeft: 0,
  borderRight: 0,
  padding: "12px 0",
  margin: "0 0 16px 0",
} as const;

const warnText = {
  margin: 0,
  color: DC_TEXT,
  fontSize: "13px",
  lineHeight: "1.55",
} as const;

const heroSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  borderBottom: `1px solid ${DC_HAIRLINE}`,
  padding: "24px 0",
  margin: "0 0 20px 0",
  textAlign: "center" as const,
} as const;

const heroLabel = {
  margin: 0,
  color: DC_MUTED,
  fontSize: "11px",
  textTransform: "uppercase" as const,
  letterSpacing: "0.1em",
  fontWeight: 500,
  fontFamily: MONO_STACK,
} as const;

const heroValue = {
  margin: "10px 0 6px 0",
  color: DC_CRITICAL,
  fontSize: "42px",
  fontWeight: 500,
  letterSpacing: "-0.02em",
  lineHeight: "1",
  fontFamily: MONO_STACK,
  fontVariantNumeric: "tabular-nums" as const,
} as const;

const heroCaveatStyle = {
  margin: 0,
  color: DC_FAINT,
  fontSize: "12px",
} as const;

const paragraphStyle = {
  margin: "0 0 14px 0",
  color: DC_TEXT,
  fontSize: "15px",
  lineHeight: "1.55",
} as const;

const ctaWrap = {
  margin: "24px 0 12px 0",
  textAlign: "center" as const,
} as const;

const ctaButton = {
  display: "inline-block",
  backgroundColor: DC_ACCENT,
  color: DC_BG,
  textDecoration: "none",
  padding: "12px 22px",
  borderRadius: "2px",
  fontWeight: 500,
  fontSize: "15px",
  letterSpacing: "0.01em",
} as const;

const expiryText = {
  margin: "8px 0 0 0",
  fontSize: "13px",
  color: DC_FAINT,
  textAlign: "center" as const,
} as const;

const methodSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  paddingTop: "16px",
  marginTop: "24px",
} as const;

const upgradeSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  paddingTop: "20px",
  marginTop: "20px",
} as const;

const upgradeCopy = {
  margin: "0 0 12px 0",
  fontSize: "14px",
  lineHeight: "1.55",
  color: DC_TEXT,
} as const;

const upgradeButton = {
  display: "inline-block",
  backgroundColor: "transparent",
  color: DC_ACCENT,
  textDecoration: "none",
  padding: "10px 18px",
  borderRadius: "2px",
  border: `1px solid ${DC_ACCENT}`,
  fontWeight: 500,
  fontSize: "14px",
  letterSpacing: "0.01em",
} as const;

const methodText = {
  margin: 0,
  fontSize: "12px",
  color: DC_FAINT,
  lineHeight: "1.6",
} as const;

const hrStyle = {
  border: "none",
  borderTop: `1px solid ${DC_HAIRLINE}`,
  margin: "24px 0 16px 0",
} as const;

const footerText = {
  margin: "0 0 4px 0",
  color: DC_FAINT,
  fontSize: "11px",
  lineHeight: "1.6",
  fontFamily: MONO_STACK,
} as const;

const footerLink = {
  color: DC_MUTED,
  textDecoration: "underline",
} as const;
