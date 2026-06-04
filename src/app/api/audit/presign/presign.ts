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
  // Required: the PDF report and any later re-run receipt are sent here. The
  // client also enforces this (the field has `required`); validating it
  // server-side too is the real boundary. emailSchema trims + lowercases.
  email: emailSchema,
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
  /** Internal always-free allowlist check against the validated intake email.
   *  When true, the one-free-audit gate is skipped entirely. Optional so tests
   *  and non-route callers default to no bypass. */
  isAlwaysFree?: (email: string) => boolean;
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
  // Email is required (emailSchema already trimmed + lowercased it) — the PDF
  // report and any later re-run receipt are delivered here.
  const email = parsed.data.email;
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
  //
  // The gate only matches `status = completed`, so a rapid double-submit
  // before the first run finishes can still slip a second free scan through.
  // Accepted: audits complete in seconds, and widening the filter would block
  // legitimately retrying a failed run.
  //
  // Fail OPEN if the lookup throws — this is a soft monetization guard, not a
  // security control, and a transient DB error must not block a new founder's
  // free audit (an extra free scan during an outage is the cheaper failure).
  // Internal always-free allowlist (trusted, server-validated email) skips the
  // one-free-audit gate so the owner can re-run fresh live audits unmetered.
  // Rate limits still apply below — this only waives the paywall, not abuse caps.
  const livemode = isLiveKey(parsed.data.stripeKey);
  const alwaysFree = deps.isAlwaysFree?.(email) ?? false;
  if (livemode && !alwaysFree) {
    let prior: { auditRunId: string } | null = null;
    try {
      prior = await deps.findPriorCompletedLiveAudit(probe.accountId);
    } catch {
      prior = null;
    }
    if (prior) {
      return {
        kind: "free_audit_used",
        status: 409,
        priorAuditRunId: prior.auditRunId,
      };
    }
  }

  // H2: per-email bucket only after probe success. Email is required, so this
  // always runs — it's the per-email signup limiter on top of the IP bucket.
  if (!deps.rateLimitSignup.tryConsume(email)) {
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
