// src/lib/jobs/monitor-scan.test.ts

import { describe, expect, it, vi } from "vitest";
import { runMonitorScan, type MonitorScanDeps } from "./monitor-scan";
import {
  AuditId,
  AuditRunId,
  WorkspaceId,
} from "@/lib/types/brand";
import type { RunScanResult } from "@/lib/recon/run-scan";

const WS = WorkspaceId("11111111-0000-0000-0000-000000000001");
const AUDIT = AuditId("aaaaaaaa-0000-0000-0000-000000000001");
const RUN = AuditRunId("bbbbbbbb-0000-0000-0000-000000000001");
const JOB = "cccccccc-0000-0000-0000-000000000001";
const INNGEST_RUN = "ing_run_xyz";

function mockDeps(opts: {
  hasAudit?: boolean;
  scanResult?: RunScanResult;
} = {}): { deps: MonitorScanDeps; spies: MonitorScanDeps } {
  const deps: MonitorScanDeps = {
    getLatestAuditId: vi.fn(async (_wsId: WorkspaceId) =>
      opts.hasAudit === false ? null : AUDIT,
    ),
    createMonitorAuditRun: vi.fn(async (_aid: AuditId) => RUN),
    insertMonitorJob: vi.fn(async (_args) => JOB),
    finishMonitorJob: vi.fn(async (_args) => undefined),
    runScan: vi.fn(
      async (_arid: AuditRunId) =>
        opts.scanResult ?? {
          ok: true,
          findingsCount: 3,
          totalLeakageCents: 12000,
        },
    ),
  };
  return { deps, spies: deps };
}

describe("runMonitorScan — happy path", () => {
  it("creates audit_run + monitor_job, runs scan, marks completed", async () => {
    const { deps, spies } = mockDeps();
    const out = await runMonitorScan(WS, INNGEST_RUN, deps);
    expect(out).toEqual({
      kind: "completed",
      auditRunId: RUN,
      monitorJobId: JOB,
      findingsCount: 3,
    });
    expect(spies.createMonitorAuditRun).toHaveBeenCalledWith(AUDIT);
    expect(spies.insertMonitorJob).toHaveBeenCalledWith({
      workspaceId: WS,
      inngestRunId: INNGEST_RUN,
    });
    expect(spies.runScan).toHaveBeenCalledWith(RUN);
    expect(spies.finishMonitorJob).toHaveBeenCalledWith({
      monitorJobId: JOB,
      status: "completed",
      newFindingsCount: 3,
      errorMessage: null,
    });
  });
});

describe("runMonitorScan — skips workspaces without an audit", () => {
  it("returns no_audit and does no inserts", async () => {
    const { deps, spies } = mockDeps({ hasAudit: false });
    const out = await runMonitorScan(WS, INNGEST_RUN, deps);
    expect(out).toEqual({ kind: "no_audit" });
    expect(spies.createMonitorAuditRun).not.toHaveBeenCalled();
    expect(spies.insertMonitorJob).not.toHaveBeenCalled();
    expect(spies.runScan).not.toHaveBeenCalled();
    expect(spies.finishMonitorJob).not.toHaveBeenCalled();
  });
});

describe("runMonitorScan — failed scan", () => {
  it("marks monitor_job failed with the error message", async () => {
    const { deps, spies } = mockDeps({
      scanResult: {
        ok: false,
        findingsCount: 0,
        totalLeakageCents: 0,
        errorMessage: "stripe auth failed",
      },
    });
    const out = await runMonitorScan(WS, INNGEST_RUN, deps);
    expect(out).toEqual({
      kind: "failed",
      auditRunId: RUN,
      monitorJobId: JOB,
      errorMessage: "stripe auth failed",
    });
    expect(spies.finishMonitorJob).toHaveBeenCalledWith({
      monitorJobId: JOB,
      status: "failed",
      newFindingsCount: 0,
      errorMessage: "stripe auth failed",
    });
  });

  it("substitutes 'unknown' when scan returns no errorMessage", async () => {
    const { deps, spies } = mockDeps({
      scanResult: { ok: false, findingsCount: 0, totalLeakageCents: 0 },
    });
    const out = await runMonitorScan(WS, INNGEST_RUN, deps);
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.errorMessage).toBe("unknown");
    expect(spies.finishMonitorJob).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", errorMessage: "unknown" }),
    );
  });
});

describe("runMonitorScan — Inngest run id propagation", () => {
  it("threads a null inngest_run_id (manual invocation)", async () => {
    const { deps, spies } = mockDeps();
    await runMonitorScan(WS, null, deps);
    expect(spies.insertMonitorJob).toHaveBeenCalledWith({
      workspaceId: WS,
      inngestRunId: null,
    });
  });
});
