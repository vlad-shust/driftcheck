import { NextRequest } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { encryptString } from "@/lib/crypto/sealed-box";
import { probeRestrictedKey } from "@/lib/stripe/probe";
import { AUDIT_BUCKET, SIGNUP_BUCKET } from "@/lib/rate-limit/token-bucket";
import { getCsvSignedUploadUrl } from "@/lib/storage/csv-signed-upload";
import { signIntent } from "@/lib/auth/intent-token";
import { isAlwaysFreeEmail } from "@/lib/billing/free-emails";
import { getClientIp } from "@/lib/http/client-ip";
import { loggerSafe } from "@/lib/log/safe";
import {
  AuditId as toAuditId,
  StripeAccountId as toStripeAccountId,
} from "@/lib/types/brand";
import { getDb } from "@/lib/db/client";
import { audits, auditRuns, workspaces } from "@/lib/db/schema";
import { processAuditPresign } from "./presign";

// Most-recent completed LIVE audit_run for a Stripe account, or null. Joins
// audit_runs → audits → workspaces on stripe_account_id (NOT the workspace
// unique index): repeat submissions for the same account can land on distinct
// ephemeral workspaces, so the gate must look across all of them. Filters
// `audits.livemode = true` so test runs and pre-V1.7 NULL rows never gate.
async function findPriorCompletedLiveAudit(
  stripeAccountId: string,
): Promise<{ auditRunId: string } | null> {
  const db = getDb();
  const rows = await db
    .select({ auditRunId: auditRuns.id })
    .from(auditRuns)
    .innerJoin(audits, eq(audits.id, auditRuns.auditId))
    .innerJoin(workspaces, eq(workspaces.id, audits.workspaceId))
    .where(
      and(
        eq(workspaces.stripeAccountId, toStripeAccountId(stripeAccountId)),
        eq(audits.livemode, true),
        eq(auditRuns.status, "completed"),
      ),
    )
    .orderBy(desc(auditRuns.createdAt))
    .limit(1);
  const r = rows[0];
  return r ? { auditRunId: r.auditRunId } : null;
  // NB: processAuditPresign wraps this call and fails OPEN on a throw — a
  // transient DB error must not block a new founder's free audit.
}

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

  const input = body as {
    email?: unknown;
    stripeKey?: unknown;
    source?: unknown;
    hasCsv?: unknown;
  };

  const outcome = await processAuditPresign(
    {
      email: typeof input.email === "string" ? input.email : "",
      stripeKey: typeof input.stripeKey === "string" ? input.stripeKey : "",
      ...(typeof input.source === "string" ? { source: input.source } : {}),
      hasCsv: input.hasCsv === true,
      ipAddress: getClientIp(req),
    },
    {
      probe: (k) =>
        probeRestrictedKey(k, {
          fetch: globalThis.fetch,
          ...(stripeApiVersion ? { stripeApiVersion } : {}),
        }),
      encryptKey: (k) => encryptString(k, publicKey),
      getCsvSignedUploadUrl: (auditId) => getCsvSignedUploadUrl(auditId),
      signIntent: (payload) => signIntent(payload),
      newAuditId: () => toAuditId(crypto.randomUUID()),
      rateLimitAudit: AUDIT_BUCKET,
      rateLimitSignup: SIGNUP_BUCKET,
      libsodiumPublicKey: publicKey,
      findPriorCompletedLiveAudit: (accountId) =>
        findPriorCompletedLiveAudit(accountId),
      isAlwaysFree: (e) => isAlwaysFreeEmail(e),
    },
  );

  if (outcome.kind === "ok") {
    // eslint-disable-next-line no-console
    console.log(
      "[presign] minted",
      loggerSafe({
        email: input.email,
        auditId: outcome.auditId,
        hasCsv: input.hasCsv === true,
      }),
    );
    return Response.json(
      {
        ok: true,
        intentToken: outcome.intentToken,
        libsodiumPublicKey: outcome.libsodiumPublicKey,
        signedUpload: outcome.signedUpload,
        csvBlobRef: outcome.csvBlobRef,
        auditId: outcome.auditId,
      },
      { status: 200 },
    );
  }

  // Free-audit gate: this Stripe account already has a completed live audit.
  // Not an error the user should retry — hand the client the prior run id so it
  // can route to the paid re-run / monitor CTAs on the existing report.
  if (outcome.kind === "free_audit_used") {
    // eslint-disable-next-line no-console
    console.log(
      "[presign] free audit already used — routing to paid CTAs",
      loggerSafe({ email: input.email, priorAuditRunId: outcome.priorAuditRunId }),
    );
    return Response.json(
      {
        error: { code: "free_audit_used" },
        priorAuditRunId: outcome.priorAuditRunId,
      },
      { status: 409 },
    );
  }

  // eslint-disable-next-line no-console
  console.warn(
    "[presign] failed",
    loggerSafe({
      email: input.email,
      kind: outcome.kind,
      status: outcome.status,
    }),
  );
  const errBody: Record<string, unknown> = {
    error: {
      code: outcome.kind,
      detail: "detail" in outcome ? outcome.detail : undefined,
    },
  };
  if (outcome.kind === "probe_failed") {
    errBody.error = { code: outcome.reason, detail: outcome.detail };
  }
  return Response.json(errBody, { status: outcome.status });
}
