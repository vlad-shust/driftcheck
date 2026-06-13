// src/lib/email/monitor-digest.tsx
//
// react-email component for the nightly monitor digest. Sibling of
// `audit-ready.tsx` — same DESIGN.md tokens, same single-column layout —
// but operational rather than lead-magnet voice. No PDF link, no big
// number hero; this is the "we checked, here's what's new" email.
//
// Three variants driven by `variant`:
//   - critical    — new findings include at least one `critical` severity
//   - standard    — new findings, no critical
//   - clean_first — first scan for this workspace AND no new findings
//                   (proves the monitor is alive)

import {
  Body,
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
import { ACCOUNT_URL, SUPPORT_EMAIL } from "@/lib/brand";
import { EmailWordmark } from "./email-wordmark";
import type { DriftCategory, DriftSeverity } from "@/lib/types/brand";

// DC tokens — mirror audit-ready.tsx so the two emails feel like one product.
const DC_BG = "#FAF8F3";
const DC_PAGE = "#EFEAE0";
const DC_TEXT = "#2D2A26";
const DC_MUTED = "#6B6660";
const DC_HAIRLINE = "#D4CFC5";
const DC_ACCENT = "#3D3D85";
const DC_CRITICAL = "#A12C2C";

const FONT_STACK =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO_STACK =
  "'Geist Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

export type MonitorDigestVariant = "critical" | "standard" | "clean_first";

export interface MonitorDigestFinding {
  category: DriftCategory;
  severity: DriftSeverity;
}

export interface MonitorDigestEmailProps {
  variant: MonitorDigestVariant;
  newFindings: MonitorDigestFinding[];
  scanAt: Date;
  stripeAccountIdLast4: string;
}

const CATEGORY_LABEL: Record<DriftCategory, string> = {
  D1: "Silent webhook failure",
  D2: "Webhook delivery failure",
  D3: "Subscription state mismatch",
  D4: "Plan / price drift",
  D5: "Ghost customer",
  D6: "Dunning / failed payment",
  D7: "Trial / period-end drift",
  D8: "Expired coupon still applied",
  D9: "Card expiring soon",
  D10: "Uncollected subscription",
};

const SEVERITY_LABEL: Record<DriftSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

const SEVERITY_RANK: Record<DriftSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function MonitorDigestEmail(
  props: MonitorDigestEmailProps,
): React.ReactNode {
  const { variant, newFindings, scanAt, stripeAccountIdLast4 } = props;
  const sorted = [...newFindings].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  );
  const top = sorted.slice(0, 5);
  const remaining = sorted.length - top.length;
  const criticalCount = newFindings.filter((f) => f.severity === "critical").length;

  return (
    <Html lang="en">
      <Head />
      <Preview>{pickPreview(variant, newFindings.length, criticalCount)}</Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={wordmarkSection}>
            <EmailWordmark textStyle={wordmarkText} />
            <Text style={metaText}>Nightly monitor · {formatDate(scanAt)}</Text>
          </Section>

          <Section style={headlineSection}>
            <Heading
              as="h1"
              style={{
                ...headlineStyle,
                color: variant === "critical" ? DC_CRITICAL : DC_TEXT,
              }}
            >
              {pickHeadline(variant, newFindings.length, criticalCount)}
            </Heading>
            <Text style={subheadStyle}>
              {pickSubhead(variant, stripeAccountIdLast4)}
            </Text>
          </Section>

          {top.length > 0 ? (
            <>
              <Hr style={hrStyle} />
              <Section style={listSection}>
                {top.map((f, i) => (
                  <Row key={`${f.category}-${i}`} style={listRow}>
                    <Column style={listSeverity(f.severity)}>
                      {SEVERITY_LABEL[f.severity]}
                    </Column>
                    <Column style={listCategory}>
                      {CATEGORY_LABEL[f.category]}
                    </Column>
                  </Row>
                ))}
                {remaining > 0 ? (
                  <Text style={listMoreText}>
                    + {remaining} more in your dashboard.
                  </Text>
                ) : null}
              </Section>
            </>
          ) : null}

          <Hr style={hrStyle} />

          <Section style={ctaSection}>
            <Link href={ACCOUNT_URL} style={ctaLinkStyle}>
              Open dashboard →
            </Link>
            <Text style={ctaFootnote}>
              {ACCOUNT_URL.replace(/^https?:\/\//, "")}
            </Text>
          </Section>

          <Hr style={hrStyle} />

          <Section style={footerSection}>
            <Text style={footerText}>
              Audited Stripe account: <span style={monoSpan}>acct_…{stripeAccountIdLast4}</span>
            </Text>
            <Text style={footerText}>
              Reply to this email if anything looks off — we read every one.
              Support: <Link href={`mailto:${SUPPORT_EMAIL}`} style={inlineLink}>{SUPPORT_EMAIL}</Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

function pickHeadline(
  variant: MonitorDigestVariant,
  newCount: number,
  criticalCount: number,
): string {
  if (variant === "clean_first") return "Monitor's up. Nothing new since your audit.";
  if (variant === "critical") {
    if (newCount === 1) return "1 new critical drift since your last scan.";
    return `${newCount} new drifts since your last scan (${criticalCount} critical).`;
  }
  if (newCount === 1) return "1 new drift since your last scan.";
  return `${newCount} new drifts since your last scan.`;
}

function pickSubhead(
  variant: MonitorDigestVariant,
  last4: string,
): string {
  if (variant === "clean_first") {
    return `Your nightly scan ran against acct_…${last4} and found nothing your audit hadn't already covered. We'll keep watching.`;
  }
  return `From last night's scan of acct_…${last4}. Acknowledge or dismiss each in the dashboard.`;
}

function pickPreview(
  variant: MonitorDigestVariant,
  newCount: number,
  criticalCount: number,
): string {
  if (variant === "clean_first") return "Monitor's up. Nothing new.";
  if (variant === "critical") return `${newCount} new (${criticalCount} critical) since your last scan.`;
  return `${newCount} new since your last scan.`;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

// ─── styles ────────────────────────────────────────────────────────────────

const bodyStyle = {
  backgroundColor: DC_PAGE,
  margin: 0,
  padding: "32px 16px",
  fontFamily: FONT_STACK,
  color: DC_TEXT,
};

const containerStyle = {
  backgroundColor: DC_BG,
  border: `1px solid ${DC_HAIRLINE}`,
  maxWidth: "600px",
  margin: "0 auto",
  padding: "32px",
};

const wordmarkSection = { paddingBottom: "16px" };
const wordmarkText = {
  margin: 0,
  fontSize: "13px",
  fontWeight: 500,
  letterSpacing: "0.04em",
  color: DC_TEXT,
};
const metaText = {
  margin: "4px 0 0",
  fontFamily: MONO_STACK,
  fontSize: "11px",
  letterSpacing: "0.04em",
  color: DC_MUTED,
  textTransform: "uppercase" as const,
};

const headlineSection = { padding: "16px 0 0" };
const headlineStyle = {
  margin: 0,
  fontFamily: "'Source Serif 4', Georgia, serif",
  fontSize: "26px",
  lineHeight: 1.25,
  letterSpacing: "-0.01em",
  fontWeight: 500,
};
const subheadStyle = {
  margin: "12px 0 0",
  fontSize: "15px",
  lineHeight: 1.55,
  color: DC_MUTED,
};

const hrStyle = {
  borderTop: `1px solid ${DC_HAIRLINE}`,
  borderBottom: "none",
  margin: "24px 0",
};

const listSection = { padding: 0 };
// Table-based row — Gmail/Outlook strip flexbox + `gap`, which collapsed the
// severity badge into the category text. Fixed severity column + cell padding
// keeps the gap; the category column takes the rest.
const listRow = {
  width: "100%",
  borderBottom: `1px solid ${DC_HAIRLINE}`,
};
const listSeverity = (sev: DriftSeverity) => ({
  width: "72px",
  verticalAlign: "top" as const,
  padding: "8px 12px 8px 0",
  fontFamily: MONO_STACK,
  fontSize: "11px",
  letterSpacing: "0.08em",
  textTransform: "uppercase" as const,
  color: sev === "critical" ? DC_CRITICAL : DC_MUTED,
});
const listCategory = {
  verticalAlign: "top" as const,
  padding: "8px 0",
  fontSize: "14px",
  color: DC_TEXT,
};
const listMoreText = {
  margin: "16px 0 0",
  fontSize: "13px",
  color: DC_MUTED,
};

const ctaSection = { padding: "8px 0" };
const ctaLinkStyle = {
  display: "inline-block",
  padding: "10px 18px",
  border: `1px solid ${DC_ACCENT}`,
  color: DC_ACCENT,
  fontSize: "14px",
  fontWeight: 500,
  textDecoration: "none",
};
const ctaFootnote = {
  margin: "8px 0 0",
  fontFamily: MONO_STACK,
  fontSize: "11px",
  color: DC_MUTED,
};

const footerSection = { paddingTop: "0" };
const footerText = {
  margin: "8px 0",
  fontSize: "12px",
  lineHeight: 1.5,
  color: DC_MUTED,
};
const monoSpan = {
  fontFamily: MONO_STACK,
  fontSize: "11px",
  color: DC_MUTED,
};
const inlineLink = {
  color: DC_ACCENT,
  textDecoration: "underline",
};
