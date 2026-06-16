// src/app/audits/[runId]/page.tsx — post-submit audit-status page.
// Server shell renders the chrome; AuditStatus is the client polling island.

import type { Metadata } from "next";
import Link from "next/link";
import { AuditStatus } from "./audit-status";
import { BRAND_NAME } from "@/lib/brand";
import { getCurrentUser } from "@/lib/auth/identity";

// Results pages render a user's own (masked) Stripe findings, reachable by an
// unguessable run UUID. Keep them out of search indexes.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AuditStatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{
    rerun_error?: string;
    rerun_canceled?: string;
    paid_canceled?: string;
    paid_pending?: string;
  }>;
}): Promise<React.ReactNode> {
  const { runId } = await params;
  // Signed-in state for the nav: returning customers get an "Account" link,
  // everyone else a "Sign in" chip — same conditional the landing nav uses.
  const user = await getCurrentUser();
  // The $12.99 re-run checkout bounces back here with a flag when it can't
  // proceed (no email on file, no stored key, Stripe error) or was canceled.
  // A paid ENTRY audit bounces back with `paid_canceled=1` (abandoned checkout,
  // nothing charged) or `paid_pending=1` (paid, pipeline firing via webhook).
  const sp = await searchParams;
  const rerunNotice =
    sp.paid_pending === "1"
      ? "paid_pending"
      : sp.paid_canceled === "1"
        ? "paid_canceled"
        : sp.rerun_canceled === "1"
          ? "canceled"
          : (sp.rerun_error ?? "").toString().slice(0, 32) || undefined;

  return (
    <div className="dc-page flex flex-1 flex-col">
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">Run another audit</Link>
            {user ? (
              <Link className="dc-nav__signin" href="/account">Account</Link>
            ) : (
              <Link className="dc-nav__signin" href="/signin">Sign in</Link>
            )}
          </nav>
        </div>
      </header>

      <main className="dc-container" style={{ paddingTop: 64, paddingBottom: 96 }}>
        <AuditStatus runId={runId} rerunNotice={rerunNotice} />
      </main>
    </div>
  );
}
