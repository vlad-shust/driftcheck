"use client";

// Client islands that let the homepage stay statically prerendered (edge-cached)
// while the few auth-/query-dependent bits hydrate in. Previously the whole page
// was `force-dynamic` just to read the session cookie (nav link) and
// `searchParams` (the upgrade bounce banner).

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AuditTrigger } from "./audit-modal";
import { useSessionEmail } from "@/components/dc/use-session-email";

/** Nav account/sign-in link. Renders "Sign In" during prerender + while the
 *  session resolves (the correct default for crawlers and first-time visitors),
 *  then swaps to "Account" for a signed-in user. */
export function AuthNavLink(): React.ReactNode {
  const email = useSessionEmail();
  return email ? (
    <Link className="dc-nav__signin" href="/account">
      Account
    </Link>
  ) : (
    <Link className="dc-nav__signin" href="/signin">
      Sign In
    </Link>
  );
}

/** Renders children only for logged-out visitors (and during the first paint /
 *  session load, matching the static SSR markup). Used for the pricing
 *  "Requires sign-in" meta + the height-matched spacers, which a signed-in user
 *  should not see. */
export function LoggedOutOnly({
  children,
}: {
  children: React.ReactNode;
}): React.ReactNode {
  const email = useSessionEmail();
  return email ? null : <>{children}</>;
}

/** Monitor pricing CTA. Logged-out (and during session load) it navigates to
 *  /signin?next=/?start=monitor (the modal auto-opens after sign-in); a
 *  signed-in user opens the trial modal directly with their email, skipping the
 *  redirect hop. The decision lives client-side so the page stays static. */
export function MonitorCta({
  className,
  ariaLabel,
  children,
}: {
  className: string;
  ariaLabel: string;
  children: React.ReactNode;
}): React.ReactNode {
  const email = useSessionEmail();
  if (email) {
    return (
      <AuditTrigger
        tier="data"
        mode="monitor_trial"
        email={email}
        className={className}
        ariaLabel={ariaLabel}
      >
        {children}
      </AuditTrigger>
    );
  }
  return (
    <AuditTrigger
      tier="data"
      href="/signin?next=/?start=monitor"
      className={className}
      ariaLabel={ariaLabel}
    >
      {children}
    </AuditTrigger>
  );
}

const BANNER_COPY: Record<string, string> = {
  invalid_audit:
    "We couldn't match that audit. Run a fresh one below and we'll take it from there.",
};

/** Upgrade-gate bounce banner, rendered from the query string on the client so
 *  the page itself need not read `searchParams`. Must be wrapped in <Suspense>
 *  by the caller (useSearchParams opts its subtree out of static prerender). */
export function UpgradeBanner(): React.ReactNode {
  const params = useSearchParams();
  const copy =
    params.get("from") === "upgrade"
      ? BANNER_COPY[params.get("reason") ?? ""]
      : undefined;
  if (!copy) return null;
  return (
    <div role="status" className="dc-notice">
      {copy}
    </div>
  );
}
