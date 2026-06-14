// src/lib/email/subscription-active.tsx
//
// react-email template fired when the subscription transitions to `active` —
// most commonly trialing→active after the user adds a card, but also
// past_due→active when a card retry succeeds. Affirmative, factual,
// minimalist. Same design tokens as audit-ready + trial-welcome.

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
import { BRAND_NAME, DETECTOR_COUNT_WORD, SUPPORT_EMAIL } from "@/lib/brand";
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

export interface SubscriptionActiveEmailProps {
  /**
   * Next bill date — from Stripe's `current_period_end`. NOT the first charge:
   * this email fires on the trial→active (or past_due→active) transition, by
   * which point the first charge has already occurred, so the forward-looking
   * date to show is the next renewal.
   */
  nextBillAt: Date | null;
  /** Absolute URL to /account. Manage Billing is one click from there. */
  accountUrl: string;
}

export function SubscriptionActiveEmail(
  props: SubscriptionActiveEmailProps,
): React.ReactNode {
  const nextBillLabel = props.nextBillAt
    ? formatDate(props.nextBillAt)
    : "next billing cycle";
  return (
    <Html lang="en">
      <Head />
      <Preview>
        You&rsquo;re subscribed to {BRAND_NAME} Monitor. Next bill {nextBillLabel}.
      </Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={wordmarkSection}>
            <EmailWordmark textStyle={wordmarkText} />
          </Section>

          <Section style={cardSection}>
            <Heading as="h1" style={headlineStyle}>
              You&rsquo;re subscribed.
            </Heading>

            <Section>
              <Text style={paragraphStyle}>
                Card on file. The monitor keeps running nightly at{" "}
                <strong>06:00 UTC</strong> — same {DETECTOR_COUNT_WORD} detectors, same logic
                as your audit. Digest emails only when new drift appears.
              </Text>
            </Section>

            <Section style={factsSection}>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Next bill</Column>
                <Column style={factsValueCol}>{nextBillLabel}</Column>
              </Row>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Price</Column>
                <Column style={factsValueCol}>$29 / month</Column>
              </Row>
              <Row style={factsRow}>
                <Column style={factsLabelCol}>Cancel</Column>
                <Column style={factsValueCol}>Any time, via the portal</Column>
              </Row>
            </Section>

            <Section style={ctaWrap}>
              <Button href={props.accountUrl} style={ctaButton}>
                Open your dashboard &rarr;
              </Button>
            </Section>

            <Section style={methodSection}>
              <Text style={methodText}>
                <strong>Update card, view invoices, or cancel</strong> from the
                Stripe Customer Portal — one click from your dashboard.
              </Text>
            </Section>

            <Hr style={hrStyle} />

            <Section>
              <Text style={footerText}>
                Reply to{" "}
                <Link href={`mailto:${SUPPORT_EMAIL}`} style={footerLink}>
                  {SUPPORT_EMAIL}
                </Link>{" "}
                if anything looks off.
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

// Table-based two-column row — flexbox is stripped by Gmail/Outlook, which
// collapsed the label into the value ("NEXT BILLJul 3"). A fixed-width label
// column keeps a real gap and aligns every value on one vertical line.
const factsRow = {
  width: "100%",
} as const;

const factsLabelCol = {
  width: "132px",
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
