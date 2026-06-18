// src/lib/recon/run-scan.ts
//
// Detector run order pinned (§7.4): D2 → D8 → D9 → D10 → D5 → D3 → D6 → D7 → D4 → D1.
// (D2/D8/D9/D10 are key-only and run before the CSV-gated block.)

import type {
  AuditId,
  AuditRunId,
  PriceId,
  WorkspaceId,
} from "@/lib/types/brand";
import type {
  Finding,
  StripeEvent,
  StripeInvoice,
  StripeSubscription,
  StripeWebhookEndpoint,
} from "./types";
import type { IndexedCsv } from "./csv-index";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";
import { detectD2 } from "./detectors/d2-webhook-delivery";
import {
  aggregatePaidByCustomer,
  classifyGhostStatus,
  detectD5,
  type GhostSubStatus,
} from "./detectors/d5-customer-existence";
import { detectD3 } from "./detectors/d3-subscription-state";
import { detectD6 } from "./detectors/d6-failed-payment";
import { detectD7 } from "./detectors/d7-period-end-drift";
import { detectD4 } from "./detectors/d4-plan-price";
import { detectD1 } from "./detectors/d1-webhook-silent-failure";
import { detectD8 } from "./detectors/d8-expired-coupon";
import { detectD9 } from "./detectors/d9-card-expiry";
import { detectD10 } from "./detectors/d10-uncollected-subscription";
import { derivePlanMap } from "./plan-map";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { computeTotalLeakageCents } from "./leakage";
import { chunk } from "@/lib/util/chunk";

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

export interface RunScanDeps {
  loadContext: (auditRunId: AuditRunId) => Promise<{
    workspaceId: WorkspaceId;
    auditId: AuditId;
    encryptedStripeKey: string;
    csvBlobRef: string | null;
    columnMapping: ColumnMapping | null;
    workspaceDisplayName: string | null;
    stripeAccountIdLast4: string;
  }>;
  decryptKey: (cipher: string) => Promise<string>;
  /** Download + decrypt + parse + index. `mapping` is the user-confirmed
   *  V1.6 column mapping, applied during parse. */
  loadCsv: (blobRef: string, mapping: ColumnMapping | null) => Promise<IndexedCsv>;
  buildStripeClient: (apiKey: string) => {
    listWebhookEndpoints: () => AsyncIterable<StripeWebhookEndpoint>;
    listEventsSince: (since: number) => AsyncIterable<StripeEvent>;
    listPaidInvoicesSince: (since: number) => AsyncIterable<StripeInvoice>;
    listSubscriptionsForCustomer: (
      customerId: string,
    ) => AsyncIterable<StripeSubscription>;
    listSubscriptionsCreatedSince: (
      since: number,
    ) => AsyncIterable<StripeSubscription>;
    /** D8/D9: every non-canceled subscription, expanded (discounts, default
     *  payment method, item prices). Key-only — no CSV dependency. */
    listActiveSubscriptions: () => AsyncIterable<StripeSubscription>;
  };
  /** Returns true if the row was transitioned (`pending` → `running`); false if the row was already in a terminal state and we should short-circuit. */
  markRunning: (auditRunId: AuditRunId) => Promise<boolean>;
  persistFindings: (args: {
    workspaceId: WorkspaceId;
    auditRunId: AuditRunId;
    findings: Finding[];
    observedEndpoints: Array<{
      endpoint: StripeWebhookEndpoint;
      successRatio30d: number;
      lastFailureAt: Date | null;
    }>;
    totalLeakageCents: number;
  }) => Promise<void>;
  markCompleted: (
    auditRunId: AuditRunId,
    counts: {
      findingsCount: number;
      totalLeakageCents: number;
      partialErrors: string[] | null;
    },
  ) => Promise<void>;
  markFailed: (auditRunId: AuditRunId, errorMessage: string) => Promise<void>;
  /** D4: persists the auto-derived plan_code → price_id map onto the audit row. Returns false if no row matched. */
  setAuditPlanMap: (auditId: AuditId, map: Record<string, PriceId>) => Promise<boolean>;
  now?: () => Date;
}

export interface RunScanResult {
  ok: boolean;
  findingsCount: number;
  totalLeakageCents: number;
  errorMessage?: string;
  /**
   * R4: per-detector-input failures that did NOT abort the whole audit.
   * D2 always runs even if these populate; CSV-dependent detectors
   * (D5/D3/D6/D7) skip silently when their inputs failed. Persisted to
   * `audit_runs.partial_errors` (C2); V1.5 dashboard will surface to user.
   */
  partialErrors?: string[];
}

