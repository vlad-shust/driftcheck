// src/lib/email/trial-welcome.tsx
//
// react-email template fired by `handleCheckoutCompleted` the moment a user
// completes Stripe Checkout. Confirms the trial is live, sets expectation
// for the first nightly scan, and surfaces the dashboard + portal links.
//
// Design tokens mirror audit-ready.tsx so the two emails feel like the same
// product. Single hairline accent, calm copy, one primary CTA + one ghost
// secondary CTA. No celebration confetti — matches the editorial brand.

import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from "@react-email/components";
import { BRAND_NAME, SUPPORT_EMAIL } from "@/lib/brand";
import { EmailWordmark } from "./email-wordmark";

const DC_BG = "#FAF8F3";
const DC_PAGE = "#EFEAE0";
const DC_TEXT = "#2D2A26";
const DC_MUTED = "#6B6660";
const DC_FAINT = "#9C968E";
const DC_HAIRLINE = "#D4CFC5";
const DC_ACCENT = "#3D3D85";

const FONT_STACK =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO_STACK =
  "'Geist Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

export interface TrialWelcomeEmailProps {
  trialEndsAt: Date;
  /** Absolute URL to /account on the deployed origin. The page itself exposes
   *  "Manage billing" — keeping a single email CTA so the next action is
   *  unambiguous. */
  accountUrl: string;
}

export function TrialWelcomeEmail(
  props: TrialWelcomeEmailProps,
): React.ReactNode {
  const trialEndsLabel = formatDate(props.trialEndsAt);
  return (
    <Html lang="en">
      <Head />
      <Preview>
        Your {BRAND_NAME} Monitor trial is live. Next scan tomorrow at 06:00 UTC.
      </Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={wordmarkSection}>
            <EmailWordmark textStyle={wordmarkText} />
          </Section>

          <Section style={cardSection}>
            <Heading as="h1" style={headlineStyle}>
              Your trial is live.
            </Heading>

            <Section>
              <Text style={paragraphStyle}>
                The monitor will run its first nightly scan tomorrow at{" "}
                <strong>06:00 UTC</strong>. If anything new shows up since your
                audit, a digest lands in this inbox. If nothing changed, you
                won&rsquo;t hear from us — that&rsquo;s the point.
              </Text>
            </Section>

            <Section style={factsSection}>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Trial ends</Column>
                <Column style={factsValueCol}>{trialEndsLabel}</Column>
              </Row>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Price after trial</Column>
                <Column style={factsValueCol}>$29 / month</Column>
              </Row>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Card required to start</Column>
                <Column style={factsValueCol}>No</Column>
              </Row>
            </Section>

            <Section style={ctaWrap}>
              <Button href={props.accountUrl} style={ctaButton}>
                Open your dashboard &rarr;
              </Button>
            </Section>

            <Section style={methodSection}>
              <Text style={methodText}>
                <strong>What happens next.</strong> On day {14} we&rsquo;ll
                prompt for a card via the Stripe Customer Portal — accessible
                from your dashboard. Cancel any time from the portal — no email
                loops, no retention friction.
              </Text>
            </Section>

            <Hr style={hrStyle} />

            <Section>
              <Text style={footerText}>
                Reply to{" "}
                <Link href={`mailto:${SUPPORT_EMAIL}`} style={footerLink}>
                  {SUPPORT_EMAIL}
                </Link>{" "}
                with anything that looks wrong.
              </Text>
              <Text style={footerText}>
                One-time confirmation. The morning digest is the only recurring
                email; it stays silent unless drift shows up.
              </Text>
            </Section>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
function formatDate(d: Date): string {
  return DATE_FMT.format(d);
}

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

const paragraphStyle = {
  margin: "0 0 14px 0",
  color: DC_TEXT,
  fontSize: "15px",
  lineHeight: "1.55",
} as const;

const factsSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  borderBottom: `1px solid ${DC_HAIRLINE}`,
  padding: "12px 0",
  margin: "16px 0 4px 0",
} as const;

// Table-based two-column row — Gmail/Outlook strip flexbox, which collapsed the
// label into the value. Fixed-width label column keeps the gap and aligns every
// value on one line (each <Row> is its own table, so width must be explicit for
// cross-row alignment; 210px clears the longest label "Card required to start").
const factsRow = {
  width: "100%",
} as const;

const factsLabelCol = {
  width: "210px",
  whiteSpace: "nowrap" as const,
  verticalAlign: "top" as const,
  padding: "3px 0",
  fontFamily: MONO_STACK,
  fontSize: "13px",
  color: DC_MUTED,
  textTransform: "uppercase" as const,
  letterSpacing: "0.08em",
} as const;

const factsValueCol = {
  verticalAlign: "top" as const,
  padding: "3px 0",
  fontFamily: MONO_STACK,
  fontSize: "13px",
  color: DC_TEXT,
  fontVariantNumeric: "tabular-nums" as const,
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

const methodSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  paddingTop: "16px",
  marginTop: "20px",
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
