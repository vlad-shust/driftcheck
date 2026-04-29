// src/lib/recon/run-scan.ts
//
// Detector run order pinned (§7.4): D2 → D5 → D3 → D6 → D7 → D4 → D1.

import type { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type {
  Finding,
  StripeEvent,
  StripeInvoice,
  StripeSubscription,
  StripeWebhookEndpoint,
} from "./types";
import type { IndexedCsv } from "./csv-index";
import { detectD2 } from "./detectors/d2-webhook-delivery";
import {
  aggregatePaidByCustomer,
  classifyGhostStatus,
  detectD5,
  type GhostSubStatus,
} from "./detectors/d5-customer-existence";
import { detectD3 } from "./detectors/d3-subscription-state";
import { describeError } from "@/lib/errors/describe";

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

export interface RunScanDeps {
  loadContext: (auditRunId: AuditRunId) => Promise<{
    workspaceId: WorkspaceId;
    encryptedStripeKey: string;
    csvBlobRef: string | null;
  }>;
  decryptKey: (cipher: string) => Promise<string>;
  /** Download + decrypt + parse + index. Returns null only if blobRef is null. */
  loadCsv: (blobRef: string) => Promise<IndexedCsv>;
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
  };
  markRunning: (auditRunId: AuditRunId) => Promise<void>;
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
    counts: { findingsCount: number; totalLeakageCents: number },
  ) => Promise<void>;
  markFailed: (auditRunId: AuditRunId, errorMessage: string) => Promise<void>;
  now?: () => Date;
}

export interface RunScanResult {
  ok: boolean;
  findingsCount: number;
  totalLeakageCents: number;
  errorMessage?: string;
}

export async function runScan(
  auditRunId: AuditRunId,
  deps: RunScanDeps,
): Promise<RunScanResult> {
  const now = deps.now ?? (() => new Date());
  const scanAt = now();

  let workspaceId: WorkspaceId;
  let apiKey: string;
  let csvBlobRef: string | null;
  try {
    const ctx = await deps.loadContext(auditRunId);
    workspaceId = ctx.workspaceId;
    apiKey = await deps.decryptKey(ctx.encryptedStripeKey);
    csvBlobRef = ctx.csvBlobRef;
  } catch (err) {
    const msg = describeError(err);
    await safeMark(deps.markFailed, auditRunId, msg);
    return { ok: false, findingsCount: 0, totalLeakageCents: 0, errorMessage: msg };
  }

  await deps.markRunning(auditRunId);

  try {
    const client = deps.buildStripeClient(apiKey);
    const sinceEpoch =
      Math.floor(scanAt.getTime() / 1000) - NINETY_DAYS_SECONDS;

    // Subs pull is conditional on CSV — D3 needs a CSV row to compare against.
    const [endpoints, events, invoices, indexedCsv, subscriptions] =
      await Promise.all([
        collect(client.listWebhookEndpoints()),
        collect(client.listEventsSince(sinceEpoch)),
        collect(client.listPaidInvoicesSince(sinceEpoch)),
        csvBlobRef !== null
          ? deps.loadCsv(csvBlobRef)
          : Promise.resolve(null),
        csvBlobRef !== null
          ? collect(client.listSubscriptionsCreatedSince(sinceEpoch))
          : Promise.resolve<StripeSubscription[]>([]),
      ]);

    const d2 = detectD2({ workspaceId, auditRunId, endpoints, events, scanAt });
    const findings: Finding[] = [...d2.findings];

    if (indexedCsv !== null) {
      // Single aggregation pass shared with detectD5 — keeps "what is a
      // ghost?" defined in the detector, not duplicated here.
      const aggregates = aggregatePaidByCustomer(invoices);
      const ghostIds: string[] = [];
      for (const agg of aggregates.values()) {
        if (!indexedCsv.byEmail.has(agg.email)) ghostIds.push(agg.customerId);
      }
      // N+1 sub lookups by design (N typically <100; one Stripe call per ghost).
      const ghostSubStatus = await fetchSubStatusForCustomers(client, ghostIds);
      const d5 = detectD5({
        workspaceId,
        auditRunId,
        aggregates,
        indexedCsv,
        ghostSubStatus,
      });
      findings.push(...d5.findings);

      const d3 = detectD3({
        workspaceId,
        auditRunId,
        subscriptions,
        indexedCsv,
      });
      findings.push(...d3.findings);
    }

    const totalLeakageCents = findings
      .filter((f) => f.severity === "critical" || f.severity === "high")
      .reduce((acc, f) => acc + f.dollarImpactCents, 0);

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
    });

    return { ok: true, findingsCount: findings.length, totalLeakageCents };
  } catch (err) {
    const msg = describeError(err);
    await safeMark(deps.markFailed, auditRunId, msg);
    return { ok: false, findingsCount: 0, totalLeakageCents: 0, errorMessage: msg };
  }
}

async function fetchSubStatusForCustomers(
  client: {
    listSubscriptionsForCustomer: (
      id: string,
    ) => AsyncIterable<StripeSubscription>;
  },
  customerIds: readonly string[],
): Promise<Map<string, GhostSubStatus>> {
  const result = new Map<string, GhostSubStatus>();
  await Promise.all(
    customerIds.map(async (id) => {
      const statuses: StripeSubscription["status"][] = [];
      for await (const sub of client.listSubscriptionsForCustomer(id)) {
        statuses.push(sub.status);
      }
      result.set(id, classifyGhostStatus(statuses));
    }),
  );
  return result;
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
