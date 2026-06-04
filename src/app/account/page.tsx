// src/app/account/page.tsx
//
// /account — the post-checkout landing page. Entry paths:
//
//  1. From Stripe Checkout: the success_url is /api/billing/redeem-success
//     (Route Handler), which redeems session_id, sets the session cookie,
//     and 302s here with ?welcome=1 already authenticated.
//
//  2. Direct visit with a valid cookie: render the snapshot.
//
// No-auth visitors are bounced to /upgrade. Magic-link sign-in is V1.5.1.
//
// Rendering is delegated to <AccountView> so /account/sandbox can render
// the exact same layout with mock data.

import Link from "next/link";
import { redirect } from "next/navigation";
import { BRAND_NAME, SUPPORT_EMAIL } from "@/lib/brand";
import { getCurrentUser } from "@/lib/auth/identity";
import {
  defaultAccountDataDeps,
  loadAccountSnapshot,
  NoWorkspaceError,
} from "./account-data";
import { AccountView } from "./account-view";

type SearchParams = Promise<{
  welcome?: string;
  reuploaded?: string;
  error?: string;
  email?: string;
}>;

// /account is auth-gated and reads `cookies()` + `searchParams` — Next.js
// would auto-mark it dynamic, but be explicit so future caching changes
// (PPR, ISR defaults) can't accidentally serve a stale snapshot.
export const dynamic = "force-dynamic";

const ERROR_COPY: Record<string, string> = {
  portal_unavailable: `Couldn't open the billing portal. Try again, or email ${SUPPORT_EMAIL}.`,
  no_workspace:
    "We don't see a workspace yet — start with a free audit, then come back here.",
  need_stripe_key:
    "Add your Stripe key by running an audit first; the monitor scans against it.",
  csv_missing: "Pick a CSV file before clicking Upload.",
  csv_too_large: "CSV exceeds the 10 MB limit.",
  csv_malformed:
    "We couldn't parse that CSV. Check headers + try again, or email support.",
  reupload_failed:
    "Upload failed mid-flight. Try again; if it keeps failing, email support.",
  not_configured:
    "The server isn't configured for uploads here. This is on us — please email support.",
  session_redeem_failed:
    "We couldn't confirm your checkout. If your card was charged, email support — we'll sort it.",
  webhook_pending:
    "Stripe is still propagating your checkout. Refresh in a few seconds.",
};

export const metadata = {
  title: `Account — ${BRAND_NAME}`,
  description: `Your ${BRAND_NAME} monitor — subscription, last scan, recent findings.`,
};

export default async function AccountPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;

  // ── require authenticated user ──────────────────────────────────────────
  const user = await getCurrentUser();
  if (!user) {
    // No session (e.g. a dashboard email opened on a new device). Send to
    // sign-in, preserving where to return + an email hint to prefill.
    const params = new URLSearchParams({ next: "/account" });
    const emailHint = (sp.email ?? "").toString();
    if (emailHint) params.set("email", emailHint);
    redirect(`/signin?${params.toString()}`);
  }

  // ── load snapshot ───────────────────────────────────────────────────────
  let snapshot: Awaited<ReturnType<typeof loadAccountSnapshot>> | null = null;
  let noWorkspace = false;
  try {
    snapshot = await loadAccountSnapshot(user.id, defaultAccountDataDeps());
  } catch (err) {
    if (err instanceof NoWorkspaceError) {
      // Right after Checkout the webhook may still be propagating
      // (checkout.session.completed → bindWorkspaceForCheckout). Render the
      // "processing" state and let the user refresh — DO NOT redirect, or
      // we infinite-loop between /account and /account?error=no_workspace
      // every time the snapshot still throws.
      noWorkspace = true;
    } else {
      throw err;
    }
  }

  if (noWorkspace) {
    return (
      <div className="dc-page flex flex-1 flex-col">
        <main className="dc-container" style={{ paddingTop: 96, paddingBottom: 96 }}>
          <section className="dc-block">
            <div className="dc-block__head">
              <p className="dc-block__eyebrow">§ Setting up</p>
              <h2 className="dc-block__h2">Your trial is starting…</h2>
              <p className="dc-block__sub">
                Stripe is propagating your checkout to {BRAND_NAME}. This
                usually takes a few seconds. Refresh in a moment.
              </p>
              <p className="dc-block__sub">
                If this page still says &ldquo;starting&rdquo; after a minute,
                email{" "}
                <Link className="dc-inline-link" href={`mailto:${SUPPORT_EMAIL}`}>
                  {SUPPORT_EMAIL}
                </Link>{" "}
                — we&rsquo;ll sort it out.
              </p>
            </div>
          </section>
        </main>
      </div>
    );
  }
  if (!snapshot) {
    throw new Error("snapshot missing without NoWorkspaceError");
  }

  return (
    <AccountView
      user={{ email: user.email ?? "" }}
      snapshot={snapshot}
      welcome={sp.welcome === "1"}
      reuploaded={sp.reuploaded === "1"}
      errorMsg={sp.error ? ERROR_COPY[sp.error] : undefined}
      isStub={!snapshot.workspace.stripeKeyEncrypted}
    />
  );
}
