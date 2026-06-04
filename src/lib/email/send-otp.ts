// src/lib/email/send-otp.ts
//
// Fires the passwordless sign-in code email via Resend. Same fire-and-forget
// contract as send-trial-welcome (structured result, never throws, no-op when
// RESEND_API_KEY unset / in test). In non-prod it also logs the code so the
// dev terminal can read it without a real inbox — NEVER logged in production.

import { render } from "@react-email/render";
import { AUDITS_FROM_HEADER, BRAND_NAME, SUPPORT_EMAIL } from "@/lib/brand";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";
import { OtpCodeEmail, type OtpCodeEmailProps } from "./otp-code";
import { sendEmail } from "./resend-client";

export const OTP_SUBJECT = `Your ${BRAND_NAME} sign-in code`;

export interface SendOtpArgs {
  to: string;
  code: string;
}

export interface SendOtpDeps {
  send?: typeof sendEmail;
}

export type SendOtpResult =
  | { ok: true; sent: true; messageId: string | null }
  | { ok: false; reason: string };

export async function sendOtpEmail(
  args: SendOtpArgs,
  deps: SendOtpDeps = {},
): Promise<SendOtpResult> {
  // Dev affordance: surface the code in the terminal when there's no real
  // mail delivery. Hard-gated on non-production so a prod log never leaks it.
  if (process.env["NODE_ENV"] !== "production") {
    // eslint-disable-next-line no-console
    console.warn(
      "[otp] dev code",
      loggerSafe({ to: args.to }),
      `code=${args.code}`,
    );
  }

  const props: OtpCodeEmailProps = { code: args.code };
  const tree = OtpCodeEmail(props);
  const html = await render(tree, { plainText: false });
  const text = await render(tree, { plainText: true });

  const sender = deps.send ?? sendEmail;
  try {
    const result = await sender({
      from: AUDITS_FROM_HEADER,
      to: args.to,
      subject: OTP_SUBJECT,
      html,
      text,
      replyTo: SUPPORT_EMAIL,
    });
    if (result.ok) return { ok: true, sent: true, messageId: result.id };
    // eslint-disable-next-line no-console
    console.warn(
      "[otp] send failed",
      loggerSafe({ status: result.status, message: result.message }),
    );
    return { ok: false, reason: `${result.status}: ${result.message}` };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[otp] sender threw", loggerSafe({ error: describeError(err) }));
    return { ok: false, reason: describeError(err) };
  }
}
