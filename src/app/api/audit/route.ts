// src/app/api/audit/route.ts

import { NextRequest } from "next/server";
import { encryptBytes, encryptString } from "@/lib/crypto/sealed-box";
import { MAX_CSV_BYTES, parseCsv } from "@/lib/csv/parser";
import { uploadEncryptedCsv } from "@/lib/storage/csv";
import { probeRestrictedKey } from "@/lib/stripe/probe";
import { inngest } from "@/lib/jobs/inngest-client";
import { AUDIT_BUCKET, SIGNUP_BUCKET } from "@/lib/rate-limit/token-bucket";
import { processAuditIntake } from "./intake";
import { getClientIp } from "@/lib/http/client-ip";
import { loggerSafe } from "@/lib/log/safe";
import { getDb } from "@/lib/db/client";
import { audits, auditRuns, users, workspaces } from "@/lib/db/schema";
import {
  AuditId as toAuditId,
  AuditRunId as toAuditRunId,
  StripeAccountId as toStripeAccountId,
  WorkspaceId as toWorkspaceId,
} from "@/lib/types/brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Allow MAX_CSV_BYTES + 64KB for multipart envelope overhead (boundary
// markers, content-disposition headers, the email + key + source fields).
const MAX_REQUEST_BODY_BYTES = MAX_CSV_BYTES + 64 * 1024;

