// src/lib/jobs/monitor-digest.ts
//
// Second step of the nightly `monitor.scan.requested` Inngest handler.
// Decides whether to send a digest email for the freshly-completed scan
// and, if so, renders + sends via Resend, then stamps
// `monitor_jobs.digest_sent_at` for idempotency.
//
// Variant logic (Phase 1):
//   - critical    — new findings include at least one `critical` severity
//   - standard    — new findings, no critical
//   - clean_first — first monitor digest for the workspace AND zero new
//                   findings. Confirms to the customer that the monitor
//                   is alive even when nothing changed.
//   - SKIP        — not the first scan AND zero new findings. (Weekly
//                   "all clear" reassurance is V1.5; daily zero-finding
//                   emails would feel spammy.)
//
// "New findings" = dedupe_keys in the current run not seen in any earlier
// finding for this workspace (V1 free audit + every prior monitor scan).
// The H4 dedupe key is the canonical "same drift across runs" identifier.
//
// Function-level DI mirrors `intake.ts` / `webhook.ts` / `workspace-binding.ts`.

import { and, eq, isNotNull, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  auditRuns,
  audits,
  driftFindings,
  monitorJobs,
  users,
  workspaces,
} from "@/lib/db/schema";
import type {
  AuditRunId,
  DriftCategory,
  DriftSeverity,
  WorkspaceId,
} from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { sendEmail, type SendEmailResult } from "@/lib/email/resend-client";
import { AUDITS_FROM_HEADER, SUPPORT_EMAIL } from "@/lib/brand";
import { renderMonitorDigestEmail } from "@/lib/email/monitor-digest-render";

export type DigestVariant = "critical" | "standard" | "clean_first";

export interface DigestFinding {
  category: DriftCategory;
  severity: DriftSeverity;
  dedupeKey: string;
}

export interface DigestContext {
  workspaceId: WorkspaceId;
  monitorJobId: string;
  /** Null only for a legacy anonymous workspace — digests skip rather than
   *  send. (Email is now required at intake.) */
  recipientEmail: string | null;
  scanAt: Date;
  stripeAccountIdLast4: string;
  currentRunFindings: DigestFinding[];
  previousDedupeKeys: Set<string>;
  isFirstDigest: boolean;
  digestAlreadySent: boolean;
}

export interface SendMonitorDigestDeps {
  loadDigestContext: (
    auditRunId: AuditRunId,
    monitorJobId: string,
  ) => Promise<DigestContext | null>;
  markDigestSent: (monitorJobId: string) => Promise<void>;
  /** Defaults to the real Resend wrapper. Tests pass a stub. */
  send?: typeof sendEmail;
}

export type SendMonitorDigestResult =
  | { ok: true; sent: true; variant: DigestVariant; newCount: number }
  | { ok: true; sent: false; skipped: "no-job" | "already-sent" | "no-new-and-not-first" | "no-recipient" }
  | { ok: false; transient: boolean; message: string };

/** Pure: pick variant from a populated context, or null when no email should fire. */
export function pickDigestVariant(
  newFindings: DigestFinding[],
  isFirstDigest: boolean,
): DigestVariant | null {
  if (newFindings.length === 0) {
    return isFirstDigest ? "clean_first" : null;
  }
  const anyCritical = newFindings.some((f) => f.severity === "critical");
  return anyCritical ? "critical" : "standard";
}

