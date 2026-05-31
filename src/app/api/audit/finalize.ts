// Phase B of the two-phase audit intake. Consumes the HMAC intent token
// minted by /api/audit/presign, downloads the encrypted CSV the browser
// PUT to inbox/, decrypts + parses it server-side (so csv_malformed errors
// surface at submit time, same UX as today), then upserts the workspace,
// moves the blob to its workspace-scoped final path, and creates the
// audit_runs row. Idempotent on auditId.

import { z } from "zod";
import type { ParseResult } from "@/lib/csv/parser";
import { MAX_CSV_BYTES } from "@/lib/csv/parser";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";
import type { IntentPayload } from "@/lib/auth/intent-token";

// sealed_box overhead = ephemeral pubkey (32) + box auth tag (16) = 48 bytes.
// Hard cap before decrypt, so an attacker who PUTs up to Supabase's 50MB
// ceiling can't make us decrypt arbitrarily large garbage.
const MAX_CIPHERTEXT_BYTES = MAX_CSV_BYTES + 1024;
import type {
  AuditId,
  AuditRunId,
  StripeAccountId,
  WorkspaceId,
} from "@/lib/types/brand";
import { describeError } from "@/lib/errors/describe";

/** Validates the column mapping posted alongside the intent token: keys are
 *  source headers, values canonical field names. Bounded so a crafted body
 *  can't balloon the parse, and value-unique so two columns can't be mapped
 *  to the same canonical field (which would silently drop a column at parse
 *  time — the UI prevents this, but the body is unsigned). */
export const FinalizeMappingSchema = z
  .record(z.string().max(200), z.string().max(80))
  .refine((m) => Object.keys(m).length <= 80, "too many mapped columns")
  .refine((m) => {
    const values = Object.values(m);
    return new Set(values).size === values.length;
  }, "two columns map to the same field");

export interface FinalizeInput {
  intent: IntentPayload;
  /** AI column mapping confirmed by the user, applied to the CSV parse. */
  mapping?: ColumnMapping;
}

export type FinalizeFailure =
  | { kind: "csv_malformed"; status: 422; detail: string; errors: unknown[] }
  | { kind: "internal"; status: 500; detail: string };

export type FinalizeSuccess = {
  kind: "ok";
  status: 202;
  workspaceId: WorkspaceId;
  auditId: AuditId;
  auditRunId: AuditRunId;
  csvRowCount: number | null;
};

export type FinalizeOutcome = FinalizeSuccess | FinalizeFailure;

export interface FinalizeDeps {
  /** Downloads the encrypted CSV bytes from inbox/{auditId}.csv.enc. */
  downloadInboxCsv: (auditId: string) => Promise<Uint8Array>;
  /** Decrypts the sealed_box ciphertext server-side. */
  decryptCsv: (cipher: Uint8Array) => Promise<Uint8Array>;
  /** Parses the plaintext CSV. Throws CsvParseError on hard fail. */
  parseCsv: (buf: Uint8Array, mapping?: ColumnMapping) => ParseResult;
  /**
   * Idempotent on (owner_user_id, stripe_account_id). A null email (legacy
   * rows only — email is now required at intake) creates a fresh anonymous
   * user with no email dedupe.
   */
  upsertWorkspace: (args: {
    email: string | null;
    stripeAccountId: StripeAccountId;
    encryptedKey: string;
  }) => Promise<{ workspaceId: WorkspaceId }>;
  /**
   * Moves the encrypted blob from inbox/ to {workspaceId}/. Returns the
   * full blobRef stored in `audits.csv_blob_ref`.
   */
  moveInboxToWorkspace: (
    auditId: string,
    workspaceId: WorkspaceId,
  ) => Promise<string>;
  /**
   * Inserts audits + audit_runs. Idempotent on `audits.id` — if a row
   * already exists for this auditId (replay), returns the existing
   * audit_run ids without inserting a duplicate.
   */
  createAuditRun: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    csvBlobRef: string | null;
    csvRowCount: number | null;
    source: string | null;
    columnMapping: ColumnMapping | null;
    livemode: boolean | null;
  }) => Promise<{ auditId: AuditId; auditRunId: AuditRunId; replayed: boolean }>;
  fireAuditRequested: (args: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  }) => Promise<void>;
}

