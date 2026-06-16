// src/app/account/account-data.test.ts

import { describe, expect, it, vi } from "vitest";
import {
  loadAccountSnapshot,
  nextNightlyTickFrom,
  NoWorkspaceError,
  type AccountDataDeps,
} from "./account-data";
import {
  AuditId,
  AuditRunId,
  UserId,
  WorkspaceId,
  type DriftCategory,
  type DriftSeverity,
} from "@/lib/types/brand";
import type {
  DriftFinding,
  MonitorJob,
  Subscription,
  Workspace,
} from "@/lib/db/schema";

function mkWorkspace(over: Partial<Workspace> = {}): Workspace {
  return {
    id: WorkspaceId("ws-1"),
    ownerUserId: UserId("user-1"),
    displayName: null,
    stripeKeyEncrypted: "encrypted",
    stripeAccountId: null,
    slackWebhookUrlEncrypted: null,
    plan: "monitor",
    ourStripeSubscriptionId: null,
    deletedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    ...over,
  } as Workspace;
}

function mkSub(over: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-row-1",
    workspaceId: WorkspaceId("ws-1"),
    stripeCustomerId: "cus_x" as Subscription["stripeCustomerId"],
    stripeSubscriptionId: "sub_x" as Subscription["stripeSubscriptionId"],
    status: "trialing",
    currentPeriodEnd: null,
    trialEnd: new Date("2026-05-28T00:00:00Z"),
    cancelAtPeriodEnd: false,
    priceId: null,
    createdAt: new Date("2026-05-14T00:00:00Z"),
    ...over,
  } as Subscription;
}

function mkJob(over: Partial<MonitorJob> = {}): MonitorJob {
  return {
    id: "job-1",
    workspaceId: WorkspaceId("ws-1"),
    kind: "nightly_full_scan",
    inngestRunId: null,
    newFindingsCount: 2,
    status: "completed",
    digestSentAt: new Date("2026-05-14T06:05:00Z"),
    createdAt: new Date("2026-05-14T06:00:00Z"),
    ...over,
  } as MonitorJob;
}

function mkFinding(over: Partial<DriftFinding> = {}): DriftFinding {
  return {
    id: "find-1",
    auditRunId: AuditRunId("run-1"),
    workspaceId: WorkspaceId("ws-1"),
    category: "D3" as DriftCategory,
    severity: "high" as DriftSeverity,
    stripeObjectType: "subscription",
    stripeObjectId: "sub_abc",
    csvRowExternalId: "ext-1",
    stripeValue: null,
    csvValue: null,
    dollarImpactCents: 2900,
    explanation: "drift",
    dedupeKey: "D3|sub_abc|ext-1|state",
    dedupedFindingId: null,
    acknowledgedAt: null,
    dismissedAt: null,
    createdAt: new Date("2026-05-14T06:01:00Z"),
    ...over,
  } as DriftFinding;
}

function stubDeps(over: Partial<AccountDataDeps> = {}): AccountDataDeps {
  return {
    getWorkspace: vi.fn(async () => mkWorkspace()),
    getSubscription: vi.fn(async () => mkSub()),
    getLatestAuditId: vi.fn(async () => AuditId("audit-1")),
    getCsvOnFileAt: vi.fn(async () => new Date("2026-05-14T06:00:00Z")),
    getLastMonitorJob: vi.fn(async () => mkJob()),
    getLatestCompletedRunId: vi.fn(async () => AuditRunId("run-1")),
    getTopFindings: vi.fn(async () => [mkFinding()]),
    getRecentAuditRuns: vi.fn(async () => [
      {
        id: AuditRunId("run-1"),
        findingsCount: 3,
        totalLeakageCents: 5000,
        createdAt: new Date("2026-05-14T06:00:00Z"),
      },
    ]),
    ...over,
  };
}

