// src/app/account/actions.ts
//
// Server Actions for the /account page. Each one requires an authenticated
// user (cookie-based session). On failure, redirects back to /account with
// a `?error=<code>` query param the page renders into a notice strip.
//
// - openCustomerPortalAction: creates a Stripe Billing Portal session for
//   the user's subscription customer and 302s to the hosted URL. Falls
//   through to /account?error=portal_unavailable if the workspace has no
//   subscription yet (webhook race) or Stripe rejects.
//
// - reuploadCsvAction: stages a new encrypted CSV against the workspace.
//   Inserts a new `audits` row pointing at the upload; the next nightly
//   monitor tick automatically picks the most-recent audit per workspace
//   (see monitor-scan.ts:getLatestAuditId). Deliberately does NOT trigger
//   an immediate scan — the monitor product is "continuous"; ad-hoc
//   re-runs are a V1.5 affordance.
//
// - signOutAction: clears the session cookie and redirects to /.

"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { encryptBytes } from "@/lib/crypto/sealed-box";
import { MAX_CSV_BYTES, parseCsv } from "@/lib/csv/parser";
import { uploadEncryptedCsv } from "@/lib/storage/csv";
import { getDb } from "@/lib/db/client";
import { audits } from "@/lib/db/schema";
import {
  AuditId,
  WorkspaceId,
  type StripeCustomerId,
} from "@/lib/types/brand";
import { getCurrentUser, getWorkspaceForUser } from "@/lib/auth/identity";
import { clearSessionCookie } from "@/lib/auth/session";
import { getStripe } from "@/lib/billing/stripe";
import { getSubscriptionCustomerIdForUser } from "@/lib/billing/portal";
import { scrubString, loggerSafe } from "@/lib/log/safe";
import { describeError } from "@/lib/errors/describe";
import { BRAND_URL } from "@/lib/brand";

async function getOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("host");
  if (!host) return BRAND_URL;
  const proto =
    h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function openCustomerPortalAction(): Promise<void> {
  const user = await getCurrentUser();
  if (!user) redirect("/signin?next=/account");
  const workspace = await getWorkspaceForUser(user.id);
  if (!workspace) redirect("/account?error=no_workspace");

  let customerId: StripeCustomerId | null;
  try {
    // User-scoped: the sub may live on a different (older) workspace than the
    // newest one getWorkspaceForUser returns — see getSubscriptionForUser.
    customerId = await getSubscriptionCustomerIdForUser(user.id);
  } catch (err) {
    console.error(
      "[account] portal: subscription lookup failed",
      loggerSafe({ message: scrubString(describeError(err)) }),
    );
    redirect("/account?error=portal_unavailable");
  }
  if (!customerId) redirect("/account?error=portal_unavailable");

  const origin = await getOrigin();
  let url: string;
  try {
    const session = await getStripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/account`,
    });
    url = session.url;
  } catch (err) {
    console.error(
      "[account] portal: Stripe session create failed",
      loggerSafe({ message: scrubString(describeError(err)) }),
    );
    redirect("/account?error=portal_unavailable");
  }
  redirect(url);
}

export async function reuploadCsvAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) redirect("/signin?next=/account");
  const workspace = await getWorkspaceForUser(user.id);
  if (!workspace) redirect("/account?error=no_workspace");
  if (!workspace.stripeKeyEncrypted) {
    // Stub workspace from a paid-before-audit checkout — can't reupload
    // until a Stripe key exists. Send them through the homepage intake.
    redirect("/account?error=need_stripe_key");
  }

  const csvFile = formData.get("csv");
  if (!(csvFile instanceof File) || csvFile.size === 0) {
    redirect("/account?error=csv_missing");
  }
  if (csvFile.size > MAX_CSV_BYTES) {
    redirect("/account?error=csv_too_large");
  }

  const bytes = new Uint8Array(await csvFile.arrayBuffer());

  try {
    parseCsv(bytes);
  } catch (err) {
    console.warn(
      "[account] reupload: csv parse failed",
      loggerSafe({ message: scrubString(describeError(err)) }),
    );
    redirect("/account?error=csv_malformed");
  }

  const publicKey = process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
  if (!publicKey) {
    console.error("[account] reupload: LIBSODIUM_RECIPIENT_PUBLIC_KEY unset");
    redirect("/account?error=not_configured");
  }

  const auditId = AuditId(crypto.randomUUID());
  try {
    const cipher = await encryptBytes(bytes, publicKey);
    const upload = await uploadEncryptedCsv(workspace.id, auditId, cipher);
    const db = getDb();
    await db.insert(audits).values({
      id: auditId,
      workspaceId: WorkspaceId(workspace.id),
      csvBlobRef: upload.path,
    });
  } catch (err) {
    console.error(
      "[account] reupload: encrypt/upload/insert failed",
      loggerSafe({ message: scrubString(describeError(err)) }),
    );
    redirect("/account?error=reupload_failed");
  }

  redirect("/account?reuploaded=1");
}

export async function signOutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/");
}
