// Phase A of the two-phase audit intake. Validates the email + Stripe key,
// probes Stripe, mints a signed PUT URL for the encrypted CSV (when one is
// coming), and returns an HMAC intent token the browser hands back to
// /api/audit (finalize) along with `csvBlobRef`.
//
// Pure orchestration with function-level DI — mirrors intake.ts shape.

import { z } from "zod";
import type { ProbeResult } from "@/lib/stripe/probe";
import type { TokenBucket } from "@/lib/rate-limit/token-bucket";
import type { AuditId } from "@/lib/types/brand";
import type { SignedUploadResult } from "@/lib/storage/csv-signed-upload";
import type { IntentPayload } from "@/lib/auth/intent-token";
import {
  emailSchema,
  restrictedKeySchema,
  sourceSchema,
} from "@/lib/validation/patterns";
import { describeError } from "@/lib/errors/describe";

export const PresignSchema = z.object({
  // Optional: a blank/absent email runs the download-only audit (no email
  // sent, anonymous user). An empty string is coerced to undefined so the
  // client can always send the field. A provided value is still validated.
  email: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    emailSchema.optional(),
  ),
  stripeKey: restrictedKeySchema,
  source: sourceSchema,
  hasCsv: z.boolean(),
});

export type PresignInput = z.infer<typeof PresignSchema> & {
  ipAddress: string;
};

export type PresignFailure =
  | { kind: "validation"; status: 422; detail: string }
  | { kind: "rate_limit"; status: 429; detail: string }
  | { kind: "probe_failed"; status: 422; reason: string; detail?: string }
  | { kind: "stripe_error"; status: 502; detail?: string }
  | {
      // This Stripe account already has a completed LIVE audit. We don't run a
      // second one for free; the client routes the user to the paid re-run /
      // monitor CTAs on their existing report. Test-mode keys never hit this.
      kind: "free_audit_used";
      status: 409;
      priorAuditRunId: string;
    }
  | { kind: "internal"; status: 500; detail: string };

export type PresignSuccess = {
  kind: "ok";
  status: 200;
  intentToken: string;
  libsodiumPublicKey: string;
  signedUpload: SignedUploadResult | null;
  csvBlobRef: string | null;
  auditId: AuditId;
};

export type PresignOutcome = PresignSuccess | PresignFailure;

export interface PresignDeps {
  probe: (key: string) => Promise<ProbeResult>;
  encryptKey: (key: string) => Promise<string>;
  getCsvSignedUploadUrl: (auditId: string) => Promise<SignedUploadResult>;
  signIntent: (payload: Omit<IntentPayload, "exp">) => string;
  newAuditId: () => AuditId;
  rateLimitAudit: TokenBucket;
  rateLimitSignup: TokenBucket;
  libsodiumPublicKey: string;
  /** Returns the most recent completed LIVE audit_run for this Stripe account,
   *  or null if there is none. Only called for live-mode keys — test runs are
   *  always free. Used to gate the second-free-audit attempt. */
  findPriorCompletedLiveAudit: (
    stripeAccountId: string,
  ) => Promise<{ auditRunId: string } | null>;
}

/** rk_live_ → true, rk_test_ → false. Shape is already validated upstream by
 *  restrictedKeySchema, so a non-matching key never reaches here. */
function isLiveKey(stripeKey: string): boolean {
  return stripeKey.startsWith("rk_live_");
}

export async function processAuditPresign(
  input: PresignInput,
  deps: PresignDeps,
): Promise<PresignOutcome> {
  const parsed = PresignSchema.safeParse({
    email: input.email,
    stripeKey: input.stripeKey,
    source: input.source,
    hasCsv: input.hasCsv,
  });
  if (!parsed.success) {
    return {
      kind: "validation",
      status: 422,
      detail: parsed.error.issues[0]?.message ?? "invalid input",
    };
  }
  // emailSchema already trims + lowercases; null = anonymous download-only run.
  const email = parsed.data.email ?? null;
  const source = parsed.data.source?.trim() ?? null;

  // IP bucket runs first (anyone can fake an email).
  if (!deps.rateLimitAudit.tryConsume(input.ipAddress)) {
    return {
      kind: "rate_limit",
      status: 429,
      detail: "Too many audit submissions from this IP. Try again in an hour.",
    };
  }

  const probe = await deps.probe(parsed.data.stripeKey);
  if (!probe.ok) {
    if (probe.reason === "stripe_error" || probe.reason === "network_error") {
      return {
        kind: "stripe_error",
        status: 502,
        detail: probe.detail ?? probe.reason,
      };
    }
    return {
      kind: "probe_failed",
      status: 422,
      reason: probe.reason,
      detail: probe.detail ?? "",
    };
  }

  // One free LIVE audit per Stripe account. A returning founder who already
  // has a completed live audit is sent to the paid re-run / monitor CTAs on
  // their existing report rather than getting a second free scan. Test-mode
  // keys (rk_test_) are exempt so sandbox evaluation stays unlimited, and the
  // gate runs BEFORE the per-email bucket so it doesn't burn a signup token.
  const livemode = isLiveKey(parsed.data.stripeKey);
  if (livemode) {
    const prior = await deps.findPriorCompletedLiveAudit(probe.accountId);
    if (prior) {
      return {
        kind: "free_audit_used",
        status: 409,
        priorAuditRunId: prior.auditRunId,
      };
    }
  }

  // H2: per-email bucket only after probe success. Skipped for anonymous
  // (no-email) runs — those are bounded by the IP bucket above + the
  // Stripe-key probe, which already gates on a valid read-only key.
  if (email !== null && !deps.rateLimitSignup.tryConsume(email)) {
    return {
      kind: "rate_limit",
      status: 429,
      detail: "Too many signups from this email. Try again in an hour.",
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

  const auditId = deps.newAuditId();

  let signedUpload: SignedUploadResult | null = null;
  let csvBlobRef: string | null = null;
  if (parsed.data.hasCsv) {
    try {
      signedUpload = await deps.getCsvSignedUploadUrl(auditId);
      csvBlobRef = signedUpload.path;
    } catch (err) {
      return {
        kind: "internal",
        status: 500,
        detail: `signed upload url failed: ${describeError(err)}`,
      };
    }
  }

  const intentToken = deps.signIntent({
    email,
    stripeAccountId: probe.accountId,
    encryptedKey,
    auditId,
    csvBlobRef,
    source,
    livemode,
  });

  return {
    kind: "ok",
    status: 200,
    intentToken,
    libsodiumPublicKey: deps.libsodiumPublicKey,
    signedUpload,
    csvBlobRef,
    auditId,
  };
}