describe("nextNightlyTickFrom", () => {
  it("returns today 06:00 UTC if now is before that", () => {
    const now = new Date("2026-05-14T03:00:00Z");
    expect(nextNightlyTickFrom(now).toISOString()).toBe(
      "2026-05-14T06:00:00.000Z",
    );
  });

  it("rolls over to tomorrow if now is at-or-past 06:00 UTC", () => {
    const now = new Date("2026-05-14T06:00:00Z");
    expect(nextNightlyTickFrom(now).toISOString()).toBe(
      "2026-05-15T06:00:00.000Z",
    );
  });

  it("rolls over correctly at 23:59 UTC", () => {
    const now = new Date("2026-05-14T23:59:00Z");
    expect(nextNightlyTickFrom(now).toISOString()).toBe(
      "2026-05-15T06:00:00.000Z",
    );
  });
});

describe("loadAccountSnapshot", () => {
  it("returns full snapshot for a workspace with an audit + findings", async () => {
    const out = await loadAccountSnapshot(
      UserId("user-1"),
      stubDeps(),
      new Date("2026-05-14T03:00:00Z"),
    );
    expect(out.workspace.id).toBe("ws-1");
    expect(out.subscription?.status).toBe("trialing");
    expect(out.hasAudit).toBe(true);
    expect(out.lastMonitorJob?.id).toBe("job-1");
    expect(out.latestAuditRunId).toBe("run-1");
    expect(out.topFindings).toHaveLength(1);
    expect(out.auditHistory).toHaveLength(1);
    expect(out.nextScanAt.toISOString()).toBe("2026-05-14T06:00:00.000Z");
  });

  it("surfaces the completed-audit history, newest first", async () => {
    const out = await loadAccountSnapshot(
      UserId("user-1"),
      stubDeps({
        getRecentAuditRuns: vi.fn(async () => [
          {
            id: AuditRunId("run-2"),
            findingsCount: 1,
            totalLeakageCents: 1200,
            createdAt: new Date("2026-05-20T06:00:00Z"),
          },
          {
            id: AuditRunId("run-1"),
            findingsCount: 3,
            totalLeakageCents: 5000,
            createdAt: new Date("2026-05-14T06:00:00Z"),
          },
        ]),
      }),
    );
    expect(out.auditHistory).toHaveLength(2);
    expect(out.auditHistory[0]?.id).toBe("run-2");
    expect(out.auditHistory[1]?.id).toBe("run-1");
  });

  it("throws NoWorkspaceError when the user has no workspace", async () => {
    await expect(
      loadAccountSnapshot(
        UserId("user-1"),
        stubDeps({ getWorkspace: vi.fn(async () => null) }),
      ),
    ).rejects.toBeInstanceOf(NoWorkspaceError);
  });

  it("skips findings query for a stub workspace with no audit", async () => {
    const getTopFindings = vi.fn(async () => []);
    const out = await loadAccountSnapshot(
      UserId("user-1"),
      stubDeps({
        getLatestAuditId: vi.fn(async () => null),
        getLastMonitorJob: vi.fn(async () => null),
        getLatestCompletedRunId: vi.fn(async () => null),
        getTopFindings,
      }),
    );
    expect(out.hasAudit).toBe(false);
    expect(out.lastMonitorJob).toBeNull();
    expect(out.latestAuditRunId).toBeNull();
    expect(out.topFindings).toEqual([]);
    expect(getTopFindings).not.toHaveBeenCalled();
  });

  it("handles a missing subscription gracefully (webhook race)", async () => {
    const out = await loadAccountSnapshot(
      UserId("user-1"),
      stubDeps({ getSubscription: vi.fn(async () => null) }),
    );
    expect(out.subscription).toBeNull();
    expect(out.hasAudit).toBe(true);
  });

  it("handles an audit-but-no-completed-run state (run still pending)", async () => {
    const out = await loadAccountSnapshot(
      UserId("user-1"),
      stubDeps({
        getLatestCompletedRunId: vi.fn(async () => null),
        getTopFindings: vi.fn(async () => []),
      }),
    );
    expect(out.hasAudit).toBe(true);
    expect(out.latestAuditRunId).toBeNull();
  });
});
