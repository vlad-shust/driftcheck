// src/app/api/audit/intake.ts
//
// Pure intake-flow function used by the route handler. Dependencies
// injected so the orchestration is unit-testable without a real Next
// server or DB.

import { z } from "zod";
import type { ProbeResult } from "@/lib/stripe/probe";
import type { ParseResult } from "@/lib/csv/parser";
import type { TokenBucket } from "@/lib/rate-limit/token-bucket";
import type { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";
import { RESTRICTED_KEY_RE, SIMPLE_EMAIL_RE } from "@/lib/validation/patterns";
import { describeError } from "@/lib/errors/describe";

export const IntakeSchema = z.object({
  email: z.string().regex(SIMPLE_EMAIL_RE, "invalid email"),
  stripeKey: z.string().regex(RESTRICTED_KEY_RE, "key must start with rk_test_ or rk_live_"),
  source: z.string().optional(),
});

export type IntakeInput = z.infer<typeof IntakeSchema> & {
  ipAddress: string;
  csv: Uint8Array | undefined;
};

export type IntakeFailure =
  | { kind: "validation"; status: 422; detail: string }
  | { kind: "rate_limit"; status: 429; detail: string }
  | { kind: "probe_failed"; status: 422; reason: string; detail?: string }
  | { kind: "csv_malformed"; status: 422; detail: string; errors: unknown[] }
  | { kind: "stripe_error"; status: 502; detail?: string }
  | { kind: "internal"; status: 500; detail: string };

export type IntakeSuccess = {
  kind: "ok";
  status: 202;
  workspaceId: WorkspaceId;
  auditId: AuditId;
  auditRunId: AuditRunId;
  csvRowCount: number | null;
};

export type IntakeOutcome = IntakeSuccess | IntakeFailure;

export interface IntakeDeps {
  probe: (key: string) => Promise<ProbeResult>;
  encryptKey: (key: string) => Promise<string>;
  parseCsv: (buf: Uint8Array) => ParseResult;
  uploadEncryptedCsv: (
    workspaceId: string,
    auditId: string,
    cipher: Uint8Array,
  ) => Promise<{ path: string; local: boolean }>;
  encryptCsv: (buf: Uint8Array) => Promise<Uint8Array>;
  persist: (args: {
    email: string;
    stripeAccountId: string;
    encryptedKey: string;
    csvBlobRef: string | null;
    csvRowCount: number | null;
    source: string | null;
  }) => Promise<{
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  }>;
  fireAuditRequested: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  }) => Promise<void>;
  /** Updates audits.csv_blob_ref after a successful encrypted upload. */
  setAuditCsvBlobRef: (auditId: AuditId, blobRef: string) => Promise<void>;
  rateLimitAudit: TokenBucket;
  rateLimitSignup: TokenBucket;
}

export async function processAuditIntake(
  input: IntakeInput,
  deps: IntakeDeps,
): Promise<IntakeOutcome> {
  const parsed = IntakeSchema.safeParse({
    email: input.email,
    stripeKey: input.stripeKey,
    source: input.source,
  });
  if (!parsed.success) {
    return {
      kind: "validation",
      status: 422,
      detail: parsed.error.issues[0]?.message ?? "invalid input",
    };
  }
  const email = parsed.data.email.toLowerCase();
  const source = parsed.data.source?.trim() ?? null;

  if (!deps.rateLimitAudit.tryConsume(input.ipAddress)) {
    return {
      kind: "rate_limit",
      status: 429,
      detail: "Too many audit submissions from this IP. Try again in an hour.",
    };
  }
  if (!deps.rateLimitSignup.tryConsume(email)) {
    return {
      kind: "rate_limit",
      status: 429,
      detail: "Too many signups from this email. Try again in an hour.",
    };
  }

  const probe = await deps.probe(parsed.data.stripeKey);
  if (!probe.ok) {
    if (probe.reason === "stripe_error" || probe.reason === "network_error") {
      return { kind: "stripe_error", status: 502, detail: probe.detail ?? probe.reason };
    }
    return {
      kind: "probe_failed",
      status: 422,
      reason: probe.reason,
      detail: probe.detail ?? "",
    };
  }

  let encryptedKey: string;
  try {
    encryptedKey = await deps.encryptKey(parsed.data.stripeKey);
  } catch (err) {
    return {
      kind: "internal",
      status: 500,
      detail: `key encryption failed: ${describeError(err)}`,
    };
  }

  let csvBlobRef: string | null = null;
  let csvRowCount: number | null = null;
  if (input.csv !== undefined && input.csv.byteLength > 0) {
    let parsedCsv: ParseResult;
    try {
      parsedCsv = deps.parseCsv(input.csv);
    } catch (err) {
      return {
        kind: "csv_malformed",
        status: 422,
        detail: describeError(err),
        errors:
          err instanceof Error && "errors" in err
            ? ((err as { errors: unknown[] }).errors)
            : [],
      };
    }
    csvRowCount = parsedCsv.totalRows;
  }

  let persisted: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  };
  try {
    persisted = await deps.persist({
      email,
      stripeAccountId: probe.accountId,
      encryptedKey,
      csvBlobRef,
      csvRowCount,
      source,
    });
  } catch (err) {
    return {
      kind: "internal",
      status: 500,
      detail: `persist failed: ${describeError(err)}`,
    };
  }

  // CSV encrypt + upload happens after persist (we need workspaceId/auditId
  // for the storage path). The path is then written back to audits.csv_blob_ref
  // — without this UPDATE the column would stay null forever.
  if (input.csv !== undefined && input.csv.byteLength > 0) {
    try {
      const cipher = await deps.encryptCsv(input.csv);
      const upload = await deps.uploadEncryptedCsv(
        persisted.workspaceId,
        persisted.auditId,
        cipher,
      );
      csvBlobRef = upload.path;
      await deps.setAuditCsvBlobRef(persisted.auditId, upload.path);
    } catch (err) {
      return {
        kind: "internal",
        status: 500,
        detail: `csv upload failed: ${describeError(err)}`,
      };
    }
  }

  // Best-effort: don't fail the response on event-bus issues; the run can be
  // re-queued from the dashboard.
  try {
    await deps.fireAuditRequested({
      workspaceId: persisted.workspaceId,
      auditId: persisted.auditId,
      auditRunId: persisted.auditRunId,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[intake] fireAuditRequested failed:", describeError(err));
  }

  return {
    kind: "ok",
    status: 202,
    workspaceId: persisted.workspaceId,
    auditId: persisted.auditId,
    auditRunId: persisted.auditRunId,
    csvRowCount,
  };
}

