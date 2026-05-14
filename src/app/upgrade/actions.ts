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
import { createCheckoutSession } from "@/lib/billing/checkout";
import { env } from "@/lib/env";
import { BRAND_URL } from "@/lib/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";
import { getAuditRunOwnerEmail } from "@/lib/recon/db-adapters";
import { AuditRunId } from "@/lib/types/brand";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("host");
  if (!host) return BRAND_URL;
  const proto =
    h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function createCheckoutAction(formData: FormData): Promise<void> {
  const formEmail = (formData.get("email") ?? "")
    .toString()
    .trim()
    .toLowerCase();
  const auditRunId = (formData.get("auditRunId") ?? "").toString().trim();

  if (!EMAIL_RE.test(formEmail)) {
    redirect(`/upgrade?error=invalid_email`);
  }

  // When the user arrives at /upgrade from a PDF/email CTA, the form
  // carries an `auditRunId` we trust. Re-fetch the audit's owner email
  // server-side and use IT — the client-side `readonly` on the email
  // input is decorative (DevTools / curl bypasses trivially). This
  // enforces the binding so a malicious or careless client can't pay as
  // a different user than the audit owner. If the audit_run id is
  // unknown / malformed, fall back to the form-posted email + log.
  let email = formEmail;
  if (auditRunId && UUID_RE.test(auditRunId)) {
    try {
      const owner = await getAuditRunOwnerEmail(AuditRunId(auditRunId));
      if (owner) {
        email = owner.toLowerCase();
        if (email !== formEmail) {
          // eslint-disable-next-line no-console
          console.warn(
            "[upgrade] form email did not match audit_run owner — using owner",
            loggerSafe({ auditRunId }),
          );
        }
      } else {
        // eslint-disable-next-line no-console
        console.warn(
          "[upgrade] audit_run id not found — trusting form email",
          loggerSafe({ auditRunId }),
        );
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(
        "[upgrade] audit_run owner lookup failed — trusting form email",
        loggerSafe({
          auditRunId,
          message: scrubString(err instanceof Error ? err.message : String(err)),
        }),
      );
    }
  }

  const origin = await getOrigin();
  const priceId = env.STRIPE_PRICE_ID_MONTHLY;
  if (!priceId) {
    redirect(`/upgrade?error=billing_unconfigured`);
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
      ...(auditRunId ? { auditRunId } : {}),
    });
    url = result.url;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[billing] checkout session creation failed", {
      message: scrubString(err instanceof Error ? err.message : String(err)),
    });
    redirect(`/upgrade?error=checkout_failed`);
  }

  redirect(url);
}
