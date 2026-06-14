// src/lib/pdf/audit-report.tsx — server-rendered React tree for the
// Stripe Leak Audit PDF. Iteration 13 scope:
//   - Page 1: cover (hero leakage $, scan metadata, severity grid).
//   - Page 2: top-5 highlights table (suppressed when 0 findings).
//   - Pages 3..N: per-finding deep-link pages (one per top-5).
//   - Page N+1: full findings table grouped by detector.
//   - Page N+2: CTA (continuous monitor upgrade).
//
// Top-5 rows link to per-finding sections via in-PDF `#finding-N` anchors;
// founder-facing finding names come from `findingTypeName` — the internal
// D1..D7 codes never reach user-visible copy.

import { BRAND_NAME, BRAND_URL, DETECTOR_COUNT } from "@/lib/brand";
import { BRAND_MARK_DATA_URI } from "@/lib/brand-mark";
import { findingTypeName } from "@/lib/recon/finding-names";
import type { Finding } from "@/lib/recon/types";

// DC tokens — DESIGN.md §Color (Light)
const DC_BG = "#FAF8F3";
const DC_TEXT = "#2D2A26";
const DC_MUTED = "#6B6660";
const DC_FAINT = "#9C968E";
const DC_HAIRLINE = "#D4CFC5";
const DC_ACCENT = "#3D3D85";
const DC_CRITICAL = "#A12C2C";
const BRAND_COLOR = DC_ACCENT;

const SEVERITY_ORDER = ["critical", "high", "medium", "low"] as const;
type Severity = (typeof SEVERITY_ORDER)[number];

// DESIGN.md §Pills, severity, status: 1px border, 0 radius, no fill,
// border + text in matching token (firebrick for loss, accent for high).
const SEVERITY_BADGE: Record<Severity, { color: string }> = {
  critical: { color: DC_CRITICAL },
  high: { color: DC_ACCENT },
  medium: { color: DC_MUTED },
  low: { color: DC_FAINT },
};

const MAX_TABLE_ROWS = 30;
const TOP_FIVE_LIMIT = 5;
const TOP_FIVE_SUMMARY_CHARS = 100;

export interface AuditReportProps {
  workspaceDisplayName: string | null;
  scanAt: Date;
  stripeAccountIdLast4: string;
  csvProvided: boolean;
  findings: readonly Finding[];
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: readonly string[] | null;
  /**
   * Deep-link target for the CTA on the last page. Caller builds it via
   * `buildUpgradeUrl({ email, auditRunId })` so the user lands on /upgrade
   * with their email pre-filled and the originating audit_run threaded
   * into Stripe's `client_reference_id` (Spec 3 webhook reads it). For
   * the "no context" case (preview scripts, system tests), pass
   * `buildUpgradeUrl({})` — it returns the bare `/upgrade` URL.
   *
   * Required — symmetric with `AuditReadyEmailProps.upgradeUrl` so the
   * two surfaces can't drift on default behavior.
   */
  upgradeUrl: string;
}

