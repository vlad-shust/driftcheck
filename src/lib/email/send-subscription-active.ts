// src/lib/email/send-subscription-active.ts
//
// Fires the subscription-active email on `customer.subscription.updated`
// when the status transitions OUT OF `active` INTO `active` (typically
// trialing → active after card-add; also past_due → active on retry success).
// Same fire-and-forget contract as send-trial-welcome.

import { render } from "@react-email/render";
import { AUDITS_FROM_HEADER, buildAccountUrl, SUPPORT_EMAIL } from "@/lib/brand";
import { describeError } from "@/lib/errors/describe";
import { loggerSafe } from "@/lib/log/safe";
import {
  SubscriptionActiveEmail,
  type SubscriptionActiveEmailProps,
} from "./subscription-active";
import { sendEmail } from "./resend-client";

export const SUBSCRIPTION_ACTIVE_SUBJECT =
  "You're subscribed to Driftcheck Monitor.";

export interface SendSubscriptionActiveArgs {
  to: string;
  nextBillAt: Date | null;
}

export interface SendSubscriptionActiveDeps {
  send?: typeof sendEmail;
}

export type SendSubscriptionActiveResult =
  | { ok: true; sent: true; messageId: string | null }
  | { ok: false; reason: string };

export async function sendSubscriptionActive(
  args: SendSubscriptionActiveArgs,
  deps: SendSubscriptionActiveDeps = {},
): Promise<SendSubscriptionActiveResult> {
  const props: SubscriptionActiveEmailProps = {
    nextBillAt: args.nextBillAt,
    accountUrl: buildAccountUrl({ email: args.to }),
  };
  const tree = SubscriptionActiveEmail(props);
  const html = await render(tree, { plainText: false });
  const text = await render(tree, { plainText: true });

  const sender = deps.send ?? sendEmail;
  try {
    const result = await sender({
      from: AUDITS_FROM_HEADER,
      to: args.to,
      subject: SUBSCRIPTION_ACTIVE_SUBJECT,
      html,
      text,
      replyTo: SUPPORT_EMAIL,
    });
    if (result.ok) {
      return { ok: true, sent: true, messageId: result.id };
    }
    // eslint-disable-next-line no-console
    console.warn(
      "[subscription-active] send failed — not retrying from webhook",
      loggerSafe({ status: result.status, message: result.message }),
    );
    return { ok: false, reason: `${result.status}: ${result.message}` };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      "[subscription-active] sender threw — not retrying from webhook",
      loggerSafe({ error: describeError(err) }),
    );
    return { ok: false, reason: describeError(err) };
  }
}