export async function POST(req: NextRequest): Promise<Response> {
  // Reject oversized bodies BEFORE req.formData() buffers them into memory.
  // Defense against multi-hundred-MB POST DoS; the post-formData check on
  // csvFile.size below stays as belt-and-suspenders for missing or lying
  // Content-Length headers.
  const contentLength = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
    return Response.json(
      {
        error: {
          code: "csv_too_large",
          detail: `Request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes (got ${contentLength}).`,
        },
      },
      { status: 413 },
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch (err) {
    return Response.json(
      { error: { code: "bad_form", detail: String(err) } },
      { status: 400 },
    );
  }

  const email = String(form.get("email") ?? "");
  const stripeKey = String(form.get("stripeKey") ?? "");
  const sourceField = form.get("source");
  const source = sourceField === null ? undefined : String(sourceField);
  const csvFile = form.get("csv");
  let csv: Uint8Array | undefined;
  if (csvFile instanceof File && csvFile.size > 0) {
    // Boundary guard: reject before allocating the body. parser.ts:143
    // re-checks post-decode for defense-in-depth.
    if (csvFile.size > MAX_CSV_BYTES) {
      return Response.json(
        {
          error: {
            code: "csv_too_large",
            detail: `CSV exceeds ${MAX_CSV_BYTES} bytes (got ${csvFile.size}).`,
          },
        },
        { status: 413 },
      );
    }
    csv = new Uint8Array(await csvFile.arrayBuffer());
  }

  const publicKey = process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
  if (!publicKey) {
    return Response.json(
      {
        error: {
          code: "not_configured",
          detail:
            "LIBSODIUM_RECIPIENT_PUBLIC_KEY is unset; run `npm run gen-keypair` and paste into .env.local",
        },
      },
      { status: 503 },
    );
  }
  const stripeApiVersion = process.env["STRIPE_API_VERSION"] ?? undefined;

  const outcome = await processAuditIntake(
    {
      email,
      stripeKey,
      ...(source === undefined ? {} : { source }),
      ipAddress: getClientIp(req),
      csv,
    },
    {
      probe: (k) =>
        probeRestrictedKey(k, {
          fetch: globalThis.fetch,
          ...(stripeApiVersion ? { stripeApiVersion } : {}),
        }),
      encryptKey: (k) => encryptString(k, publicKey),
      parseCsv: (b) => parseCsv(b),
      encryptCsv: (b) => encryptBytes(b, publicKey),
      uploadEncryptedCsv: (ws, a, c) => uploadEncryptedCsv(ws, a, c),
      newAuditId: () => toAuditId(crypto.randomUUID()),
      upsertWorkspace: async (args) => {
        const db = getDb();
        const userRow = (
          await db
            .insert(users)
            .values({ email: args.email })
            .onConflictDoUpdate({
              target: users.email,
              set: { lastLoginAt: new Date() },
            })
            .returning({ id: users.id })
        )[0];
        if (!userRow) throw new Error("user upsert returned no row");
        // R5: idempotent on (owner_user_id, stripe_account_id) — bumps
        // the encrypted key on conflict (treat re-submission as a key
        // rotation; default per FIX-PLAN Step 9).
        const wsRow = (
          await db
            .insert(workspaces)
            .values({
              ownerUserId: userRow.id,
              stripeKeyEncrypted: args.encryptedKey,
              stripeAccountId: toStripeAccountId(args.stripeAccountId),
              plan: "free_audit",
              displayName: null,
            })
            .onConflictDoUpdate({
              target: [workspaces.ownerUserId, workspaces.stripeAccountId],
              set: { stripeKeyEncrypted: args.encryptedKey },
            })
            .returning({ id: workspaces.id })
        )[0];
        if (!wsRow) throw new Error("workspace upsert returned no row");
        return { workspaceId: toWorkspaceId(wsRow.id) };
      },
      createAuditRun: async (args) => {
        // R6: audits.csv_blob_ref is populated at insert time so an
        // upload failure (above) never leaves a pending audit_run with
        // a null blob ref.
        const db = getDb();
        const auditRow = (
          await db
            .insert(audits)
            .values({
              id: args.auditId,
              workspaceId: args.workspaceId,
              csvBlobRef: args.csvBlobRef,
            })
            .returning({ id: audits.id })
        )[0];
        if (!auditRow) throw new Error("audit insert returned no row");
        const runRow = (
          await db
            .insert(auditRuns)
            .values({
              auditId: auditRow.id,
              trigger: "manual",
              status: "pending",
            })
            .returning({ id: auditRuns.id })
        )[0];
        if (!runRow) throw new Error("audit_run insert returned no row");
        return {
          auditId: toAuditId(auditRow.id),
          auditRunId: toAuditRunId(runRow.id),
        };
      },
      fireAuditRequested: async ({ workspaceId, auditId, auditRunId }) => {
        await inngest.send({
          name: "audit.run.requested",
          data: { workspaceId, auditId, auditRunId },
        });
      },
      rateLimitAudit: AUDIT_BUCKET,
      rateLimitSignup: SIGNUP_BUCKET,
    },
  );

  if (outcome.kind === "ok") {
    // eslint-disable-next-line no-console
    console.log(
      "[intake] got both",
      loggerSafe({
        email,
        workspaceId: outcome.workspaceId,
        auditId: outcome.auditId,
        auditRunId: outcome.auditRunId,
        csvRowCount: outcome.csvRowCount,
      }),
    );
    return Response.json(
      {
        ok: true,
        workspaceId: outcome.workspaceId,
        auditId: outcome.auditId,
        auditRunId: outcome.auditRunId,
        csvRowCount: outcome.csvRowCount,
      },
      { status: 202 },
    );
  }

  // Failure: log only structural fields (kind/status + counts). The
  // outcome.detail / outcome.errors paths can carry user-supplied values
  // (e.g. raw row data echoed by the parser) — they flow into the response
  // body for the user but must never be logged. loggerSafe stays as outer
  // wrapper for defense in depth.
  const errorCount =
    outcome.kind === "csv_malformed" && Array.isArray(outcome.errors)
      ? outcome.errors.length
      : undefined;
  // eslint-disable-next-line no-console
  console.warn(
    "[intake] failed",
    loggerSafe({
      email,
      kind: outcome.kind,
      status: outcome.status,
      ...(errorCount !== undefined ? { errorCount } : {}),
    }),
  );
  const body: Record<string, unknown> = {
    error: { code: outcome.kind, detail: "detail" in outcome ? outcome.detail : undefined },
  };
  if (outcome.kind === "probe_failed") {
    body.error = { code: outcome.reason, detail: outcome.detail };
  }
  if (outcome.kind === "csv_malformed") {
    body.error = { code: "csv_malformed", detail: outcome.detail, errors: outcome.errors };
  }
  return Response.json(body, { status: outcome.status });
}

