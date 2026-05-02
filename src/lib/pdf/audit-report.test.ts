// src/lib/pdf/audit-report.test.ts — render the React tree to HTML and
// assert key strings show up. Cheap, no Chromium.

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditReport } from "./audit-report";
import type { Finding } from "@/lib/recon/types";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
const SCAN_AT = new Date("2026-05-01T12:00:00Z");

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    workspaceId: WS,
    auditRunId: RUN,
    category: "D5",
    severity: "critical",
    stripeObjectType: "customer",
    stripeObjectId: "cus_abc",
    csvRowExternalId: null,
    stripeValue: null,
    csvValue: null,
    dollarImpactCents: 12300,
    explanation: "Ghost customer paid $123 in last 90 days but no app row.",
    dedupeKey: "k",
    ...overrides,
  };
}

describe("AuditReport", () => {
  it("renders cover with hero $ and severity counts", () => {
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "Acme Inc",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "9876",
        csvProvided: true,
        findings: [
          finding({ severity: "critical", dollarImpactCents: 12300 }),
          finding({ severity: "high", dollarImpactCents: 5000 }),
          finding({ severity: "medium", dollarImpactCents: 0 }),
        ],
        findingsCount: 3,
        totalLeakageCents: 17300,
        partialErrors: null,
      }),
    );
    expect(html).toContain("Stripe Leak Audit");
    expect(html).toContain("Acme Inc");
    expect(html).toContain("****9876");
    // Hero leakage $ rendered.
    expect(html).toMatch(/\$173/);
    // Severity grid: 1 crit · 1 high
    expect(html).toContain("1 crit");
    expect(html).toContain("1 high");
    // CSV provided messaging
    expect(html).toContain("Provided");
  });

  it("flags the CSV-not-provided case in the cover grid", () => {
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: null,
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "0000",
        csvProvided: false,
        findings: [],
        findingsCount: 0,
        totalLeakageCents: 0,
        partialErrors: null,
      }),
    );
    expect(html).toContain("Not provided");
    expect(html).toContain("D2 + D1 partial-confidence only");
  });

  it("renders empty-state copy when there are no findings", () => {
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "Quiet Co",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "0000",
        csvProvided: true,
        findings: [],
        findingsCount: 0,
        totalLeakageCents: 0,
        partialErrors: null,
      }),
    );
    expect(html).toMatch(/No drift findings/);
  });

  it("groups findings by category and sorts within group by severity then $", () => {
    const findings: Finding[] = [
      finding({
        category: "D6",
        severity: "high",
        stripeObjectId: "sub_low",
        dollarImpactCents: 1000,
      }),
      finding({
        category: "D5",
        severity: "critical",
        stripeObjectId: "cus_crit",
        dollarImpactCents: 9999,
      }),
      finding({
        category: "D6",
        severity: "high",
        stripeObjectId: "sub_high",
        dollarImpactCents: 5000,
      }),
    ];
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "X",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "1111",
        csvProvided: true,
        findings,
        findingsCount: 3,
        totalLeakageCents: 0,
        partialErrors: null,
      }),
    );
    expect(html).toContain("D5 — Customer-existence drift");
    expect(html).toContain("D6 — Failed-payment / dunning");
    // Sort: D6 high $50 before D6 high $10 (within group, higher $ first).
    const idxHigh = html.indexOf("sub_high");
    const idxLow = html.indexOf("sub_low");
    expect(idxHigh).toBeGreaterThan(0);
    expect(idxLow).toBeGreaterThan(0);
    expect(idxHigh).toBeLessThan(idxLow);
  });

  it("truncates the table at 30 rows and surfaces the count", () => {
    const findings: Finding[] = Array.from({ length: 45 }, (_, i) =>
      finding({
        category: "D5",
        stripeObjectId: `cus_${i}`,
        dollarImpactCents: 1000 + i,
      }),
    );
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "X",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "1111",
        csvProvided: true,
        findings,
        findingsCount: 45,
        totalLeakageCents: 0,
        partialErrors: null,
      }),
    );
    expect(html).toMatch(/Showing top 30 of 45/);
    expect(html).toContain("dashboard");
  });

  it("surfaces partial-errors warn block when set", () => {
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "X",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "1111",
        csvProvided: true,
        findings: [],
        findingsCount: 0,
        totalLeakageCents: 0,
        partialErrors: ["loadCsv: blob not found", "subs: 503"],
      }),
    );
    expect(html).toContain("Heads up");
    expect(html).toContain("2 inputs");
  });

  it("escapes long explanations safely (HTML-escape, then truncate to 220)", () => {
    const longExplanation =
      "Stripe canceled <script>evil</script> ".repeat(20);
    const html = renderToStaticMarkup(
      AuditReport({
        workspaceDisplayName: "X",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "1111",
        csvProvided: true,
        findings: [finding({ explanation: longExplanation })],
        findingsCount: 1,
        totalLeakageCents: 0,
        partialErrors: null,
      }),
    );
    // React server renderer should escape the script tag; raw `<script>` must
    // never appear in the output. (Belt-and-suspenders against XSS in PDF.)
    expect(html).not.toContain("<script>evil</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
