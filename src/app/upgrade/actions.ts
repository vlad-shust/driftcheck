// src/app/upgrade/actions.ts
//
// Server Action invoked by the /upgrade form. Validates email shape,
// derives the request origin, calls the pure checkout helper, and
// redirects the browser to the Stripe-hosted Checkout URL.
//
// We deliberately don't use a `/api/billing/checkout` route handler —
// Server Actions are the idiomatic Next 16 path for form submits and
// keep the surface smaller. The pure helper (`createCheckoutSession`)
// remains the canonical seam if a non-form caller ever needs it.

"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  createCheckoutSession,
  createRerunCheckoutSession,
} from "@/lib/billing/checkout";
import { getLiveSubscriptionByEmail } from "@/lib/billing/portal";
import { env } from "@/lib/env";
import { BRAND_URL } from "@/lib/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { getAuditRunOwnerEmail, loadContext } from "@/lib/recon/db-adapters";
import {
  fulfillRerun,
  defaultFulfillRerunDeps,
} from "@/lib/billing/rerun-fulfillment";
import { isAlwaysFreeEmail } from "@/lib/billing/free-emails";
import { AuditRunId } from "@/lib/types/brand";

// RFC 5321 caps email address at 254 octets. Anything longer is malformed
// AND a DOS vector (regex backtracking on huge inputs).
const EMAIL_MAX_LEN = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Reject any control character (including CR/LF for header-injection
// defense, even though we don't route email→header here today — keeps
// the contract narrow for downstream consumers).
const EMAIL_CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidEmail(raw: string): boolean {
  if (raw.length === 0 || raw.length > EMAIL_MAX_LEN) return false;
  if (EMAIL_CONTROL_CHARS_RE.test(raw)) return false;
  return EMAIL_RE.test(raw);
}

async function getOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("host");
  if (!host) return BRAND_URL;
  const proto =
    h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function createCheckoutAction(formData: FormData): Promise<void> {
  // Strict gate: the only legitimate entry into /upgrade is the free-audit
  // PDF/email CTA, which carries an `auditRunId`. Cold submissions are
  // bounced to the homepage with a friendly banner — same flow as
  // Baremetrics / ChartMogul / Cronitor, where you can't subscribe to a
  // monitor without first connecting the thing to monitor. Without the
  // gate, anyone can mint live Checkout sessions for arbitrary emails
  // (Stripe fraud-rate inflation + orphan subscriptions + email squatting).
  const auditRunId = (formData.get("auditRunId") ?? "")
    .toString()
    .trim()
    .slice(0, 64); // hard cap before regex; UUIDs are 36 chars

  if (!auditRunId || !UUID_RE.test(auditRunId)) {
    redirect(`/?from=upgrade&reason=no_audit`);
  }

  // Re-fetch the audit owner's email server-side. The form-posted email
  // is ignored — the audit_run is the source of truth, and the input is
  // readonly in the UI when audit_run is present anyway. If the lookup
  // fails the audit_run was forged or expired; bounce home.
  let ownerEmail: string | null;
  try {
    ownerEmail = await getAuditRunOwnerEmail(AuditRunId(auditRunId));
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[upgrade] audit_run owner lookup failed",
      loggerSafe({
        auditRunId,
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    redirect(`/?from=upgrade&reason=invalid_audit`);
  }

  if (!ownerEmail) {
    // eslint-disable-next-line no-console
    console.warn(
      "[upgrade] audit_run id not found",
      loggerSafe({ auditRunId }),
    );
    redirect(`/?from=upgrade&reason=invalid_audit`);
  }

  const email = ownerEmail.toLowerCase();
  if (!isValidEmail(email)) {
    // DB-stored owner email failed our shape check — should never happen
    // for accounts created via the audit intake (intake validates), but
    // belt-and-suspenders against historical bad rows.
    redirect(`/upgrade?audit_run=${auditRunId}&error=invalid_email`);
  }

  // G02: never mint a SECOND subscription for an owner who already has a live
  // one — reopening an old /upgrade link would otherwise double-bill. Read-only
  // lookup (no user upsert). A lookup failure is non-fatal: fall through to
  // checkout rather than block a legitimate first-time subscribe on a transient
  // DB error. We resolve the result first, then `redirect()` OUTSIDE any
  // try/catch (redirect throws NEXT_REDIRECT and must not be swallowed).
  const existingSub = await getLiveSubscriptionByEmail(email).catch(
    (err: unknown) => {
      // eslint-disable-next-line no-console
      console.warn(
        "[upgrade] existing-subscription guard lookup failed — proceeding",
        loggerSafe({
          auditRunId,
          message: scrubString(
            err instanceof Error ? err.message : String(err),
          ),
        }),
      );
      return null;
    },
  );
  if (existingSub) {
    // Already subscribed → manage the existing subscription, don't double-buy.
    redirect("/account");
  }

  const origin = await getOrigin();
  const priceId = env.STRIPE_PRICE_ID_MONTHLY;
  if (!priceId) {
    redirect(`/upgrade?audit_run=${auditRunId}&error=billing_unconfigured`);
  }

  // Wrap ONLY the Stripe call. `redirect()` throws NEXT_REDIRECT to
  // short-circuit — catching it here would swallow the redirect. So we
  // resolve the URL first, then redirect outside the try block.
  let url: string;
  try {
    const result = await createCheckoutSession({
      email,
      priceId,
      origin,
      auditRunId,
    });
    url = result.url;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[billing] checkout session creation failed", {
      message: scrubString(err instanceof Error ? err.message : String(err)),
    });
    redirect(`/upgrade?audit_run=${auditRunId}&error=checkout_failed`);
  }

  redirect(url);
}

// $12.99 one-time "re-run this audit" checkout. Invoked by the form on the
// completed-audit results page (`audit-status.tsx`), which posts the
// `auditRunId` of the run being viewed. Mirrors the subscription action's
// gate: the audit_run UUID is the proof of a prior free audit, and its owner
// email + workspace are the source of truth — the client supplies neither.
export async function createRerunCheckoutAction(
  formData: FormData,
): Promise<void> {
  const auditRunId = (formData.get("auditRunId") ?? "")
    .toString()
    .trim()
    .slice(0, 64);

  if (!auditRunId || !UUID_RE.test(auditRunId)) {
    redirect(`/?from=rerun&reason=no_audit`);
  }

  // Pre-flight: a re-run needs the workspace's stored encrypted Stripe key.
  // loadContext throws when the run doesn't exist OR the key is missing —
  // refuse BEFORE charging so we never take $12.99 for a run the pipeline
  // can't execute. Runs first so existence is confirmed before the email check.
  try {
    await loadContext(AuditRunId(auditRunId));
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[rerun] preflight loadContext failed — refusing checkout",
      loggerSafe({
        auditRunId,
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    redirect(`/audits/${auditRunId}?rerun_error=no_key`);
  }

  // Prefill the checkout email from the audit owner WHEN we have one. Legacy
  // audits (from before email was required at intake) may have none — that's
  // fine: Stripe collects an email at payment and we bind it back to the owner
  // during fulfillment, so the fresh PDF still gets delivered. A lookup failure
  // is non-fatal — proceed without a prefill rather than block the sale.
  let ownerEmail: string | null = null;
  try {
    ownerEmail = await getAuditRunOwnerEmail(AuditRunId(auditRunId));
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[rerun] owner email lookup failed — proceeding without prefill",
      loggerSafe({
        auditRunId,
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
  }
  // Only prefill a well-formed address; otherwise let Stripe collect a fresh one.
  const email =
    ownerEmail && isValidEmail(ownerEmail.toLowerCase())
      ? ownerEmail.toLowerCase()
      : null;

  // Internal always-free allowlist: skip Stripe Checkout and fulfill the re-run
  // directly. Keyed on the TRUSTED owner email (from the DB) — and the fresh PDF
  // is mailed to that same address, so this can't route a paid report elsewhere.
  // A random per-click seed lets the owner re-run the same audit repeatedly.
  if (isAlwaysFreeEmail(email)) {
    let freeRunId: string;
    try {
      const result = await fulfillRerun(
        {
          sessionId: `free-${crypto.randomUUID()}`,
          originatingAuditRunId: AuditRunId(auditRunId),
          collectedEmail: email,
        },
        defaultFulfillRerunDeps(),
      );
      freeRunId = result.newRunId;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        "[rerun] free fulfillment failed",
        loggerSafe({
          auditRunId,
          message: scrubString(
            err instanceof Error ? err.message : String(err),
          ),
        }),
      );
      redirect(`/audits/${auditRunId}?rerun_error=checkout_failed`);
    }
    redirect(`/audits/${freeRunId}`);
  }

  const origin = await getOrigin();
  const priceId = env.STRIPE_PRICE_ID_RERUN;
  if (!priceId) {
    redirect(`/audits/${auditRunId}?rerun_error=billing_unconfigured`);
  }

  let url: string;
  try {
    const result = await createRerunCheckoutSession({
      ...(email ? { email } : {}),
      priceId,
      origin,
      auditRunId,
    });
    url = result.url;
  } catch (err) {
    // A missing/invalid price (resource_missing / invalid request) is a CONFIG
    // problem, not a transient outage — route to "billing isn't configured"
    // rather than "try again" (which would loop forever). Preserve the Stripe
    // error code/type (non-sensitive) so the cause isn't scrubbed away to {}.
    const code = (err as { code?: unknown }).code;
    const type = (err as { type?: unknown }).type;
    // eslint-disable-next-line no-console
    console.error(
      "[rerun] checkout session creation failed",
      loggerSafe({
        auditRunId,
        code: typeof code === "string" ? code : null,
        type: typeof type === "string" ? type : null,
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    if (code === "resource_missing" || type === "StripeInvalidRequestError") {
      redirect(`/audits/${auditRunId}?rerun_error=billing_unconfigured`);
    }
    redirect(`/audits/${auditRunId}?rerun_error=checkout_failed`);
  }

  redirect(url);
}