export async function processAuditFinalize(
  input: FinalizeInput,
  deps: FinalizeDeps,
): Promise<FinalizeOutcome> {
  const { intent } = input;

  let csvRowCount: number | null = null;
  if (intent.csvBlobRef !== null) {
    let cipher: Uint8Array;
    try {
      cipher = await deps.downloadInboxCsv(intent.auditId);
    } catch (err) {
      return {
        kind: "internal",
        status: 500,
        detail: `csv download failed: ${describeError(err)}`,
      };
    }

    if (cipher.byteLength > MAX_CIPHERTEXT_BYTES) {
      return {
        kind: "csv_malformed",
        status: 422,
        detail: `Encrypted CSV exceeds ${MAX_CIPHERTEXT_BYTES} bytes (got ${cipher.byteLength}).`,
        errors: [
          {
            row: 0,
            message: `Encrypted upload too large (${cipher.byteLength} bytes).`,
          },
        ],
      };
    }

    let plain: Uint8Array;
    try {
      plain = await deps.decryptCsv(cipher);
    } catch (err) {
      return {
        kind: "internal",
        status: 500,
        detail: `csv decrypt failed: ${describeError(err)}`,
      };
    }

    let parsed: ParseResult;
    try {
      parsed = deps.parseCsv(plain, input.mapping);
    } catch (err) {
      return {
        kind: "csv_malformed",
        status: 422,
        detail: describeError(err),
        errors:
          err instanceof Error && "errors" in err
            ? (err as { errors: unknown[] }).errors
            : [],
      };
    }
    csvRowCount = parsed.totalRows;
  }

  // Upsert workspace before moving the blob — we need workspaceId for the
  // final path.
  let workspaceId: WorkspaceId;
  try {
    const upserted = await deps.upsertWorkspace({
      email: intent.email,
      stripeAccountId: intent.stripeAccountId as StripeAccountId,
      encryptedKey: intent.encryptedKey,
    });
    workspaceId = upserted.workspaceId;
  } catch (err) {
    return {
      kind: "internal",
      status: 500,
      detail: `workspace upsert failed: ${describeError(err)}`,
    };
  }

  let csvBlobRef: string | null = null;
  if (intent.csvBlobRef !== null) {
    try {
      csvBlobRef = await deps.moveInboxToWorkspace(intent.auditId, workspaceId);
    } catch (err) {
      return {
        kind: "internal",
        status: 500,
        detail: `csv move failed: ${describeError(err)}`,
      };
    }
  }

  let runIds: { auditId: AuditId; auditRunId: AuditRunId; replayed: boolean };
  try {
    runIds = await deps.createAuditRun({
      workspaceId,
      auditId: intent.auditId as AuditId,
      csvBlobRef,
      csvRowCount,
      source: intent.source,
      columnMapping: input.mapping ?? null,
      livemode: intent.livemode ?? null,
    });
  } catch (err) {
    return {
      kind: "internal",
      status: 500,
      detail: `createAuditRun failed: ${describeError(err)}`,
    };
  }

  // Replay path: don't re-fire Inngest event (existing audit_run already
  // has one in flight or completed).
  if (!runIds.replayed) {
    try {
      await deps.fireAuditRequested({
        workspaceId,
        auditId: runIds.auditId,
        auditRunId: runIds.auditRunId,
      });
    } catch (err) {
      // Best-effort; the run can be re-queued from the dashboard.
      // eslint-disable-next-line no-console
      console.warn("[finalize] fireAuditRequested failed:", describeError(err));
    }
  }

  return {
    kind: "ok",
    status: 202,
    workspaceId,
    auditId: runIds.auditId,
    auditRunId: runIds.auditRunId,
    csvRowCount,
  };
}
