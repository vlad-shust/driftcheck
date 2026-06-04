// src/lib/pdf/audit-report.test.ts — render the React tree to HTML and
// assert key strings show up. Cheap, no Chromium.

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditReport } from "./audit-report";
import { BRAND_NAME, BRAND_URL } from "@/lib/brand";
import { findingTypeName } from "@/lib/recon/finding-names";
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

function render(props: Partial<Parameters<typeof AuditReport>[0]> = {}): string {
  return renderToStaticMarkup(
    AuditReport({
      workspaceDisplayName: "Acme Inc",
      scanAt: SCAN_AT,
      stripeAccountIdLast4: "9876",
      csvProvided: true,
      findings: [],
      findingsCount: 0,
      totalLeakageCents: 0,
      partialErrors: null,
      upgradeUrl: `${BRAND_URL}/upgrade`,
      ...props,
    }),
  );
}

describe("AuditReport — cover", () => {
  it("renders cover with hero $ and severity counts", () => {
    const html = render({
      findings: [
        finding({ severity: "critical", dollarImpactCents: 12300 }),
        finding({ severity: "high", dollarImpactCents: 5000 }),
        finding({ severity: "medium", dollarImpactCents: 0 }),
      ],
      findingsCount: 3,
      totalLeakageCents: 17300,
    });
    expect(html).toContain("Stripe Leak Audit");
    expect(html).toContain("Acme Inc");
    expect(html).toContain("****9876");
    expect(html).toMatch(/\$173/);
    expect(html).toContain("1 crit");
    expect(html).toContain("1 high");
    expect(html).toContain("Provided");
  });

  it("flags the CSV-not-provided case in the cover grid", () => {
    const html = render({
      workspaceDisplayName: null,
      stripeAccountIdLast4: "0000",
      csvProvided: false,
    });
    expect(html).toContain("Not provided");
    expect(html).toContain("Key-only checks: D1, D2, D8, D9, D10");
  });

  it("renders empty-state copy when there are no findings", () => {
    const html = render({
      workspaceDisplayName: "Quiet Co",
      stripeAccountIdLast4: "0000",
    });
    expect(html).toMatch(/No drift findings/);
  });

  it("surfaces partial-errors warn block when set", () => {
    const html = render({
      stripeAccountIdLast4: "1111",
      partialErrors: ["loadCsv: blob not found", "subs: 503"],
    });
    expect(html).toContain("Heads up");
    expect(html).toContain("2 inputs");
  });
});