export async function sendMonitorDigest(
  auditRunId: AuditRunId,
  monitorJobId: string,
  deps: SendMonitorDigestDeps,
): Promise<SendMonitorDigestResult> {
  const ctx = await deps.loadDigestContext(auditRunId, monitorJobId);
  if (!ctx) return { ok: true, sent: false, skipped: "no-job" };
  if (ctx.digestAlreadySent) {
    return { ok: true, sent: false, skipped: "already-sent" };
  }
  if (!ctx.recipientEmail) {
    // Anonymous workspace (no email). Monitor enrollment requires an email,
    // so this is defensive — skip rather than send to a null address.
    return { ok: true, sent: false, skipped: "no-recipient" };
  }

  const newFindings = ctx.currentRunFindings.filter(
    (f) => !ctx.previousDedupeKeys.has(f.dedupeKey),
  );
  const variant = pickDigestVariant(newFindings, ctx.isFirstDigest);
  if (variant === null) {
    // eslint-disable-next-line no-console
    console.info(
      "[monitor-digest] skipping (no new findings, not first scan)",
      loggerSafe({ auditRunId, workspaceId: ctx.workspaceId }),
    );
    return { ok: true, sent: false, skipped: "no-new-and-not-first" };
  }

  const rendered = await renderMonitorDigestEmail({
    variant,
    newFindings,
    scanAt: ctx.scanAt,
    stripeAccountIdLast4: ctx.stripeAccountIdLast4,
  });

  const send = deps.send ?? sendEmail;
  const result: SendEmailResult = await send({
    from: AUDITS_FROM_HEADER,
    to: ctx.recipientEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    replyTo: SUPPORT_EMAIL,
  });

  if (!result.ok) {
    // eslint-disable-next-line no-console
    console.warn(
      result.transient
        ? "[monitor-digest] transient send failure — Inngest will retry"
        : "[monitor-digest] permanent send failure",
      loggerSafe({
        auditRunId,
        workspaceId: ctx.workspaceId,
        status: result.status,
        message: scrubString(result.message),
      }),
    );
    if (result.transient) {
      throw new Error(`[monitor-digest] transient failure: ${result.message}`);
    }
    return {
      ok: false,
      transient: false,
      message: scrubString(result.message),
    };
  }

  await deps.markDigestSent(ctx.monitorJobId);
  return {
    ok: true,
    sent: true,
    variant,
    newCount: newFindings.length,
  };
}

/** Drizzle-backed default deps. Wired by the Inngest handler. */
export function defaultDigestDeps(): SendMonitorDigestDeps {
  return {
    loadDigestContext: async (auditRunId, monitorJobId) => {
      const db = getDb();

      // 1. Load the audit_run + workspace + recipient email in one shot.
      const runRows = await db
        .select({
          auditRunId: auditRuns.id,
          createdAt: auditRuns.createdAt,
          workspaceId: audits.workspaceId,
          stripeAccountId: workspaces.stripeAccountId,
          recipientEmail: users.email,
        })
        .from(auditRuns)
        .innerJoin(audits, eq(audits.id, auditRuns.auditId))
        .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
        .innerJoin(users, eq(users.id, workspaces.ownerUserId))
        .where(eq(auditRuns.id, auditRunId))
        .limit(1);
      const run = runRows[0];
      if (!run) return null;

      // 2. The specific monitor_job for this scan — passed through from
      //    the scan step. Avoids the workspace-wide guess-which-job dance.
      const jobRows = await db
        .select({
          id: monitorJobs.id,
          digestSentAt: monitorJobs.digestSentAt,
        })
        .from(monitorJobs)
        .where(eq(monitorJobs.id, monitorJobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) return null;

      // 3. Findings in the current run.
      const currentRunFindings = await db
        .select({
          category: driftFindings.category,
          severity: driftFindings.severity,
          dedupeKey: driftFindings.dedupeKey,
        })
        .from(driftFindings)
        .where(eq(driftFindings.auditRunId, auditRunId));

      // 4. Dedupe keys previously seen for this workspace. Excludes the
      //    current run (we're checking "did we already know about this?").
      const previousRows = await db
        .select({ dedupeKey: driftFindings.dedupeKey })
        .from(driftFindings)
        .where(
          and(
            eq(driftFindings.workspaceId, run.workspaceId),
            ne(driftFindings.auditRunId, auditRunId),
          ),
        );
      const previousDedupeKeys = new Set(
        previousRows.map((r) => r.dedupeKey),
      );

      // 5. Has a digest ever been sent for this workspace? (Used to drive
      //    the clean_first variant.)
      const priorDigest = await db
        .select({ id: monitorJobs.id })
        .from(monitorJobs)
        .where(
          and(
            eq(monitorJobs.workspaceId, run.workspaceId),
            isNotNull(monitorJobs.digestSentAt),
          ),
        )
        .limit(1);
      const isFirstDigest = priorDigest.length === 0;

      const stripeAccountIdLast4 = (run.stripeAccountId ?? "").slice(-4) || "????";

      return {
        workspaceId: run.workspaceId,
        monitorJobId: job.id,
        recipientEmail: run.recipientEmail,
        scanAt: run.createdAt,
        stripeAccountIdLast4,
        currentRunFindings,
        previousDedupeKeys,
        isFirstDigest,
        digestAlreadySent: job.digestSentAt !== null,
      };
    },
    markDigestSent: async (monitorJobId) => {
      const db = getDb();
      await db
        .update(monitorJobs)
        .set({ digestSentAt: new Date() })
        .where(eq(monitorJobs.id, monitorJobId));
    },
  };
}
