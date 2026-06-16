// src/app/account/account-data.ts
//
// Pure loader for the /account snapshot. One round-trip-per-field DB
// reads — Phase 1 doesn't have enough rows to justify a JOIN sprawl, and
// each query is itself indexed (workspace_id, then a small ORDER BY).
//
// Stub-workspace safe: a workspace that paid before running an audit has
// no audit row + no findings; this returns sensible nulls so the page
// can render a "run your first audit" prompt instead of a blank slate.

import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  auditRuns,
  audits,
  driftFindings,
  monitorJobs,
  workspaces,
  type DriftFinding,
  type MonitorJob,
  type Subscription,
  type Workspace,
} from "@/lib/db/schema";
import { getSubscriptionForUser } from "@/lib/billing/portal";
import {
  AuditId,
  AuditRunId,
  WorkspaceId,
  type UserId,
} from "@/lib/types/brand";

export interface AccountSnapshot {
  workspace: Workspace;
  subscription: Subscription | null;
  hasAudit: boolean;
  /** When the workspace's most recent CSV-bearing audit was uploaded — the
   *  snapshot the nightly monitor reconciles against. `null` when no CSV is
   *  on file (key-only audits). Lets /account confirm the CSV is saved so the
   *  empty re-upload input doesn't read as "your CSV was lost". */
  csvOnFileAt: Date | null;
  /** Most recent successful monitor scan, if any. */
  lastMonitorJob: MonitorJob | null;
  /** Next nightly tick from `now`. Cron is `0 6 * * *` UTC. */
  nextScanAt: Date;
  /** AuditRunId of the most recent successful run — V1 free audit or cron. */
  latestAuditRunId: AuditRunId | null;
  /** Top 5 unack'd, undismissed findings, severity DESC then createdAt DESC. */
  topFindings: DriftFinding[];
  /** Completed audit runs for this workspace, newest first — the run history
   *  surfaced on /account so a returning user sees every audit they've run. */
  auditHistory: AuditRunSummary[];
}

/** One row in the /account audit-history list. */
export interface AuditRunSummary {
  id: AuditRunId;
  findingsCount: number;
  totalLeakageCents: number;
  createdAt: Date;
}

export interface AccountDataDeps {
  getWorkspace: (userId: UserId) => Promise<Workspace | null>;
  /** User-scoped (not workspace-scoped): resolves the subscription across all
   *  of the user's workspaces so a sub on an older workspace still surfaces. */
  getSubscription: (userId: UserId) => Promise<Subscription | null>;
  getLatestAuditId: (workspaceId: WorkspaceId) => Promise<AuditId | null>;
  /** createdAt of the most recent audit that has a CSV stored, or null. */
  getCsvOnFileAt: (workspaceId: WorkspaceId) => Promise<Date | null>;
  getLastMonitorJob: (
    workspaceId: WorkspaceId,
  ) => Promise<MonitorJob | null>;
  getLatestCompletedRunId: (
    workspaceId: WorkspaceId,
  ) => Promise<AuditRunId | null>;
  getTopFindings: (
    workspaceId: WorkspaceId,
    limit: number,
  ) => Promise<DriftFinding[]>;
  getRecentAuditRuns: (
    workspaceId: WorkspaceId,
    limit: number,
  ) => Promise<AuditRunSummary[]>;
}

export class NoWorkspaceError extends Error {
  constructor() {
    super("no workspace for user");
    this.name = "NoWorkspaceError";
  }
}

const TOP_FINDINGS_LIMIT = 5;
const AUDIT_HISTORY_LIMIT = 12;

export function nextNightlyTickFrom(now: Date): Date {
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      6,
      0,
      0,
      0,
    ),
  );
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

export async function loadAccountSnapshot(
  userId: UserId,
  deps: AccountDataDeps,
  now: Date = new Date(),
): Promise<AccountSnapshot> {
  const workspace = await deps.getWorkspace(userId);
  if (!workspace) throw new NoWorkspaceError();
  const workspaceId = WorkspaceId(workspace.id);

  const [
    subscription,
    latestAuditId,
    lastMonitorJob,
    latestRunId,
    auditHistory,
    csvOnFileAt,
  ] = await Promise.all([
    deps.getSubscription(userId),
    deps.getLatestAuditId(workspaceId),
    deps.getLastMonitorJob(workspaceId),
    deps.getLatestCompletedRunId(workspaceId),
    deps.getRecentAuditRuns(workspaceId, AUDIT_HISTORY_LIMIT),
    deps.getCsvOnFileAt(workspaceId),
  ]);

  const topFindings = latestAuditId
    ? await deps.getTopFindings(workspaceId, TOP_FINDINGS_LIMIT)
    : [];

  return {
    workspace,
    subscription,
    hasAudit: latestAuditId !== null,
    csvOnFileAt,
    lastMonitorJob,
    nextScanAt: nextNightlyTickFrom(now),
    latestAuditRunId: latestRunId,
    topFindings,
    auditHistory,
  };
}

