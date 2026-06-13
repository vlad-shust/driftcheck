// src/app/signin/page.tsx
//
// Passwordless sign-in. Reachable from the /account gate (when a session is
// missing — e.g. opening a dashboard email on a new device) and from email
// dashboard links. Already-authenticated visitors bounce straight to `next`.
//
// Two factors, both minting the existing dc_session: a 6-digit email OTP and
// Google OAuth. No passwords. Cookie-setting happens in the Server Actions /
// callback Route Handler, never here (RSC render can't set cookies).

import Link from "next/link";
import { redirect } from "next/navigation";
import { BRAND_NAME } from "@/lib/brand";
import { getCurrentUser } from "@/lib/auth/identity";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { emailSchema } from "@/lib/validation/patterns";
import { SignInForm } from "./signin-form";

export const dynamic = "force-dynamic";

export const metadata = {
  title: `Sign in — ${BRAND_NAME}`,
  description: `Sign in to your ${BRAND_NAME} dashboard.`,
  // Public + internally linked, but a utility page we don't want indexed.
  // NOT disallowed in robots.txt so Googlebot can crawl and honor this.
  robots: { index: false, follow: true },
};

type SearchParams = Promise<{
  next?: string;
  email?: string;
  step?: string;
  error?: string;
}>;

const ERROR_COPY: Record<string, string> = {
  otp_invalid: "That code didn’t match — try again.",
  otp_expired: "That code expired — request a new one.",
  otp_locked: "Too many tries — request a fresh code.",
  oauth_state: "That Google sign-in didn’t verify — please try again.",
  oauth_denied: "Google sign-in was canceled.",
  oauth_failed: "We couldn’t finish Google sign-in — try again, or use a code.",
  oauth_unavailable: "Google sign-in isn’t available right now — use a code instead.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  const sp = await searchParams;
  const next = sanitizeNext(sp.next);

  const user = await getCurrentUser();
  if (user) redirect(next);

  const emailParsed = emailSchema.safeParse(sp.email ?? "");
  const emailPrefill = emailParsed.success ? emailParsed.data : "";
  const step = sp.step === "code" ? "code" : "email";
  const error = sp.error ? ERROR_COPY[sp.error] : undefined;
  // Non-throwing presence check (NOT the env.* getters, which throw in prod) so
  // the Google button only shows when OAuth is actually configured.
  const googleConfigured = Boolean(
    process.env["GOOGLE_CLIENT_ID"] && process.env["GOOGLE_CLIENT_SECRET"],
  );

  return (
    <div className="dc-page">
      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href="/">
              ← Back to {BRAND_NAME}
            </Link>
          </nav>
        </div>
      </header>

      <main className="dc-container dc-signin">
        <div className="dc-signin__head">
          <p className="dc-block__eyebrow">Account access</p>
          <h1 className="dc-signin__h1">Sign in to {BRAND_NAME}.</h1>
          <p className="dc-block__sub">
            Enter your email and we&rsquo;ll send a one-time code — or continue
            with Google. No password.
          </p>
        </div>
        <SignInForm
          step={step}
          emailPrefill={emailPrefill}
          next={next}
          googleConfigured={googleConfigured}
          {...(error ? { error } : {})}
        />
      </main>
    </div>
  );
}
