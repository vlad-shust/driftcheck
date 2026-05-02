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
// Design tokens mirror src/lib/pdf/audit-report.tsx so the email and PDF
// feel like the same product (#1E3A8A navy, Inter stack, hero tile, slate
// border palette). 600px container, mobile-stacking via @react-email
// component defaults.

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
import {
  BRAND_NAME,
  BRAND_URL,
  SUPPORT_EMAIL,
} from "@/lib/brand";
import { formatDollars } from "@/lib/util/format-dollars";

const BRAND_COLOR = "#1E3A8A";
const TEXT_PRIMARY = "#0f172a";
const TEXT_MUTED = "#475569";
const TEXT_FAINT = "#64748b";
const HERO_BG = "#f8fafc";
const HERO_BORDER = "#e2e8f0";
const WARN_BG = "#fffbeb";
const WARN_BORDER = "#fde68a";
const WARN_FG = "#78350f";

const FONT_STACK =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export type AuditReadyVariant = "happy" | "partial" | "zero";

export interface AuditReadyEmailProps {
  variant: AuditReadyVariant;
  findingsCount: number;
  totalLeakageCents: number;
  pdfDownloadUrl: string;
  /** Last 4 of the audited Stripe acct, surfaced in the footer for trust. */
  stripeAccountIdLast4: string;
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

          <Hr style={hrStyle} />

          <Section>
            <Text style={footerText}>
              Audit for acct ****{props.stripeAccountIdLast4}.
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
          <strong>Don&rsquo;t want to babysit it?</strong> The continuous
          monitor runs the same checks nightly and Slacks you when a finding
          shows up. <Link href={`${BRAND_URL}/monitor`} style={methodLink}>$29/mo</Link>.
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
  backgroundColor: "#ffffff",
  fontFamily: FONT_STACK,
  color: TEXT_PRIMARY,
  fontSize: "15px",
  lineHeight: "1.55",
} as const;

const containerStyle = {
  maxWidth: "600px",
  margin: "0 auto",
  padding: "32px 24px",
  backgroundColor: "#ffffff",
} as const;

const wordmarkSection = {
  paddingBottom: "24px",
} as const;

const wordmarkText = {
  margin: 0,
  color: BRAND_COLOR,
  fontWeight: 600,
  fontSize: "14px",
  letterSpacing: "0.02em",
} as const;

const headlineStyle = {
  fontSize: "26px",
  fontWeight: 600,
  letterSpacing: "-0.01em",
  margin: "0 0 16px 0",
  color: TEXT_PRIMARY,
} as const;

const warnSection = {
  backgroundColor: WARN_BG,
  border: `1px solid ${WARN_BORDER}`,
  borderRadius: "4px",
  padding: "10px 12px",
  margin: "0 0 16px 0",
} as const;

const warnText = {
  margin: 0,
  color: WARN_FG,
  fontSize: "13px",
  lineHeight: "1.55",
} as const;

const heroSection = {
  backgroundColor: HERO_BG,
  border: `1px solid ${HERO_BORDER}`,
  borderRadius: "6px",
  padding: "24px",
  margin: "0 0 20px 0",
  textAlign: "center" as const,
};

const heroLabel = {
  margin: 0,
  color: TEXT_MUTED,
  fontSize: "11px",
  textTransform: "uppercase" as const,
  letterSpacing: "0.08em",
  fontWeight: 600,
};

const heroValue = {
  margin: "8px 0 6px 0",
  color: BRAND_COLOR,
  fontSize: "42px",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: "1",
} as const;

const heroCaveatStyle = {
  margin: 0,
  color: TEXT_FAINT,
  fontSize: "12px",
} as const;

const paragraphStyle = {
  margin: "0 0 14px 0",
  color: TEXT_PRIMARY,
  fontSize: "15px",
  lineHeight: "1.55",
} as const;

const ctaWrap = {
  margin: "24px 0 12px 0",
} as const;

const ctaButton = {
  display: "inline-block",
  backgroundColor: BRAND_COLOR,
  color: "#ffffff",
  textDecoration: "none",
  padding: "12px 22px",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "15px",
  letterSpacing: "0.01em",
} as const;

const expiryText = {
  margin: "8px 0 0 0",
  fontSize: "13px",
  color: TEXT_FAINT,
} as const;

const methodSection = {
  borderTop: `1px solid ${HERO_BORDER}`,
  paddingTop: "16px",
  marginTop: "24px",
} as const;

const methodText = {
  margin: 0,
  fontSize: "12px",
  color: TEXT_FAINT,
  lineHeight: "1.6",
} as const;

const methodLink = {
  color: BRAND_COLOR,
  textDecoration: "underline",
} as const;

const hrStyle = {
  border: "none",
  borderTop: `1px solid ${HERO_BORDER}`,
  margin: "24px 0 16px 0",
} as const;

const footerText = {
  margin: "0 0 4px 0",
  color: TEXT_FAINT,
  fontSize: "11px",
  lineHeight: "1.6",
} as const;

const footerLink = {
  color: TEXT_MUTED,
  textDecoration: "underline",
} as const;
