"use client";

// src/app/signin/signin-form.tsx
//
// The /signin surface. Two phases driven by `step`: enter email → enter the
// 6-digit code. Plus a "Continue with Google" link (a full-page <a>, NOT a
// fetch — the 302 chain to Google must be a top-level navigation). All real
// work happens in the Server Actions; this island is markup + a submit-disable.

import { useFormStatus } from "react-dom";
import { requestOtpAction, verifyOtpAction } from "./actions";

export interface SignInFormProps {
  step: "email" | "code";
  emailPrefill: string;
  next: string;
  googleConfigured: boolean;
  error?: string;
}

// `useFormStatus` reflects the enclosing <form>'s action, so the submit lock
// resets after each action + redirect. A manual `useState` flag would survive
// the client-side soft-nav between the email and code steps and stay stuck on,
// dead-locking the verify button.
function SubmitButton({
  children,
}: {
  children: React.ReactNode;
}): React.ReactNode {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="dc-btn dc-btn--block" disabled={pending}>
      {children}
      <span className="dc-btn__arrow" aria-hidden>
        →
      </span>
    </button>
  );
}

export function SignInForm(props: SignInFormProps): React.ReactNode {
  const googleHref = `/api/auth/google/start?next=${encodeURIComponent(props.next)}`;

  return (
    <div className="dc-form">
      {props.error ? (
        <div role="alert" className="dc-notice dc-notice--alert">
          {props.error}
        </div>
      ) : null}

      {props.step === "code" ? (
        <form action={verifyOtpAction}>
          <div className="dc-field">
            <label className="dc-field__lbl" htmlFor="code">
              Enter your code
            </label>
            <input
              className="dc-input"
              id="code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              placeholder="••••••"
            />
            <p className="dc-help">
              We emailed a 6-digit code to{" "}
              <strong>{props.emailPrefill || "your inbox"}</strong>. It expires
              in 10 minutes. Check spam if it&rsquo;s not there.
            </p>
          </div>
          <input type="hidden" name="email" value={props.emailPrefill} />
          <input type="hidden" name="next" value={props.next} />
          <SubmitButton>Verify &amp; sign in</SubmitButton>
          <p className="dc-form-foot">
            <a
              className="dc-inline-link"
              href={`/signin?email=${encodeURIComponent(props.emailPrefill)}&next=${encodeURIComponent(props.next)}`}
            >
              ← Use a different email
            </a>
          </p>
        </form>
      ) : (
        <>
          <form action={requestOtpAction}>
            <div className="dc-field">
              <label className="dc-field__lbl" htmlFor="email">
                Email
              </label>
              <input
                className="dc-input"
                id="email"
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                inputMode="email"
                spellCheck={false}
                defaultValue={props.emailPrefill}
                placeholder="founder@yourcompany.com"
              />
              <p className="dc-help">
                We&rsquo;ll email you a 6-digit code to sign in — no password.
              </p>
            </div>
            <input type="hidden" name="next" value={props.next} />
            <SubmitButton>Email me a code</SubmitButton>
          </form>

          {props.googleConfigured ? (
            <>
              <div className="dc-signin__or" aria-hidden>
                or
              </div>
              <a className="dc-btn dc-btn--ghost dc-btn--block" href={googleHref}>
                Continue with Google
              </a>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