export function AuditReport(props: AuditReportProps): React.ReactNode {
  const { findings, totalLeakageCents, findingsCount } = props;

  const severityCounts = countBySeverity(findings);
  const sortedFindings = sortForTable(findings);
  const truncated = sortedFindings.length > MAX_TABLE_ROWS;
  const tableFindings = sortedFindings.slice(0, MAX_TABLE_ROWS);
  const topFive = sortedFindings.slice(0, TOP_FIVE_LIMIT);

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
        {topFive.length > 0 ? <TopFivePage topFive={topFive} /> : null}
        {topFive.map((f, i) => (
          <PerFindingPage
            key={`pf-${i}`}
            finding={f}
            index={i}
            total={topFive.length}
            scanAt={props.scanAt}
            stripeAccountIdLast4={props.stripeAccountIdLast4}
          />
        ))}
        <FindingsPage
          findings={tableFindings}
          truncated={truncated}
          totalCount={sortedFindings.length}
        />
        <CtaPage upgradeUrl={props.upgradeUrl} />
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
        <span className="wordmark">
          <img className="wordmark-mark" src={BRAND_MARK_DATA_URI} alt="" />
          {BRAND_NAME}
        </span>
        <span className="meta">
          {props.scanAt.toISOString().slice(0, 10)} ·{" "}
          {props.workspaceDisplayName ?? "Workspace"} · acct ****
          {props.stripeAccountIdLast4}
        </span>
      </header>

      <h1 className="cover-title">Stripe Leak Audit</h1>

      <div className="hero">
        <p className="hero-label">Estimated leakage · 90 days + active subscriptions</p>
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
          value="90 days + subs"
          sub="activity + all active subscriptions"
        />
        <Cell
          label="App-DB CSV"
          value={props.csvProvided ? "Provided" : "Not provided"}
          sub={
            props.csvProvided
              ? `All ${DETECTOR_COUNT} detectors ran`
              : "Key-only checks: D1, D2, D8, D9, D10"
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
        Stripe events and payments — plus every active subscription, however
        old — against your application-DB CSV. Dollar impact is derived per-detector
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

// ─── Top-5 highlights page ───────────────────────────────────────────────────

function TopFivePage({
  topFive,
}: {
  topFive: readonly Finding[];
}): React.ReactNode {
  return (
    <section className="page top-five">
      <h2 className="section-title">What we&rsquo;d fix first.</h2>
      <p className="top-five-intro">
        Sorted by severity, then dollar impact. Each row links to the
        per-finding page below.
      </p>
      <table className="top-five-table">
        <thead>
          <tr>
            <th style={{ width: "12%" }}>Severity</th>
            <th style={{ width: "62%" }}>What&rsquo;s wrong</th>
            <th style={{ width: "14%", textAlign: "right" }}>Impact</th>
            <th style={{ width: "12%", textAlign: "right" }}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {topFive.map((f, i) => (
            <tr key={`top5-${i}`} className="top-five-row">
              <td>
                <SeverityBadge severity={f.severity as Severity} />
              </td>
              <td className="top-five-summary">
                {truncate(f.explanation, TOP_FIVE_SUMMARY_CHARS)}
              </td>
              <td className="impact">{formatDollars(f.dollarImpactCents)}</td>
              <td className="top-five-link">
                <a href={`#finding-${i + 1}`}>page {i + 1} &rarr;</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ─── Per-finding deep-link page ──────────────────────────────────────────────

function PerFindingPage({
  finding,
  index,
  total,
  scanAt,
  stripeAccountIdLast4,
}: {
  finding: Finding;
  index: number;
  total: number;
  scanAt: Date;
  stripeAccountIdLast4: string;
}): React.ReactNode {
  const sev = finding.severity as Severity;
  const typeName = findingTypeName(finding.category);
  const stripeId = formatStripeIdentifier(finding);
  const csvId = finding.csvRowExternalId;
  const diff = buildDiffEntries(finding.stripeValue, finding.csvValue);
  const hasStripeSide = finding.stripeObjectId !== null || diff.stripe.length > 0;
  const hasCsvSide = csvId !== null || diff.csv.length > 0;

  return (
    <section
      className="page per-finding"
      id={`finding-${index + 1}`}
    >
      <header className="pf-header">
        <span className="wordmark">
          <img className="wordmark-mark" src={BRAND_MARK_DATA_URI} alt="" />
          {BRAND_NAME}
        </span>
        <span className="meta">
          {scanAt.toISOString().slice(0, 10)} · acct ****
          {stripeAccountIdLast4} · finding {index + 1} of {total}
        </span>
      </header>

      <div className="pf-top">
        <div className="pf-top-left">
          <div className="pf-cat-row">
            <SeverityBadge severity={sev} />
            <span className="pf-cat-label">{typeName}</span>
          </div>
          <p className="pf-explanation">{finding.explanation}</p>
        </div>
        <div className="pf-impact-tile">
          <p className="pf-impact-label">Est. impact</p>
          <p className="pf-impact-value">
            {formatDollars(finding.dollarImpactCents)}
          </p>
        </div>
      </div>

      <div className="pf-ids">
        <div className="pf-id">
          <p className="pf-id-label">Stripe</p>
          {stripeId ? (
            <p className="pf-id-value">{stripeId}</p>
          ) : (
            <p className="pf-id-value pf-id-empty">no matching customer</p>
          )}
        </div>
        <div className="pf-id">
          <p className="pf-id-label">Your app (from CSV)</p>
          {csvId ? (
            <p className="pf-id-value">{csvId}</p>
          ) : (
            <p className="pf-id-value pf-id-empty">no app match</p>
          )}
        </div>
      </div>

      {hasStripeSide || hasCsvSide ? (
        <>
          <p className="pf-diff-title">Side by side</p>
          <div className={`pf-diff${hasCsvSide ? "" : " pf-diff-single"}`}>
            <div className="pf-diff-side stripe">
              <h4>
                <span className="stripe-tag">Stripe</span>{" "}
                <span className="source-tag">as scanned</span>
              </h4>
              {diff.stripe.length > 0 ? (
                diff.stripe.map((kv, i) => (
                  <div key={`s-${i}`} className="pf-kv">
                    <span className="k">{kv.k}</span>
                    <span className={`v${kv.mismatched ? " diff" : ""}`}>
                      {kv.v}
                    </span>
                  </div>
                ))
              ) : (
                <div className="pf-kv">
                  <span className="k">customer</span>
                  <span className="v diff">not found</span>
                </div>
              )}
            </div>
            {hasCsvSide ? (
              <div className="pf-diff-side app">
                <h4>
                  Your app <span className="source-tag">CSV export</span>
                </h4>
                {diff.csv.length > 0 ? (
                  diff.csv.map((kv, i) => (
                    <div key={`c-${i}`} className="pf-kv">
                      <span className="k">{kv.k}</span>
                      <span className={`v${kv.mismatched ? " diff" : ""}`}>
                        {kv.v}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="pf-kv">
                    <span className="k">row</span>
                    <span className="v">(no app data)</span>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="pf-how">
        <p className="pf-how-title">How we found it</p>
        <p className="pf-how-body">{finding.explanation}</p>
      </div>

      <footer className="pf-footer">
        <span>
          {typeName} · {sev}
        </span>
        <span>Finding {index + 1} of {total}</span>
      </footer>
    </section>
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
          No drift findings across the last 90 days of activity or your active
          subscriptions. Either your integration is tight or your scan window is
          light — re-run after a few weeks of activity.
        </p>
      ) : (
        Object.entries(grouped).map(([category, rows]) => (
          <div key={category} className="group">
            <h3 className="group-title">
              {findingTypeName(category as Finding["category"])}
            </h3>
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
          at <strong>{BRAND_NAME}</strong>.
        </p>
      ) : null}
    </section>
  );
}

function SeverityBadge({ severity }: { severity: Severity }): React.ReactNode {
  const { color } = SEVERITY_BADGE[severity];
  return (
    <span
      className="badge"
      style={{
        color,
        borderColor: color,
        backgroundColor: "transparent",
      }}
    >
      {severity}
    </span>
  );
}

// ─── CTA page ────────────────────────────────────────────────────────────────

function CtaPage({ upgradeUrl }: { upgradeUrl: string }): React.ReactNode {
  return (
    <section className="page cta-page">
      <div className="cta-card">
        <h2 className="cta-headline">
          Catch the next one before it costs you.
        </h2>
        <ul className="cta-value">
          <li>Nightly scans of the same {DETECTOR_COUNT} detectors.</li>
          <li>Email digest when new findings show up.</li>
          <li>14-day free trial. No card required to start.</li>
        </ul>
        <p className="cta-price">
          <strong>$29/month</strong>, cancel anytime, no long-term contract.
        </p>
        <a className="cta-button" href={upgradeUrl}>
          Start the trial &rarr;
        </a>
        <p className="cta-footer">
          or re-run the audit anytime for $12.99.
        </p>
      </div>
    </section>
  );
}

// ─── Footer ──────────────────────────────────────────────────────────────────

function Footer({ scanAt }: { scanAt: Date }): React.ReactNode {
  return (
    <footer className="report-footer">
      Generated by {BRAND_NAME} · {scanAt.toISOString().slice(0, 10)} · Want
      this nightly + Slack alerts? — Continuous monitor, $29/mo. {BRAND_URL}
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

export function sortForTable(findings: readonly Finding[]): Finding[] {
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

function formatStripeIdentifier(f: Finding): string | null {
  if (!f.stripeObjectId) return null;
  return f.stripeObjectType
    ? `${f.stripeObjectType}: ${f.stripeObjectId}`
    : f.stripeObjectId;
}

interface DiffEntry {
  k: string;
  v: string;
  mismatched: boolean;
}

interface DiffSides {
  stripe: DiffEntry[];
  csv: DiffEntry[];
}

/**
 * Build per-side kv lists from the two arbitrary jsonb objects on a Finding.
 * Highlights the value as `mismatched` when both sides have the same key with
 * differing primitive renderings — comparison is on the formatted string so
 * `false` vs `"false"` stays mismatched and we never need to know the schema.
 */
function buildDiffEntries(stripeValue: unknown, csvValue: unknown): DiffSides {
  const s = toRecord(stripeValue);
  const c = toRecord(csvValue);

  const stripe: DiffEntry[] = Object.entries(s).map(([k, v]) => ({
    k,
    v: renderDiffValue(v),
    mismatched:
      k in c && renderDiffValue(v) !== renderDiffValue(c[k]),
  }));
  const csv: DiffEntry[] = Object.entries(c).map(([k, v]) => ({
    k,
    v: renderDiffValue(v),
    mismatched:
      k in s && renderDiffValue(v) !== renderDiffValue(s[k]),
  }));

  return { stripe, csv };
}

function toRecord(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    return v as Record<string, unknown>;
  }
  return {};
}

function renderDiffValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return "—";
  }
}

// ─── Print CSS ───────────────────────────────────────────────────────────────

const PDF_CSS = `
  /* @page margin must be 0 so the body's cream bg paints edge-to-edge —
     Chromium leaves @page margin areas un-painted, which renders as white.
     We re-add the visual margin via .page padding below. */
  @page {
    size: A4;
    margin: 0;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    font-family: Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
    color: #2D2A26;
    background: #FAF8F3;
    font-variant-numeric: tabular-nums;
    font-size: 10.5pt;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    page-break-after: always;
    /* min-height = A4 height so cream bg fills the full page even when
       content is short. position:relative so .pf-footer can absolute-pin
       to the bottom of the per-finding pages. */
    position: relative;
    min-height: 297mm;
    padding: 22mm 22mm 28mm 22mm;
    background: #FAF8F3;
  }
  .page:last-of-type {
    page-break-after: auto;
  }
  /* More breathing room between major sibling blocks within a page. */
  .page > * + * {
    margin-top: 14pt;
  }
  /* ─── Cover ─── */
  .cover-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 24pt;
    color: #6B6660;
    font-size: 10pt;
  }
  .wordmark {
    color: ${BRAND_COLOR};
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .wordmark-mark {
    height: 13pt;
    width: 13pt;
    border-radius: 3pt;
    vertical-align: -2.5pt;
    margin-right: 5pt;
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
    border-top: 1px solid #D4CFC5;
    border-bottom: 1px solid #D4CFC5;
    padding: 24pt 0;
    margin-bottom: 24pt;
    text-align: center;
  }
  .hero-label {
    margin: 0;
    color: #6B6660;
    font-size: 10pt;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    font-weight: 600;
  }
  .hero-value {
    margin: 10pt 0 6pt 0;
    color: #A12C2C;
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 42pt;
    font-weight: 500;
    letter-spacing: -0.02em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .hero-caveat {
    margin: 0;
    color: #6B6660;
    font-size: 10.5pt;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr 1fr;
    gap: 1pt;
    background: #D4CFC5;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    overflow: hidden;
    margin-bottom: 24pt;
  }
  /* Three-row cell: label (top) / value (middle) / sub (bottom).
     Flex column + margin-top:auto on .cell-sub pins the grey caption to
     the bottom regardless of how the value above wraps — so 'across 7
     detectors', 'Stripe API + webhooks', 'All 10 detectors ran', '1 med ·
     0 low' all align on the same baseline across the four cells. */
  .cell {
    background: #FAF8F3;
    padding: 16pt 14pt;
    display: flex;
    flex-direction: column;
  }
  .cell-label {
    margin: 0;
    color: #6B6660;
    font-size: 9.5pt;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 600;
  }
  .cell-value {
    margin: 8pt 0 0 0;
    color: ${BRAND_COLOR};
    font-size: 15pt;
    font-weight: 600;
    line-height: 1.25;
  }
  .cell-sub {
    margin-top: auto;
    padding-top: 14pt;
    color: #6B6660;
    font-size: 10pt;
  }
  .warn {
    border-top: 1px solid #3D3D85;
    border-bottom: 1px solid #3D3D85;
    border-left: 0;
    border-right: 0;
    padding: 10pt 0;
    color: #2D2A26;
    font-size: 9pt;
    margin-bottom: 18pt;
  }
  .methodology {
    color: #2D2A26;
    font-size: 10.5pt;
    line-height: 1.55;
    border-top: 1px solid #D4CFC5;
    padding-top: 16pt;
  }
  .methodology strong {
    color: #2D2A26;
    font-weight: 600;
  }
  /* ─── Top-5 ─── */
  .top-five-intro {
    margin: 0 0 14pt 0;
    color: #6B6660;
    font-size: 10pt;
  }
  .top-five-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10pt;
  }
  .top-five-table th,
  .top-five-table td {
    text-align: left;
    padding: 10pt 8pt;
    border-bottom: 1px solid #D4CFC5;
    vertical-align: top;
  }
  .top-five-table th {
    color: #9C968E;
    font-weight: 600;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 1.5px solid #D4CFC5;
  }
  .top-five-table .top-five-summary {
    color: #2D2A26;
  }
  .top-five-table .impact {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #2D2A26;
    font-weight: 600;
  }
  .top-five-link {
    text-align: right;
  }
  .top-five-link a {
    color: ${BRAND_COLOR};
    text-decoration: none;
    font-weight: 600;
    font-size: 9.5pt;
  }
  /* ─── Per-finding page ─── */
  .pf-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 20pt;
    color: #6B6660;
    font-size: 9pt;
  }
  .pf-top {
    display: flex;
    gap: 16pt;
    align-items: flex-start;
    margin-bottom: 16pt;
  }
  .pf-top-left {
    flex: 1;
  }
  .pf-cat-row {
    display: flex;
    gap: 8pt;
    align-items: center;
    margin: 0 0 6pt 0;
  }
  .pf-cat-label {
    color: ${BRAND_COLOR};
    font-size: 11pt;
    font-weight: 600;
  }
  .pf-explanation {
    margin: 0;
    color: #2D2A26;
    font-size: 13pt;
    font-weight: 500;
    letter-spacing: -0.005em;
    line-height: 1.4;
  }
  .pf-impact-tile {
    background: #FAF8F3;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    padding: 12pt 16pt;
    text-align: right;
    min-width: 120pt;
  }
  .pf-impact-label {
    margin: 0;
    color: #9C968E;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 600;
  }
  .pf-impact-value {
    margin: 4pt 0 0 0;
    color: ${BRAND_COLOR};
    font-size: 18pt;
    font-weight: 700;
    line-height: 1;
    letter-spacing: -0.01em;
  }
  .pf-ids {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1pt;
    background: #D4CFC5;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    overflow: hidden;
    margin-bottom: 18pt;
  }
  .pf-id {
    background: #FAF8F3;
    padding: 10pt 12pt;
  }
  .pf-id-label {
    margin: 0;
    color: #9C968E;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 600;
  }
  .pf-id-value {
    margin: 4pt 0 0 0;
    color: #2D2A26;
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 9.5pt;
    font-weight: 500;
    word-break: break-all;
  }
  .pf-id-empty {
    color: #9C968E;
    font-style: italic;
    font-family: Geist, sans-serif;
    font-weight: 400;
    font-size: 9pt;
  }
  .pf-diff-title {
    margin: 0 0 6pt 0;
    font-size: 9pt;
    color: #6B6660;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 600;
  }
  .pf-diff {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1pt;
    background: #D4CFC5;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    overflow: hidden;
    margin-bottom: 18pt;
  }
  .pf-diff.pf-diff-single {
    grid-template-columns: 1fr;
  }
  .pf-diff-side {
    background: #FAF8F3;
    padding: 12pt;
  }
  .pf-diff-side.stripe {
    border-left: 3pt solid ${BRAND_COLOR};
  }
  .pf-diff-side.app {
    border-left: 3pt solid #9C968E;
  }
  .pf-diff-side h4 {
    margin: 0 0 6pt 0;
    font-size: 8.5pt;
    color: #6B6660;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 600;
  }
  .pf-diff-side h4 .source-tag {
    color: #9C968E;
    font-weight: 500;
    margin-left: 6pt;
  }
  .pf-diff-side .stripe-tag {
    color: ${BRAND_COLOR};
  }
  .pf-kv {
    display: flex;
    gap: 8pt;
    font-size: 9.5pt;
    line-height: 1.5;
  }
  .pf-kv .k {
    color: #9C968E;
    min-width: 90pt;
  }
  .pf-kv .v {
    color: #2D2A26;
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 9pt;
  }
  .pf-kv .v.diff {
    border-bottom: 1px solid #A12C2C;
    color: #A12C2C;
    padding: 0 2pt;
  }
  .pf-how {
    background: #FAF8F3;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    padding: 12pt 14pt;
    margin-bottom: 18pt;
  }
  .pf-how-title {
    margin: 0 0 4pt 0;
    font-size: 8.5pt;
    color: #6B6660;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 600;
  }
  .pf-how-body {
    margin: 0;
    color: #2D2A26;
    font-size: 10pt;
    line-height: 1.5;
  }
  /* Pinned to bottom of the per-finding page (regardless of content height
     above) — gives a consistent visual rhythm: footer is always at the same
     y-position across pages 3..N. .page is position:relative below. */
  .pf-footer {
    position: absolute;
    left: 22mm;
    right: 22mm;
    bottom: 22mm;
    padding-top: 10pt;
    border-top: 1px solid #D4CFC5;
    color: #6B6660;
    font-size: 9pt;
    display: flex;
    justify-content: space-between;
  }
  /* ─── Findings ─── */
  .section-title {
    margin: 0 0 16pt 0;
    font-size: 18pt;
    font-weight: 600;
    /* Keep the heading on the same page as the first .group below it.
       Without this, .group's page-break-inside:avoid bumps the whole table
       to the next page and orphans the heading on an otherwise-empty page. */
    break-after: avoid;
    page-break-after: avoid;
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
    border-bottom: 1px solid #D4CFC5;
    vertical-align: top;
  }
  .findings-table th {
    color: #9C968E;
    font-weight: 600;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 1.5px solid #D4CFC5;
  }
  .findings-table .desc {
    color: #2D2A26;
  }
  .findings-table .mono {
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 8pt;
    color: #6B6660;
  }
  .findings-table .impact {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #2D2A26;
    font-weight: 600;
  }
  .badge {
    display: inline-block;
    padding: 2pt 6pt;
    border: 1px solid currentColor;
    border-radius: 0;
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 7.5pt;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.1em;
  }
  .empty {
    color: #6B6660;
    font-size: 10pt;
    background: #FAF8F3;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    padding: 16pt;
  }
  .truncation-note {
    color: #9C968E;
    font-size: 9pt;
    margin-top: 12pt;
    font-style: italic;
  }
  /* ─── CTA page ─── */
  .cta-page {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100%;
  }
  .cta-card {
    background: #FAF8F3;
    border: 1px solid #D4CFC5;
    border-radius: 0;
    padding: 36pt 32pt;
    max-width: 460pt;
    margin: 40pt auto;
    text-align: center;
  }
  .cta-headline {
    margin: 0 0 18pt 0;
    color: ${BRAND_COLOR};
    font-size: 22pt;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  .cta-value {
    list-style: none;
    margin: 0 0 18pt 0;
    padding: 0;
    color: #2D2A26;
    font-size: 11pt;
    line-height: 1.7;
    text-align: left;
  }
  .cta-value li {
    padding-left: 14pt;
    position: relative;
  }
  .cta-value li::before {
    content: "·";
    color: ${BRAND_COLOR};
    font-weight: 700;
    position: absolute;
    left: 4pt;
  }
  .cta-price {
    margin: 0 0 20pt 0;
    color: #2D2A26;
    font-size: 11pt;
  }
  .cta-price strong {
    color: ${BRAND_COLOR};
    font-size: 13pt;
  }
  .cta-button {
    display: inline-block;
    background: ${BRAND_COLOR};
    color: #FAF8F3;
    text-decoration: none;
    padding: 12pt 24pt;
    border-radius: 2pt;
    font-size: 12pt;
    font-weight: 500;
    letter-spacing: 0.01em;
  }
  .cta-footer {
    margin: 16pt 0 0 0;
    color: #9C968E;
    font-size: 9pt;
  }
  /* ─── Footer ─── */
  .report-footer {
    margin-top: 24pt;
    padding-top: 12pt;
    border-top: 1px solid #D4CFC5;
    color: #9C968E;
    font-size: 8pt;
    text-align: center;
  }
`;
