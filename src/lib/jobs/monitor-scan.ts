// src/lib/jobs/monitor-scan.ts
//
// Per-workspace monitor scan orchestration. Called from the
// `monitor.scan.requested` Inngest handler (one event per workspace,
// fanned out by the nightly tick).
//
// Flow:
//   1. Resolve the latest audit row for the workspace (its CSV is what
//      we scan against). Skip the workspace if it has no audit yet —
//      should not happen for eligible workspaces, but defensive.
//   2. Create a new `audit_runs` row with trigger=cron_nightly.
//   3. Create a `monitor_jobs` row keyed by the Inngest run id.
//   4. Invoke the existing recon pipeline (`runScan`) — same deps as V1.
//   5. Update `monitor_jobs` with status + newFindingsCount.
//
// Function-level DI for testability. Production wires drizzle + the
// existing recon deps; tests pass mocks.

import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { audits, auditRuns, monitorJobs } from "@/lib/db/schema";
import {
  AuditId,
  AuditRunId,
  WorkspaceId,
} from "@/lib/types/brand";
import type { RunScanDeps, RunScanResult } from "@/lib/recon/run-scan";
import { loggerSafe } from "@/lib/log/safe";

export interface MonitorScanDeps {
  getLatestAuditId: (workspaceId: WorkspaceId) => Promise<AuditId | null>;
  createMonitorAuditRun: (auditId: AuditId) => Promise<AuditRunId>;
  insertMonitorJob: (args: {
    workspaceId: WorkspaceId;
    inngestRunId: string | null;
  }) => Promise<string>;
  finishMonitorJob: (args: {
    monitorJobId: string;
    status: "completed" | "failed";
    newFindingsCount: number;
    errorMessage: string | null;
  }) => Promise<void>;
  runScan: (auditRunId: AuditRunId) => Promise<RunScanResult>;
}

export type MonitorScanOutcome =
  | { kind: "no_audit" }
  | {
      kind: "completed";
      auditRunId: AuditRunId;
      monitorJobId: string;
      findingsCount: number;
    }
  | {
      kind: "failed";
      auditRunId: AuditRunId;
      monitorJobId: string;
      errorMessage: string;
    };

export async function runMonitorScan(
  workspaceId: WorkspaceId,
  inngestRunId: string | null,
  deps: MonitorScanDeps,
): Promise<MonitorScanOutcome> {
  const auditId = await deps.getLatestAuditId(workspaceId);
  if (!auditId) {
    // eslint-disable-next-line no-console
    console.warn(
      "[monitor] workspace has no audit — skipping scan",
      loggerSafe({ workspaceId }),
    );
    return { kind: "no_audit" };
  }

  const auditRunId = await deps.createMonitorAuditRun(auditId);
  const monitorJobId = await deps.insertMonitorJob({
    workspaceId,
    inngestRunId,
  });

  const result = await deps.runScan(auditRunId);

  if (result.ok) {
    await deps.finishMonitorJob({
      monitorJobId,
      status: "completed",
      newFindingsCount: result.findingsCount,
      errorMessage: null,
    });
    return {
      kind: "completed",
      auditRunId,
      monitorJobId,
      findingsCount: result.findingsCount,
    };
  }

  await deps.finishMonitorJob({
    monitorJobId,
    status: "failed",
    newFindingsCount: 0,
    errorMessage: result.errorMessage ?? "unknown",
  });
  return {
    kind: "failed",
    auditRunId,
    monitorJobId,
    errorMessage: result.errorMessage ?? "unknown",
  };
}

/** Drizzle-backed defaults. The recon runScan invocation is wired by the
 *  Inngest handler since it needs process.env + the Stripe client factory. */
export function defaultMonitorScanDeps(
  runScanImpl: (auditRunId: AuditRunId) => Promise<RunScanResult>,
): MonitorScanDeps {
  return {
    getLatestAuditId: async (workspaceId) => {
      const db = getDb();
      const rows = await db
        .select({ id: audits.id })
        .from(audits)
        .where(eq(audits.workspaceId, workspaceId))
        .orderBy(desc(audits.createdAt))
        .limit(1);
      const r = rows[0];
      return r ? AuditId(r.id) : null;
    },
    createMonitorAuditRun: async (auditId) => {
      const db = getDb();
      const rows = await db
        .insert(auditRuns)
        .values({
          auditId,
          trigger: "cron_nightly",
          status: "pending",
        })
        .returning({ id: auditRuns.id });
      const r = rows[0];
      if (!r) throw new Error("[monitor] audit_run insert returned no row");
      return AuditRunId(r.id);
    },
    insertMonitorJob: async ({ workspaceId, inngestRunId }) => {
      const db = getDb();
      const rows = await db
        .insert(monitorJobs)
        .values({
          workspaceId,
          kind: "nightly_full_scan",
          inngestRunId,
          status: "running",
        })
        .returning({ id: monitorJobs.id });
      const r = rows[0];
      if (!r) throw new Error("[monitor] monitor_job insert returned no row");
      return r.id;
    },
    finishMonitorJob: async ({
      monitorJobId,
      status,
      newFindingsCount,
    }) => {
      const db = getDb();
      await db
        .update(monitorJobs)
        .set({ status, newFindingsCount })
        .where(eq(monitorJobs.id, monitorJobId));
    },
    runScan: runScanImpl,
  };
}

export type { RunScanDeps };
