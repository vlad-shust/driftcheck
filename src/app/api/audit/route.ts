// Phase B of the two-phase intake — the browser hands back the HMAC intent
// token after it PUT the encrypted CSV (if any) directly to Supabase. We
// verify the token, download + decrypt + parse server-side (so csv_malformed
// surfaces at submit time, same UX as today), upsert the workspace, move the
// blob to its workspace-scoped final path, insert audits + audit_runs
// idempotently on auditId, and fire the Inngest event.

import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { FinalizeMappingSchema, processAuditFinalize } from "./finalize";
import { verifyIntent } from "@/lib/auth/intent-token";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";
import { parseCsv } from "@/lib/csv/parser";
import { decryptBytes } from "@/lib/crypto/sealed-box";
import { getDb } from "@/lib/db/client";
import { audits, auditRuns, users, workspaces } from "@/lib/db/schema";
import { inngest } from "@/lib/jobs/inngest-client";
import { env } from "@/lib/env";
import {
  createAuditCheckoutSession,
  createMonitorTrialCheckoutSession,
} from "@/lib/billing/checkout";
import { getCurrentUser } from "@/lib/auth/identity";
import { getLiveSubscriptionByEmail } from "@/lib/billing/portal";
import { isAlwaysFreeEmail } from "@/lib/billing/free-emails";
import { loggerSafe } from "@/lib/log/safe";
import {
  downloadInboxCsv,
  moveInboxToWorkspace,
} from "@/lib/storage/csv-signed-upload";
import {
  AuditId as toAuditId,
  AuditRunId as toAuditRunId,
  StripeAccountId as toStripeAccountId,
  WorkspaceId as toWorkspaceId,
} from "@/lib/types/brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch (err) {
    return Response.json(
      { error: { code: "bad_form", detail: String(err) } },
      { status: 400 },
    );
  }

  const intentToken =
    typeof (body as { intentToken?: unknown })?.intentToken === "string"
      ? (body as { intentToken: string }).intentToken
      : "";
  if (!intentToken) {
    return Response.json(
      { error: { code: "validation", detail: "intentToken is required" } },
      { status: 422 },
    );
  }

  const intent = verifyIntent(intentToken);
  if (!intent) {
    return Response.json(
      {
        error: {
          code: "validation",
          detail:
            "Session expired or tampered. Refresh the page and submit again.",
        },
      },
      { status: 422 },
    );
  }

  // Monitor-trial finalize must stay authenticated: re-check the session and
  // confirm it still matches the email baked into the (presign-authenticated)
  // intent. Defense-in-depth against a token replayed after sign-out / by a
  // different session — it would otherwise bind a workspace to the wrong owner.
  if (intent.flow === "monitor_trial") {
    const user = await getCurrentUser();
    if (!user?.email || user.email.toLowerCase() !== intent.email) {
      return Response.json(
        {
          error: {
            code: "unauthorized",
            detail: "Sign in to start a monitor trial.",
          },
        },
        { status: 401 },
      );
    }
    // G02: never mint a SECOND subscription for an owner who already has a live
    // one — a returning subscriber re-clicking "Run your first scan" would
    // otherwise double-bill (Stripe doesn't dedupe; the webhook would overwrite
    // the first sub's id and orphan it while it keeps billing). Redirect them to
    // /account instead. Read-only lookup; a transient failure is non-fatal —
    // fall through to checkout rather than block a legitimate first subscribe.
    // Runs BEFORE processAuditFinalize so no orphan audit_run is created.
    const liveSub = await getLiveSubscriptionByEmail(intent.email).catch(
      () => null,
    );
    if (liveSub) {
      return Response.json(
        { ok: true, redirectUrl: "/account?already_monitoring=1" },
        { status: 202 },
      );
    }
  }

  const publicKey = process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
  const secretKey = process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"];
  if (!publicKey || !secretKey) {
    return Response.json(
      {
        error: {
          code: "not_configured",
          detail:
            "LIBSODIUM_RECIPIENT_PUBLIC_KEY and LIBSODIUM_RECIPIENT_SECRET_KEY must both be set on the finalize worker.",
        },
      },
      { status: 503 },
    );
  }

  // Optional AI column mapping — posted in the body (not the signed token,
  // which is minted before the user confirms the mapping). A bad mapping is
  // not a security risk, but reject a malformed one so it surfaces clearly.
  let mapping: ColumnMapping | undefined;
  const rawMapping = (body as { mapping?: unknown }).mapping;
  if (rawMapping !== undefined) {
    const parsedMapping = FinalizeMappingSchema.safeParse(rawMapping);
    if (!parsedMapping.success) {
      return Response.json(
        { error: { code: "validation", detail: "Invalid column mapping." } },
        { status: 422 },
      );
    }
    mapping = parsedMapping.data;
  }

  const outcome = await processAuditFinalize(
    { intent, ...(mapping ? { mapping } : {}) },
    {
      downloadInboxCsv: (auditId) => downloadInboxCsv(auditId),
      decryptCsv: (cipher) => decryptBytes(cipher, publicKey, secretKey),
      parseCsv: (buf, m) => parseCsv(buf, m),
      upsertWorkspace: async (args) => {
        const db = getDb();
        // Email present → upsert on the unique email (dedupes returning users).
        // Email absent → plain insert of an anonymous user; NULL can't be a
        // conflict target, and each anonymous audit is its own ephemeral owner.
        const userRow = (
          args.email === null
            ? await db
                .insert(users)
                .values({ email: null })
                .returning({ id: users.id })
            : await db
                .insert(users)
                .values({ email: args.email })
                .onConflictDoUpdate({
                  target: users.email,
                  set: { lastLoginAt: new Date() },
                })
                .returning({ id: users.id })
        )[0];
        if (!userRow) throw new Error("user upsert returned no row");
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
      moveInboxToWorkspace: (auditId, workspaceId) =>
        moveInboxToWorkspace(auditId, workspaceId),
      createAuditRun: async (args) => {
        const db = getDb();
        return await db.transaction(async (tx) => {
          const inserted = await tx
            .insert(audits)
            .values({
              id: args.auditId,
              workspaceId: args.workspaceId,
              csvBlobRef: args.csvBlobRef,
              columnMapping: args.columnMapping,
              livemode: args.livemode,
            })
            .onConflictDoNothing({ target: audits.id })
            .returning({ id: audits.id });
          if (inserted.length === 0) {
            const existing = await tx
              .select({ id: auditRuns.id })
              .from(auditRuns)
              .where(eq(auditRuns.auditId, args.auditId))
              .limit(1);
            const existingRow = existing[0];
            if (existingRow) {
              return {
                auditId: args.auditId,
                auditRunId: toAuditRunId(existingRow.id),
                replayed: true,
              };
            }
            // audits exists but no audit_run (rare — last-call failed mid-tx).
            // Create the audit_run now.
          }
          const runRow = (
            await tx
              .insert(auditRuns)
              .values({
                auditId: args.auditId,
                trigger: "manual",
                status: "pending",
              })
              .returning({ id: auditRuns.id })
          )[0];
          if (!runRow) throw new Error("audit_run insert returned no row");
          return {
            auditId: toAuditId(args.auditId),
            auditRunId: toAuditRunId(runRow.id),
            replayed: false,
          };
        });
      },
      fireAuditRequested: async ({ workspaceId, auditId, auditRunId }) => {
        await inngest.send({
          name: "audit.run.requested",
          data: { workspaceId, auditId, auditRunId },
        });
      },
      // Live keys must pay before the scan runs; test-mode + the internal
      // always-free allowlist run immediately, free.
      requiresPayment: (i) =>
        i.livemode === true && !isAlwaysFreeEmail(i.email),
      createPaidAuditCheckout: ({ auditRunId, email, hasCsv }) =>
        createAuditCheckoutSession({
          email,
          // $20 with a CSV (all 10 detectors), $12.99 from the key alone.
          priceId: hasCsv
            ? env.STRIPE_PRICE_ID_CSV_AUDIT
            : env.STRIPE_PRICE_ID_RERUN,
          origin: req.nextUrl.origin,
          auditRunId,
          tier: hasCsv ? "data" : "key",
        }),
      createMonitorTrialCheckout: ({ auditRunId, email }) =>
        createMonitorTrialCheckoutSession({
          email,
          priceId: env.STRIPE_PRICE_ID_MONTHLY,
          origin: req.nextUrl.origin,
          auditRunId,
        }),
    },
  );

  if (outcome.kind === "ok") {
    // eslint-disable-next-line no-console
    console.log(
      "[finalize] complete",
      loggerSafe({
        email: intent.email,
        workspaceId: outcome.workspaceId,
        auditId: outcome.auditId,
        auditRunId: outcome.auditRunId,
        csvRowCount: outcome.csvRowCount,
        mappedColumns: mapping ? Object.keys(mapping).length : 0,
      }),
    );
    return Response.json(
      {
        ok: true,
        workspaceId: outcome.workspaceId,
        auditId: outcome.auditId,
        auditRunId: outcome.auditRunId,
        csvRowCount: outcome.csvRowCount,
        // Present when this live audit must be paid first — the client redirects
        // to Stripe Checkout instead of straight to the results page.
        checkoutUrl: outcome.checkoutUrl,
      },
      { status: 202 },
    );
  }

  const errorCount =
    outcome.kind === "csv_malformed" && Array.isArray(outcome.errors)
      ? outcome.errors.length
      : undefined;
  // eslint-disable-next-line no-console
  console.warn(
    "[finalize] failed",
    loggerSafe({
      email: intent.email,
      kind: outcome.kind,
      status: outcome.status,
      ...(errorCount !== undefined ? { errorCount } : {}),
    }),
  );
  const errBody: Record<string, unknown> = {
    error: {
      code: outcome.kind,
      detail: "detail" in outcome ? outcome.detail : undefined,
    },
  };
  if (outcome.kind === "csv_malformed") {
    errBody.error = {
      code: "csv_malformed",
      detail: outcome.detail,
      errors: outcome.errors,
    };
  }
  return Response.json(errBody, { status: outcome.status });
}