describe("AuditReport — findings table", () => {
  it("groups findings by category with founder-facing names (no D-prefix)", () => {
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
    const html = render({
      stripeAccountIdLast4: "1111",
      findings,
      findingsCount: 3,
    });
    expect(html).toContain(findingTypeName("D5"));
    expect(html).toContain(findingTypeName("D6"));
    expect(html).not.toMatch(/D5\s*—/);
    expect(html).not.toMatch(/D6\s*—/);

    // Within-group sort is severity then $: D6 high $50 before D6 high $10.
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
    const html = render({
      stripeAccountIdLast4: "1111",
      findings,
      findingsCount: 45,
    });
    expect(html).toMatch(/Showing top 30 of 45/);
    expect(html).toContain("dashboard");
  });

  it("escapes long explanations safely (HTML-escape, then truncate to 220)", () => {
    const longExplanation =
      "Stripe canceled <script>evil</script> ".repeat(20);
    const html = render({
      stripeAccountIdLast4: "1111",
      findings: [finding({ explanation: longExplanation })],
      findingsCount: 1,
    });
    expect(html).not.toContain("<script>evil</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("AuditReport — top-5 highlights", () => {
  it("suppresses the page entirely when there are 0 findings", () => {
    const html = render();
    expect(html).not.toContain("What we&rsquo;d fix first");
    expect(html).not.toContain("What we’d fix first");
    expect(html).not.toContain('class="page top-five"');
  });

  it("renders 1 row when there is 1 finding", () => {
    const html = render({
      findings: [finding({ stripeObjectId: "cus_only" })],
      findingsCount: 1,
    });
    expect(html).toContain("class=\"top-five");
    const rowCount = (html.match(/class="top-five-row"/g) ?? []).length;
    expect(rowCount).toBe(1);
    expect(html).toContain("page 1 →");
  });

  it("renders exactly 5 rows when there are 5 findings", () => {
    const findings = Array.from({ length: 5 }, (_, i) =>
      finding({
        category: "D5",
        stripeObjectId: `cus_${i}`,
        severity: "critical",
        dollarImpactCents: 5000 - i,
      }),
    );
    const html = render({ findings, findingsCount: 5 });
    const rowCount = (html.match(/class="top-five-row"/g) ?? []).length;
    expect(rowCount).toBe(5);
    expect(html).toContain("page 5 →");
  });

  it("caps at 5 rows when there are 12 findings", () => {
    const findings = Array.from({ length: 12 }, (_, i) =>
      finding({ stripeObjectId: `cus_${i}`, dollarImpactCents: 9000 - i }),
    );
    const html = render({ findings, findingsCount: 12 });
    const rowCount = (html.match(/class="top-five-row"/g) ?? []).length;
    expect(rowCount).toBe(5);
    expect(html).not.toContain("page 6 →");
  });

  it("sorts top-5 by severity then dollar impact", () => {
    const findings: Finding[] = [
      finding({
        stripeObjectId: "low_high_dollar",
        severity: "low",
        dollarImpactCents: 99999,
      }),
      finding({
        stripeObjectId: "crit_low_dollar",
        severity: "critical",
        dollarImpactCents: 100,
      }),
      finding({
        stripeObjectId: "high_mid_dollar",
        severity: "high",
        dollarImpactCents: 5000,
      }),
    ];
    const html = render({ findings, findingsCount: 3 });
    const idxCrit = html.indexOf("finding-1");
    const idxHigh = html.indexOf("finding-2");
    const idxLow = html.indexOf("finding-3");
    expect(idxCrit).toBeGreaterThan(0);
    expect(idxHigh).toBeGreaterThan(idxCrit);
    expect(idxLow).toBeGreaterThan(idxHigh);
  });
});

describe("AuditReport — per-finding deep-link pages", () => {
  it("emits id=finding-1 through id=finding-N anchors matching top-5 hrefs", () => {
    const findings = Array.from({ length: 5 }, (_, i) =>
      finding({
        category: "D5",
        stripeObjectId: `cus_${i}`,
        dollarImpactCents: 5000 - i,
      }),
    );
    const html = render({ findings, findingsCount: 5 });
    expect(html).toContain('id="finding-1"');
    expect(html).toContain('id="finding-5"');
    expect(html).toContain('href="#finding-1"');
    expect(html).toContain('href="#finding-5"');
  });

  it("renders both Stripe + CSV diff sides when both are present (D6 dunning shape)", () => {
    const f = finding({
      category: "D6",
      severity: "high",
      stripeObjectType: "subscription",
      stripeObjectId: "sub_1NkP9q",
      csvRowExternalId: "cust_55ef7b",
      stripeValue: { status: "past_due", last_payment: "38 days ago" },
      csvValue: { status: "active", payment_failed: false, mrr: "$600" },
      dollarImpactCents: 39000,
      explanation:
        "Stripe gave up trying to charge this subscription a month ago.",
    });
    const html = render({ findings: [f], findingsCount: 1 });
    expect(html).toContain(findingTypeName("D6"));
    expect(html).toContain("subscription: sub_1NkP9q");
    expect(html).toContain("cust_55ef7b");
    expect(html).toContain("Side by side");
    expect(html).toContain("past_due");
    expect(html).toContain("active");
    // Mismatched `status` value gets the diff highlight on both sides.
    expect(html).toMatch(/v diff/);
    // Single-column variant should NOT trigger.
    expect(html).not.toContain('class="pf-diff pf-diff-single"');
  });

  it("renders the ghost-active variant: no Stripe, CSV-only", () => {
    const f = finding({
      category: "D5",
      severity: "critical",
      stripeObjectType: null,
      stripeObjectId: null,
      csvRowExternalId: "cust_a47f9c2",
      stripeValue: null,
      csvValue: { external_id: "cust_a47f9c2", status: "active", mrr: "$1200" },
      dollarImpactCents: 120000,
      explanation:
        "Your app shows this user as active and paying, but Stripe has no record.",
    });
    const html = render({ findings: [f], findingsCount: 1 });
    expect(html).toContain("no matching customer");
    expect(html).toContain("cust_a47f9c2");
    // Stripe side has the empty-state row.
    expect(html).toContain("not found");
  });

  it("renders the no-CSV variant (D1 partial-confidence): collapses to single column", () => {
    const f = finding({
      category: "D1",
      severity: "medium",
      stripeObjectType: "event",
      stripeObjectId: "evt_pending_456",
      csvRowExternalId: null,
      stripeValue: { type: "invoice.payment_succeeded", pending_webhooks: 3 },
      csvValue: null,
      dollarImpactCents: 0,
      explanation:
        "Webhook event has 3 pending deliveries older than 24 hours.",
    });
    const html = render({ findings: [f], findingsCount: 1 });
    expect(html).toContain("no app match");
    expect(html).toContain('class="pf-diff pf-diff-single"');
    expect(html).toContain("event: evt_pending_456");
    expect(html).not.toContain("Your app <span"); // header for app side absent
  });
});

describe("AuditReport — CTA page", () => {
  it("renders bare /upgrade URL when caller passes it (preview / system test path)", () => {
    const html = render();
    expect(html).toContain("Catch the next one before it costs you.");
    expect(html).toContain("Nightly scans");
    expect(html).toContain("Email digest");
    expect(html).toContain("$29/month");
    expect(html).toContain(`${BRAND_URL}/upgrade`);
    expect(html).toContain("Start the trial");
    expect(html).toContain("re-run the audit anytime");
    // Spec 7 deliberately killed the /monitor href (it 404'd).
    expect(html).not.toContain(`${BRAND_URL}/monitor`);
  });

  it("renders the threaded upgradeUrl when provided (email + audit_run prefill)", () => {
    const url =
      "https://driftcheck.io/upgrade?email=founder%40x.io&audit_run=run-42";
    const html = render({ upgradeUrl: url });
    // React HTML-encodes `&` in href attrs to `&amp;` (and then
    // `renderToStaticMarkup` re-escapes the entity to `&amp;amp;` in the
    // attribute value). Chromium / PDF readers decode both layers back to
    // a raw `&` when the user clicks the link. Verify each query part
    // independently rather than matching the literal string.
    expect(html).toContain("/upgrade?email=founder%40x.io");
    expect(html).toContain("audit_run=run-42");
  });
});

describe("AuditReport — brand replacement", () => {
  it("contains BRAND_NAME wordmark and never the legacy 'stripetruth' string", () => {
    const html = render({
      findings: [finding()],
      findingsCount: 1,
    });
    expect(html).not.toContain("stripetruth");
    expect(html).toContain(BRAND_NAME);
  });

  it("footer reworded to match plan: $29/mo continuous monitor + BRAND_URL", () => {
    const html = render();
    expect(html).toContain("$29/mo");
    expect(html).toContain(BRAND_URL);
    expect(html).not.toContain("stripetruth.app to upgrade");
  });
});
