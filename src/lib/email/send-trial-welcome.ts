// src/lib/email/send-trial-welcome.ts
//
// Fires the trial-welcome email at trial start. Called from the
// `checkout.session.completed` webhook handler. Fire-and-forget contract:
// returns a structured result, never throws, env-gated on RESEND_API_KEY.
// If the send fails the webhook still returns 200 — re-sending a welcome
// email on Stripe retry would be worse than missing one.

import { render } from "@react-email/render";
import { AUDITS_FROM_HEADER, buildAccountUrl, SUPPORT_EMAIL } from "@/lib/brand";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";
import {
  TrialWelcomeEmail,
  type TrialWelcomeEmailProps,
} from "./trial-welcome";
import { sendEmail } from "./resend-client";

export const TRIAL_WELCOME_SUBJECT =
  "Your Driftcheck Monitor trial is live.";

export interface SendTrialWelcomeArgs {
  to: string;
  trialEndsAt: Date;
}

export interface SendTrialWelcomeDeps {
  send?: typeof sendEmail;
}

export type SendTrialWelcomeResult =
  | { ok: true; sent: true; messageId: string | null }
  | { ok: true; skipped: "no-api-key" | "noop" }
  | { ok: false; reason: string };

export async function sendTrialWelcome(
  args: SendTrialWelcomeArgs,
  deps: SendTrialWelcomeDeps = {},
): Promise<SendTrialWelcomeResult> {
  const props: TrialWelcomeEmailProps = {
    trialEndsAt: args.trialEndsAt,
    accountUrl: buildAccountUrl({ email: args.to }),
  };
  const tree = TrialWelcomeEmail(props);
  const html = await render(tree, { plainText: false });
  const text = await render(tree, { plainText: true });

  const sender = deps.send ?? sendEmail;
  try {
    const result = await sender({
      from: AUDITS_FROM_HEADER,
      to: args.to,
      subject: TRIAL_WELCOME_SUBJECT,
      html,
      text,
      replyTo: SUPPORT_EMAIL,
    });
    if (result.ok) {
      return { ok: true, sent: true, messageId: result.id };
    }
    // Permanent 4xx or transient — webhook doesn't retry either; we just log.
    // eslint-disable-next-line no-console
    console.warn(
      "[trial-welcome] send failed — not retrying from webhook",
      loggerSafe({ status: result.status, message: result.message }),
    );
    return { ok: false, reason: `${result.status}: ${result.message}` };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[trial-welcome] sender threw — not retrying from webhook",
      loggerSafe({ error: describeError(err) }),
    );
    return { ok: false, reason: describeError(err) };
  }
}
