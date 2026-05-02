// src/lib/pdf/audit-report.tsx — server-rendered React tree for the
// Stripe Leak Audit PDF. MVP scope per §7.7:
//   - Page 1: cover (hero leakage $, scan metadata, severity grid).
//   - Page 2+: findings table grouped by detector, sorted by severity then $.
// Top-5 + CTA + per-finding deep-link page deferred to next iteration.

import type { Finding } from "@/lib/recon/types";

const BRAND_COLOR = "#1E3A8A";
const SEVERITY_ORDER = ["critical", "high", "medium", "low"] as const;
type Severity = (typeof SEVERITY_ORDER)[number];

const SEVERITY_BADGE: Record<Severity, { bg: string; fg: string }> = {
  critical: { bg: "#fee2e2", fg: "#991b1b" },
  high: { bg: "#ffedd5", fg: "#9a3412" },
  medium: { bg: "#fef3c7", fg: "#92400e" },
  low: { bg: "#f1f5f9", fg: "#475569" },
};

const CATEGORY_LABEL: Record<string, string> = {
  D1: "D1 — Webhook silent failure",
  D2: "D2 — Webhook delivery",
  D3: "D3 — Subscription state mismatch",
  D4: "D4 — Plan / price drift",
  D5: "D5 — Customer-existence drift",
  D6: "D6 — Failed-payment / dunning",
  D7: "D7 — Trial / period-end drift",
};

const MAX_TABLE_ROWS = 30;

export interface AuditReportProps {
  workspaceDisplayName: string | null;
  scanAt: Date;
  stripeAccountIdLast4: string;
  csvProvided: boolean;
  findings: readonly Finding[];
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: readonly string[] | null;
}

export function AuditReport(props: AuditReportProps): React.ReactNode {
  const { findings, totalLeakageCents, findingsCount } = props;

  const severityCounts = countBySeverity(findings);
  const sortedFindings = sortForTable(findings);
  const truncated = sortedFindings.length > MAX_TABLE_ROWS;
  const tableFindings = sortedFindings.slice(0, MAX_TABLE_ROWS);

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>Stripe Leak Audit</title>
        <style dangerouslySetInnerHTML={{ __html: PDF_CSS }} />
      </head>
      <body>
        <CoverPage
          {...props}
          severityCounts={severityCounts}
          dollars={formatDollars(totalLeakageCents)}
          findingsCount={findingsCount}
        />
        <FindingsPage
          findings={tableFindings}
          truncated={truncated}
          totalCount={sortedFindings.length}
        />
        <Footer scanAt={props.scanAt} />
      </body>
    </html>
  );
}

// ─── Cover page ──────────────────────────────────────────────────────────────

function CoverPage(
  props: AuditReportProps & {
    severityCounts: Record<Severity, number>;
    dollars: string;
    findingsCount: number;
  },
): React.ReactNode {
  return (
    <section className="page cover">
      <header className="cover-header">
        <span className="wordmark">stripetruth.app</span>
        <span className="meta">
          {props.scanAt.toISOString().slice(0, 10)} ·{" "}
          {props.workspaceDisplayName ?? "Workspace"} · acct ****
          {props.stripeAccountIdLast4}
        </span>
      </header>

      <h1 className="cover-title">Stripe Leak Audit</h1>

      <div className="hero">
        <p className="hero-label">Estimated leakage in last 90 days</p>
        <p className="hero-value">{props.dollars}</p>
        <p className="hero-caveat">
          Directional estimate · severity-weighted · methodology below
        </p>
      </div>

      <div className="grid">
        <Cell
          label="Findings"
          value={props.findingsCount.toString()}
          sub={`across ${countCategoriesPresent(props.findings)} detector${countCategoriesPresent(props.findings) === 1 ? "" : "s"}`}
        />
        <Cell
          label="Scan window"
          value="90 days"
          sub="Stripe API + webhooks"
        />
        <Cell
          label="App-DB CSV"
          value={props.csvProvided ? "Provided" : "Not provided"}
          sub={
            props.csvProvided
              ? "All 7 detectors ran"
              : "D2 + D1 partial-confidence only"
          }
        />
        <Cell
          label="Severity"
          value={`${props.severityCounts.critical} crit · ${props.severityCounts.high} high`}
          sub={`${props.severityCounts.medium} med · ${props.severityCounts.low} low`}
        />
      </div>

      {props.partialErrors && props.partialErrors.length > 0 ? (
        <div className="warn">
          <strong>Heads up:</strong> some inputs were unavailable during this
          scan ({props.partialErrors.length} input
          {props.partialErrors.length === 1 ? "" : "s"}). Webhook delivery
          findings still ran; CSV-dependent detectors may have skipped.
        </div>
      ) : null}

      <div className="methodology">
        <strong>Methodology.</strong> We compare the last 90 days of your
        Stripe API state (events, subscriptions, invoices, webhook endpoints)
        against your application-DB CSV. Dollar impact is derived per-detector
        from churn / refund probabilities documented in our public spec.
        Numbers are <em>directional</em>; we never claim accounting precision.
      </div>
    </section>
  );
}

