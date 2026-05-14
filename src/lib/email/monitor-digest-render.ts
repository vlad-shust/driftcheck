// src/lib/email/monitor-digest-render.ts
//
// Renders the `MonitorDigestEmail` component into the {subject, html, text}
// shape Resend expects. Mirrors `render.ts` for the V1 audit email.
//
// Subjects kept under 60 chars (Gmail mobile truncates ~that).
// Brand name lives in the From display, not the subject.

import { render } from "@react-email/render";
import {
  MonitorDigestEmail,
  type MonitorDigestEmailProps,
  type MonitorDigestVariant,
} from "./monitor-digest";

export interface RenderedDigestEmail {
  subject: string;
  html: string;
  text: string;
}

function buildSubject(
  variant: MonitorDigestVariant,
  newCount: number,
  criticalCount: number,
): string {
  if (variant === "clean_first") return "Monitor's up. Nothing new.";
  if (variant === "critical") {
    if (newCount === 1) return "1 new critical drift since last scan";
    return `${newCount} new drifts (${criticalCount} critical) since last scan`;
  }
  if (newCount === 1) return "1 new drift since last scan";
  return `${newCount} new drifts since last scan`;
}

export async function renderMonitorDigestEmail(
  props: MonitorDigestEmailProps,
): Promise<RenderedDigestEmail> {
  const tree = MonitorDigestEmail(props);
  const html = await render(tree, { plainText: false });
  const text = await render(tree, { plainText: true });
  const criticalCount = props.newFindings.filter(
    (f) => f.severity === "critical",
  ).length;
  return {
    subject: buildSubject(props.variant, props.newFindings.length, criticalCount),
    html,
    text,
  };
}
