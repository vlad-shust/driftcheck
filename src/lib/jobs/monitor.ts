// src/lib/jobs/monitor.ts
//
// Inngest functions powering the nightly monitor:
//   1. `monitor.tick.nightly`     — cron-triggered, fans out one event per
//      eligible workspace. Event IDs include the day so re-runs of the
//      cron within the same UTC day are no-ops (Inngest dedupes by id).
//   2. `monitor.scan.requested`   — per-workspace handler, runs the same
//      recon pipeline as the V1 manual audit but skips PDF + email steps.
//
// Cron cadence: `0 6 * * *` UTC (06:00 UTC, midnight US Pacific). Cheap
// off-peak window for Stripe API quota. Hourly delta scans are V1.5.

import { runScan } from "@/lib/recon/run-scan";
import { WorkspaceId } from "@/lib/types/brand";
import { loggerSafe } from "@/lib/log/safe";
import { inngest } from "./inngest-client";
import {
  defaultListEligibleDeps,
  listEligibleWorkspaceIds,
} from "./monitor-eligibility";
import {
  defaultMonitorScanDeps,
  runMonitorScan,
} from "./monitor-scan";
import {
  defaultDigestDeps,
  sendMonitorDigest,
} from "./monitor-digest";
import { buildReconDeps } from "./recon-deps";

const NIGHTLY_CRON = "0 6 * * *"; // 06:00 UTC daily

function dayKeyUTC(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10); // YYYY-MM-DD
}

export const monitorNightlyTick = inngest.createFunction(
  {
    id: "monitor-nightly-tick",
    triggers: [{ cron: NIGHTLY_CRON }],
  },
  async ({ step }) => {
    const workspaceIds = await step.run("list-eligible", async () =>
      listEligibleWorkspaceIds(defaultListEligibleDeps()),
    );

    if (workspaceIds.length === 0) {
      // eslint-disable-next-line no-console
      console.info("[monitor-tick] no eligible workspaces — sleeping");
      return { ok: true, fannedOut: 0 };
    }

    const dayKey = dayKeyUTC();
    await step.sendEvent(
      "fanout",
      workspaceIds.map((workspaceId) => ({
        name: "monitor.scan.requested" as const,
        data: { workspaceId },
        // Per-workspace per-day idempotency. If the cron retries within
        // the same UTC day, Inngest dedupes the second send.
        id: `monitor-nightly-${workspaceId}-${dayKey}`,
      })),
    );

    return { ok: true, fannedOut: workspaceIds.length };
  },
);

export const monitorScanRequested = inngest.createFunction(
  {
    id: "monitor-scan-requested",
    triggers: [{ event: "monitor.scan.requested" }],
  },
  async ({ event, step, runId }) => {
    const workspaceId = WorkspaceId(String(event.data.workspaceId));

    const scanOutcome = await step.run("run-monitor-scan", async () =>
      runMonitorScan(
        workspaceId,
        runId,
        defaultMonitorScanDeps((auditRunId) =>
          runScan(auditRunId, buildReconDeps()),
        ),
      ),
    );

    // eslint-disable-next-line no-console
    console.info(
      "[monitor-scan] complete",
      loggerSafe({ workspaceId, ...scanOutcome }),
    );

    // Skip digest for no-audit and failed scans. failed: would email an
    // error which the customer can't action; no-audit: no scan happened.
    if (scanOutcome.kind !== "completed") {
      return scanOutcome;
    }

    const digestOutcome = await step.run("send-monitor-digest", async () =>
      sendMonitorDigest(
        scanOutcome.auditRunId,
        scanOutcome.monitorJobId,
        defaultDigestDeps(),
      ),
    );

    // eslint-disable-next-line no-console
    console.info(
      "[monitor-digest] result",
      loggerSafe({ workspaceId, ...digestOutcome }),
    );

    return { scan: scanOutcome, digest: digestOutcome };
  },
);