function Cell({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}): React.ReactNode {
  return (
    <div className="cell">
      <p className="cell-label">{label}</p>
      <p className="cell-value">{value}</p>
      <p className="cell-sub">{sub}</p>
    </div>
  );
}

// ─── Findings page ───────────────────────────────────────────────────────────

function FindingsPage({
  findings,
  truncated,
  totalCount,
}: {
  findings: readonly Finding[];
  truncated: boolean;
  totalCount: number;
}): React.ReactNode {
  const grouped = groupByCategory(findings);
  return (
    <section className="page findings">
      <h2 className="section-title">Findings</h2>

      {findings.length === 0 ? (
        <p className="empty">
          No drift findings in the last 90 days. Either your integration is
          tight or your scan window is light — re-run after a few weeks of
          activity.
        </p>
      ) : (
        Object.entries(grouped).map(([category, rows]) => (
          <div key={category} className="group">
            <h3 className="group-title">{CATEGORY_LABEL[category] ?? category}</h3>
            <table className="findings-table">
              <thead>
                <tr>
                  <th style={{ width: "12%" }}>Severity</th>
                  <th style={{ width: "60%" }}>Description</th>
                  <th style={{ width: "14%" }}>Stripe object</th>
                  <th style={{ width: "14%", textAlign: "right" }}>Impact</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f, i) => (
                  <tr key={`${category}-${i}`}>
                    <td>
                      <SeverityBadge severity={f.severity as Severity} />
                    </td>
                    <td className="desc">{truncate(f.explanation, 220)}</td>
                    <td className="mono">
                      {f.stripeObjectType ? `${f.stripeObjectType}:` : ""}
                      {truncate(f.stripeObjectId ?? "—", 28)}
                    </td>
                    <td className="impact">
                      {formatDollars(f.dollarImpactCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}

      {truncated ? (
        <p className="truncation-note">
          Showing top {MAX_TABLE_ROWS} of {totalCount} findings (sorted by
          severity then dollar impact). Full list available in your dashboard
          at <strong>stripetruth.app</strong>.
        </p>
      ) : null}
    </section>
  );
}

function SeverityBadge({ severity }: { severity: Severity }): React.ReactNode {
  const colors = SEVERITY_BADGE[severity];
  return (
    <span
      className="badge"
      style={{ backgroundColor: colors.bg, color: colors.fg }}
    >
      {severity}
    </span>
  );
}

// ─── Footer ──────────────────────────────────────────────────────────────────

function Footer({ scanAt }: { scanAt: Date }): React.ReactNode {
  return (
    <footer className="report-footer">
      Generated by stripetruth.app · {scanAt.toISOString().slice(0, 10)} ·
      Want this audit nightly + Slack alerts? Continuous monitor — $29/mo.
      Visit stripetruth.app to upgrade.
    </footer>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function countBySeverity(
  findings: readonly Finding[],
): Record<Severity, number> {
  const out: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const f of findings) {
    if (f.severity in out) out[f.severity as Severity] += 1;
  }
  return out;
}

function countCategoriesPresent(findings: readonly Finding[]): number {
  return new Set(findings.map((f) => f.category)).size;
}

function sortForTable(findings: readonly Finding[]): Finding[] {
  const sevRank: Record<string, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  return [...findings].sort((a, b) => {
    const sa = sevRank[a.severity] ?? 99;
    const sb = sevRank[b.severity] ?? 99;
    if (sa !== sb) return sa - sb;
    return b.dollarImpactCents - a.dollarImpactCents;
  });
}

function groupByCategory(
  findings: readonly Finding[],
): Record<string, Finding[]> {
  const out: Record<string, Finding[]> = {};
  for (const f of findings) {
    const list = out[f.category] ?? [];
    list.push(f);
    out[f.category] = list;
  }
  return out;
}

function formatDollars(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// ─── Print CSS ───────────────────────────────────────────────────────────────

const PDF_CSS = `
  @page {
    size: A4;
    margin: 18mm;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    color: #0f172a;
    font-size: 10.5pt;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    page-break-after: always;
  }
  .page:last-of-type {
    page-break-after: auto;
  }
  /* ─── Cover ─── */
  .cover-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 24pt;
    color: #475569;
    font-size: 9pt;
  }
  .wordmark {
    color: ${BRAND_COLOR};
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .meta {
    font-variant-numeric: tabular-nums;
  }
  .cover-title {
    margin: 0 0 30pt 0;
    font-size: 26pt;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .hero {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6pt;
    padding: 24pt;
    margin-bottom: 24pt;
    text-align: center;
  }
  .hero-label {
    margin: 0;
    color: #475569;
    font-size: 9pt;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 600;
  }
  .hero-value {
    margin: 8pt 0 6pt 0;
    color: ${BRAND_COLOR};
    font-size: 42pt;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1;
  }
  .hero-caveat {
    margin: 0;
    color: #64748b;
    font-size: 9pt;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr 1fr;
    gap: 1pt;
    background: #e2e8f0;
    border: 1px solid #e2e8f0;
    border-radius: 6pt;
    overflow: hidden;
    margin-bottom: 24pt;
  }
  .cell {
    background: #ffffff;
    padding: 12pt;
  }
  .cell-label {
    margin: 0;
    color: #64748b;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 600;
  }
  .cell-value {
    margin: 4pt 0 2pt 0;
    color: ${BRAND_COLOR};
    font-size: 14pt;
    font-weight: 600;
  }
  .cell-sub {
    margin: 0;
    color: #64748b;
    font-size: 8.5pt;
  }
  .warn {
    background: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 4pt;
    padding: 10pt 12pt;
    color: #78350f;
    font-size: 9pt;
    margin-bottom: 18pt;
  }
  .methodology {
    color: #475569;
    font-size: 9pt;
    line-height: 1.5;
    border-top: 1px solid #e2e8f0;
    padding-top: 12pt;
  }
  .methodology strong {
    color: #0f172a;
  }
  /* ─── Findings ─── */
  .section-title {
    margin: 0 0 16pt 0;
    font-size: 18pt;
    font-weight: 600;
  }
  .group {
    margin-bottom: 18pt;
    page-break-inside: avoid;
  }
  .group-title {
    margin: 0 0 6pt 0;
    color: ${BRAND_COLOR};
    font-size: 11pt;
    font-weight: 600;
  }
  .findings-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9pt;
  }
  .findings-table th,
  .findings-table td {
    text-align: left;
    padding: 6pt 8pt;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
  }
  .findings-table th {
    color: #64748b;
    font-weight: 600;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 1.5px solid #cbd5e1;
  }
  .findings-table .desc {
    color: #1e293b;
  }
  .findings-table .mono {
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 8pt;
    color: #475569;
  }
  .findings-table .impact {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #0f172a;
    font-weight: 600;
  }
  .badge {
    display: inline-block;
    padding: 2pt 6pt;
    border-radius: 3pt;
    font-size: 7.5pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .empty {
    color: #475569;
    font-size: 10pt;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 4pt;
    padding: 16pt;
  }
  .truncation-note {
    color: #64748b;
    font-size: 9pt;
    margin-top: 12pt;
    font-style: italic;
  }
  /* ─── Footer ─── */
  .report-footer {
    margin-top: 24pt;
    padding-top: 12pt;
    border-top: 1px solid #e2e8f0;
    color: #64748b;
    font-size: 8pt;
    text-align: center;
  }
`;
