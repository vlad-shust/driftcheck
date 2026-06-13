// src/lib/email/otp-code.tsx
//
// react-email template for the passwordless sign-in code. Same DESIGN.md tokens
// as trial-welcome / subscription-active. The code is rendered large in mono —
// deliberately NOT a clickable link, so corporate email scanners can't consume
// it by pre-fetching (the reason OTP was chosen over magic-links).

import {
  Body,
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

export interface OtpCodeEmailProps {
  code: string;
}

export function OtpCodeEmail(props: OtpCodeEmailProps): React.ReactNode {
  return (
    <Html lang="en">
      <Head />
      <Preview>Your {BRAND_NAME} sign-in code (expires in 10 minutes).</Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={wordmarkSection}>
            <EmailWordmark textStyle={wordmarkText} />
          </Section>

          <Section style={cardSection}>
            <Heading as="h1" style={headlineStyle}>
              Your sign-in code
            </Heading>

            <Section>
              <Text style={paragraphStyle}>
                Enter this code to sign in to {BRAND_NAME}. It expires in{" "}
                <strong>10 minutes</strong> and can be used once.
              </Text>
            </Section>

            <Section style={codeSection}>
              <Text style={codeText}>{props.code}</Text>
            </Section>

            <Hr style={hrStyle} />

            <Section>
              <Text style={footerText}>
                Didn&rsquo;t request this? You can safely ignore this email — no
                one can sign in without the code above.
              </Text>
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

const cardSection = {
  backgroundColor: DC_BG,
  border: `1px solid ${DC_HAIRLINE}`,
  borderRadius: "2px",
  padding: "32px 28px",
  margin: "0",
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

const codeSection = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  borderBottom: `1px solid ${DC_HAIRLINE}`,
  padding: "20px 0",
  margin: "16px 0 4px 0",
  textAlign: "center" as const,
} as const;

const codeText = {
  margin: 0,
  fontFamily: MONO_STACK,
  fontSize: "34px",
  fontWeight: 600,
  letterSpacing: "0.32em",
  color: DC_TEXT,
  // Pad-right offsets the trailing letter-spacing so the digits read centered.
  paddingLeft: "0.32em",
} as const;

const hrStyle = {
  border: "none",
  borderTop: `1px solid ${DC_HAIRLINE}`,
  margin: "24px 0 16px 0",
} as const;

const footerText = {
  margin: "0 0 8px 0",
  color: DC_FAINT,
  fontSize: "11px",
  lineHeight: "1.6",
  fontFamily: MONO_STACK,
} as const;

const footerLink = {
  color: DC_MUTED,
  textDecoration: "underline",
} as const;
