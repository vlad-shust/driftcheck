import { NextRequest } from "next/server";
import { encryptString } from "@/lib/crypto/sealed-box";
import { probeRestrictedKey } from "@/lib/stripe/probe";
import { AUDIT_BUCKET, SIGNUP_BUCKET } from "@/lib/rate-limit/token-bucket";
import { getCsvSignedUploadUrl } from "@/lib/storage/csv-signed-upload";
import { signIntent } from "@/lib/auth/intent-token";
import { getClientIp } from "@/lib/http/client-ip";
import { loggerSafe } from "@/lib/log/safe";
import { AuditId as toAuditId } from "@/lib/types/brand";
import { processAuditPresign } from "./presign";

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