/** Drizzle-backed defaults. Page imports these; tests pass mocks. */
export function defaultAccountDataDeps(): AccountDataDeps {
  return {
    getWorkspace: async (userId) => {
      const db = getDb();
      const rows = await db
        .select()
        .from(workspaces)
        .where(
          and(eq(workspaces.ownerUserId, userId), isNull(workspaces.deletedAt)),
        )
        .orderBy(desc(workspaces.createdAt))
        .limit(1);
      return rows[0] ?? null;
    },
    getSubscription: async (userId) => getSubscriptionForUser(userId),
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
    getCsvOnFileAt: async (workspaceId) => {
      const db = getDb();
      const rows = await db
        .select({ createdAt: audits.createdAt })
        .from(audits)
        .where(
          and(
            eq(audits.workspaceId, workspaceId),
            isNotNull(audits.csvBlobRef),
          ),
        )
        .orderBy(desc(audits.createdAt))
        .limit(1);
      return rows[0]?.createdAt ?? null;
    },
    getLastMonitorJob: async (workspaceId) => {
      const db = getDb();
      const rows = await db
        .select()
        .from(monitorJobs)
        .where(
          and(
            eq(monitorJobs.workspaceId, workspaceId),
            eq(monitorJobs.kind, "nightly_full_scan"),
          ),
        )
        .orderBy(desc(monitorJobs.createdAt))
        .limit(1);
      return rows[0] ?? null;
    },
    getLatestCompletedRunId: async (workspaceId) => {
      const db = getDb();
      const rows = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .innerJoin(audits, eq(audits.id, auditRuns.auditId))
        .where(
          and(
            eq(audits.workspaceId, workspaceId),
            eq(auditRuns.status, "completed"),
          ),
        )
        .orderBy(desc(auditRuns.createdAt))
        .limit(1);
      const r = rows[0];
      return r ? AuditRunId(r.id) : null;
    },
    getTopFindings: async (workspaceId, limit) => {
      const db = getDb();
      // severity ordered numerically (critical>high>medium>low). CASE is
      // index-friendly enough at our row counts; if the findings table
      // grows we add a `severity_rank smallint` column.
      return db
        .select()
        .from(driftFindings)
        .where(
          and(
            eq(driftFindings.workspaceId, workspaceId),
            isNull(driftFindings.acknowledgedAt),
            isNull(driftFindings.dismissedAt),
          ),
        )
        .orderBy(
          sql`CASE ${driftFindings.severity}
                WHEN 'critical' THEN 4
                WHEN 'high' THEN 3
                WHEN 'medium' THEN 2
                WHEN 'low' THEN 1
                ELSE 0
              END DESC`,
          desc(driftFindings.createdAt),
        )
        .limit(limit);
    },
    getRecentAuditRuns: async (workspaceId, limit) => {
      const db = getDb();
      // Only `completed` runs — they have a viewable report at /audits/{id}.
      // Excludes `pending` (incl. orphaned unpaid runs from a canceled checkout)
      // and `running`/`failed`, which aren't a meaningful "past audit".
      const rows = await db
        .select({
          id: auditRuns.id,
          findingsCount: auditRuns.findingsCount,
          totalLeakageCents: auditRuns.totalLeakageCents,
          createdAt: auditRuns.createdAt,
        })
        .from(auditRuns)
        .innerJoin(audits, eq(audits.id, auditRuns.auditId))
        .where(
          and(
            eq(audits.workspaceId, workspaceId),
            eq(auditRuns.status, "completed"),
          ),
        )
        .orderBy(desc(auditRuns.createdAt))
        .limit(limit);
      return rows.map((r) => ({
        id: AuditRunId(r.id),
        findingsCount: r.findingsCount,
        totalLeakageCents: Number(r.totalLeakageCents),
        createdAt: r.createdAt,
      }));
    },
  };
}