export async function runScan(
  auditRunId: AuditRunId,
  deps: RunScanDeps,
): Promise<RunScanResult> {
  const now = deps.now ?? (() => new Date());
  const scanAt = now();

  let workspaceId: WorkspaceId;
  let auditId: AuditId;
  let apiKey: string;
  let csvBlobRef: string | null;
  let columnMapping: ColumnMapping | null;
  try {
    const ctx = await deps.loadContext(auditRunId);
    workspaceId = ctx.workspaceId;
    auditId = ctx.auditId;
    apiKey = await deps.decryptKey(ctx.encryptedStripeKey);
    csvBlobRef = ctx.csvBlobRef;
    columnMapping = ctx.columnMapping;
  } catch (err) {
    // /cso 2026-05-02 #1: scrub PII (Stripe IDs, restricted/secret keys,
    // emails) before this string lands in audit_runs.error_message — it's
    // returned verbatim by the polling endpoint and rendered on the status
    // page. Mirrors the iteration-8 C2 fix on partialErrors.
    const msg = scrubString(describeError(err));
    await safeMark(deps.markFailed, auditRunId, msg);
    return { ok: false, findingsCount: 0, totalLeakageCents: 0, errorMessage: msg };
  }

  const transitioned = await deps.markRunning(auditRunId);
  if (!transitioned) {
    // Inngest re-delivered `audit.run.requested` for a run that already
    // completed (or failed). Re-running would clobber findings_count and
    // total_leakage_cents with values from a different 90-day window.
    // eslint-disable-next-line no-console
    console.warn(
      "[runScan] retry on terminal-state audit_run — skipping",
      loggerSafe({ auditRunId }),
    );
    return { ok: true, findingsCount: 0, totalLeakageCents: 0 };
  }

  try {
    const client = deps.buildStripeClient(apiKey);
    const sinceEpoch =
      Math.floor(scanAt.getTime() / 1000) - NINETY_DAYS_SECONDS;

    // Phase 1a: D2 inputs are required. If endpoints OR events fail,
    // the audit fails (D2 is the only Stripe-only detector and the
    // baseline of every audit).
    const [endpoints, events] = await Promise.all([
      collect(client.listWebhookEndpoints()),
      collect(client.listEventsSince(sinceEpoch)),
    ]);

    // Phase 1b: CSV-dependent inputs. Failure here is degraded-mode,
    // not fatal — D2 still runs. Errors are logged via loggerSafe and
    // surfaced through RunScanResult.partialErrors.
    const partialErrors: string[] = [];
    const settle = await Promise.allSettled([
      csvBlobRef !== null
        ? deps.loadCsv(csvBlobRef, columnMapping)
        : Promise.resolve<IndexedCsv | null>(null),
      collect(client.listPaidInvoicesSince(sinceEpoch)),
      csvBlobRef !== null
        ? collect(client.listSubscriptionsCreatedSince(sinceEpoch))
        : Promise.resolve<StripeSubscription[]>([]),
      // Key-only pull (not CSV-gated) feeding D8/D9.
      collect(client.listActiveSubscriptions()),
    ]);
    const [csvSettled, invoicesSettled, subsSettled, activeSubsSettled] =
      settle;
    const indexedCsv =
      csvSettled.status === "fulfilled" ? csvSettled.value : null;
    const invoices: StripeInvoice[] =
      invoicesSettled.status === "fulfilled" ? invoicesSettled.value : [];
    const subscriptions: StripeSubscription[] =
      subsSettled.status === "fulfilled" ? subsSettled.value : [];
    const activeSubscriptions: StripeSubscription[] =
      activeSubsSettled.status === "fulfilled" ? activeSubsSettled.value : [];

    for (const [label, s] of [
      ["loadCsv", csvSettled],
      ["listPaidInvoicesSince", invoicesSettled],
      ["listSubscriptionsCreatedSince", subsSettled],
      ["listActiveSubscriptions", activeSubsSettled],
    ] as const) {
      if (s.status === "rejected") {
        // Scrub PII (Stripe IDs, keys, emails) embedded in error bodies
        // before pushing to partialErrors — this list is persisted to
        // audit_runs.partial_errors and surfaces in V1.5 dashboard.
        const msg = scrubString(`${label}: ${describeError(s.reason)}`);
        partialErrors.push(msg);
        // eslint-disable-next-line no-console
        console.warn(
          "[runScan] partial failure",
          loggerSafe({ auditRunId, label, error: msg }),
        );
      }
    }

    const d2 = detectD2({ workspaceId, auditRunId, endpoints, events, scanAt });
    const findings: Finding[] = [...d2.findings];
    let planMap: Record<string, PriceId> = {};

    // D8/D9 are key-only — run regardless of CSV, on the active-subs pull.
    const d8 = detectD8({
      workspaceId,
      auditRunId,
      subscriptions: activeSubscriptions,
      scanAt,
    });
    findings.push(...d8.findings);

    const d9 = detectD9({
      workspaceId,
      auditRunId,
      subscriptions: activeSubscriptions,
      scanAt,
    });
    findings.push(...d9.findings);

    // D10 is key-only too — flags past_due/unpaid subs (uncollected revenue)
    // straight from the active-subs pull, no CSV needed.
    const d10 = detectD10({
      workspaceId,
      auditRunId,
      subscriptions: activeSubscriptions,
      scanAt,
    });
    findings.push(...d10.findings);

    // D5/D3/D6/D7/D4 require CSV plus DIFFERENT Stripe inputs. Each gates on the
    // input it actually reads, so a failure on one pull only skips the detectors
    // that depend on it — not the whole CSV block (a windowed-subs 503 used to
    // suppress D5/D6/D7/D4 even though their inputs all succeeded).
    if (indexedCsv !== null) {
      // D5 reads the paid-invoices pull (+ per-customer ghost lookups).
      if (invoicesSettled.status === "fulfilled") {
        const aggregates = aggregatePaidByCustomer(invoices);
        const ghostIds: string[] = [];
        for (const agg of aggregates.values()) {
          if (!indexedCsv.byEmail.has(agg.email)) ghostIds.push(agg.customerId);
        }
        const ghost = await fetchSubStatusForCustomers(client, ghostIds);
        if (ghost.failedCount > 0) {
          // Degraded, not fatal: a per-customer lookup that exhausted retries
          // falls back to "one_time_only" (D5's default for a missing id)
          // instead of aborting the whole audit. Surfaced like the other
          // partial-pull failures.
          const msg = `listSubscriptionsForCustomer: ${ghost.failedCount} of ${ghostIds.length} ghost-status lookups failed (degraded to one-time)`;
          partialErrors.push(msg);
          // eslint-disable-next-line no-console
          console.warn(
            "[runScan] partial ghost-status failure",
            loggerSafe({
              auditRunId,
              failedCount: ghost.failedCount,
              total: ghostIds.length,
            }),
          );
        }
        const d5 = detectD5({
          workspaceId,
          auditRunId,
          aggregates,
          indexedCsv,
          ghostSubStatus: ghost.statuses,
        });
        findings.push(...d5.findings);
      }

      // D3 has TWO directions needing DIFFERENT pulls:
      //  - "phantom" (Stripe canceled + CSV active) needs CANCELED subs, which
      //    only the windowed created-since pull carries (the active pull omits
      //    canceled subs).
      //  - "leaked_service" (Stripe active + CSV canceled — the CRITICAL
      //    refund-liability direction) needs ACTIVE subs INCLUDING those created
      //    before the 90d window, which only the unwindowed active pull carries.
      //    Feeding D3 the windowed pull alone made it blind to every active sub
      //    older than 90 days (the majority for any mature SaaS).
      // Feed D3 the union of both, deduped by id. Both pulls expand
      // data.customer, so the CSV match works on either source. Run if EITHER
      // pull is available so a single failed pull only narrows coverage.
      if (
        subsSettled.status === "fulfilled" ||
        activeSubsSettled.status === "fulfilled"
      ) {
        const d3SubsById = new Map<string, StripeSubscription>();
        for (const s of subscriptions) d3SubsById.set(s.id, s);
        for (const s of activeSubscriptions) {
          if (!d3SubsById.has(s.id)) d3SubsById.set(s.id, s);
        }
        const d3 = detectD3({
          workspaceId,
          auditRunId,
          subscriptions: [...d3SubsById.values()],
          indexedCsv,
        });
        findings.push(...d3.findings);
      }

      // D6/D7/D4 compare the CSV against CURRENT subscription state and only
      // act on non-canceled subs (dunning / period / plan-price). Read them off
      // the unwindowed active-subs pull so long-standing drift on subs created
      // before the 90d window is still caught — the activeSubscriptions set is a
      // superset of what these would have seen in the windowed pull (it drops
      // only canceled-recent subs, which none of D6/D7/D4 act on). The plan map
      // is derived from the same set for consistency.
      if (activeSubsSettled.status === "fulfilled") {
        const d6 = detectD6({
          workspaceId,
          auditRunId,
          subscriptions: activeSubscriptions,
          indexedCsv,
        });
        findings.push(...d6.findings);

        const d7 = detectD7({
          workspaceId,
          auditRunId,
          subscriptions: activeSubscriptions,
          indexedCsv,
        });
        findings.push(...d7.findings);

        planMap = derivePlanMap(indexedCsv, activeSubscriptions);
        const d4 = detectD4({
          workspaceId,
          auditRunId,
          subscriptions: activeSubscriptions,
          indexedCsv,
          planMap,
        });
        findings.push(...d4.findings);
      }
    }

    // D1 runs last (§7.4 order). Branches internally on CSV presence: with-CSV
    // path joins per-event mismatches; without-CSV path emits per-event
    // partial-confidence findings on stuck pending_webhooks.
    const d1 = detectD1({
      workspaceId,
      auditRunId,
      events,
      indexedCsv,
      // Cross-check events against current Stripe state to suppress stale
      // superseded events (resubscribe / trial-convert / dunning-recovery).
      activeSubscriptions,
      scanAt,
    });
    findings.push(...d1.findings);

    const totalLeakageCents = computeTotalLeakageCents(findings);

    await deps.persistFindings({
      workspaceId,
      auditRunId,
      findings,
      observedEndpoints: d2.observed,
      totalLeakageCents,
    });

    await deps.markCompleted(auditRunId, {
      findingsCount: findings.length,
      totalLeakageCents,
      partialErrors: partialErrors.length > 0 ? partialErrors : null,
    });

    // Best-effort side-cache: a transient DB error here must not retroactively
    // fail an otherwise-successful run, so we run after markCompleted and
    // swallow the throw.
    if (Object.keys(planMap).length > 0) {
      try {
        const ok = await deps.setAuditPlanMap(auditId, planMap);
        if (!ok) {
          // eslint-disable-next-line no-console
          console.warn(
            "[runScan] setAuditPlanMap matched 0 rows",
            loggerSafe({ auditRunId, auditId }),
          );
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn(
          "[runScan] setAuditPlanMap threw post-markCompleted",
          loggerSafe({ auditRunId, error: describeError(err) }),
        );
      }
    }

    return {
      ok: true,
      findingsCount: findings.length,
      totalLeakageCents,
      ...(partialErrors.length > 0 ? { partialErrors } : {}),
    };
  } catch (err) {
    // /cso 2026-05-02 #1: scrub before persistence (see top-of-handler note).
    const msg = scrubString(describeError(err));
    await safeMark(deps.markFailed, auditRunId, msg);
    return { ok: false, findingsCount: 0, totalLeakageCents: 0, errorMessage: msg };
  }
}

// C11: cap parallelism at JS layer too. Bottleneck rate-limits the actual
// HTTP fetches, but unbounded Promise.all over 1k+ ghost customers
// allocates 1k async iterators each holding fetch state — memory pressure
// scales with ghost count, not concurrency cap.
const GHOST_FANOUT_CONCURRENCY = 10;

async function fetchSubStatusForCustomers(
  client: {
    listSubscriptionsForCustomer: (
      id: string,
    ) => AsyncIterable<StripeSubscription>;
  },
  customerIds: readonly string[],
): Promise<{ statuses: Map<string, GhostSubStatus>; failedCount: number }> {
  const statuses = new Map<string, GhostSubStatus>();
  let failedCount = 0;
  for (const batch of chunk(customerIds, GHOST_FANOUT_CONCURRENCY)) {
    // allSettled, NOT all: this is a CSV-secondary fan-out, so one customer's
    // lookup that exhausts retries must degrade ONLY that customer (D5 defaults
    // a missing id to "one_time_only") rather than reject and abort the whole
    // audit — which would discard every already-computed finding.
    const settled = await Promise.allSettled(
      batch.map(async (id) => {
        const seen: StripeSubscription["status"][] = [];
        for await (const sub of client.listSubscriptionsForCustomer(id)) {
          seen.push(sub.status);
        }
        return [id, classifyGhostStatus(seen)] as const;
      }),
    );
    for (const r of settled) {
      if (r.status === "fulfilled") {
        statuses.set(r.value[0], r.value[1]);
      } else {
        failedCount += 1;
      }
    }
  }
  return { statuses, failedCount };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

async function safeMark(
  fn: (id: AuditRunId, msg: string) => Promise<void>,
  id: AuditRunId,
  msg: string,
): Promise<void> {
  try {
    await fn(id, msg);
  } catch {
    // failed-marking failures are best-effort; caller has the structured failure.
  }
}
