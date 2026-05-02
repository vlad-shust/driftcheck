// src/lib/email/render.ts
//
// Renders the AuditReadyEmail React component into the wire payload Resend
// expects: HTML, plain-text, and a subject line. Single source of truth so
// callers (sendAuditEmail, the optional preview script) never reach into
// the component directly.
//
// Subject lines per variant — all under 60 chars (Gmail truncates around
// there on mobile). Brand name is intentionally omitted from the subject;
// it lives in the From display so the rename can flip without touching the
// subject copy.

import { render } from "@react-email/render";
import {
  AuditReadyEmail,
  type AuditReadyEmailProps,
  type AuditReadyVariant,
} from "./audit-ready";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const SUBJECTS: Record<AuditReadyVariant, string> = {
  happy: "Your audit is ready",
  partial: "Your audit ran (with caveats)",
  zero: "Audit complete: nothing to flag",
};

export async function renderAuditEmail(
  props: AuditReadyEmailProps,
): Promise<RenderedEmail> {
  const tree = AuditReadyEmail(props);
  const html = await render(tree, { plainText: false });
  const text = await render(tree, { plainText: true });
  return {
    subject: SUBJECTS[props.variant],
    html,
    text,
  };
}

/**
 * Pick the variant from the recon result. Centralised here so `sendAuditEmail`
 * and tests use the same mapping. The rule: zero findings always wins (clean
 * scan is its own emotional surface); else partial-errors → "with caveats";
 * else the default happy path.
 */
export function pickVariant(input: {
  findingsCount: number;
  partialErrors: readonly string[] | null;
}): AuditReadyVariant {
  if (input.findingsCount === 0) return "zero";
  if (input.partialErrors !== null && input.partialErrors.length > 0) {
    return "partial";
  }
  return "happy";
}
