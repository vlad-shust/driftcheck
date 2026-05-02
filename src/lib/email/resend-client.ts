// src/lib/email/resend-client.ts
//
// Thin Resend wrapper. Two reasons this exists rather than calling the SDK
// from `sendAuditEmail`:
//   1. Lazy + memoized client construction so missing RESEND_API_KEY (dev,
//      tests, pre-DNS-rename) is a no-op success rather than a crash.
//   2. Maps the SDK's `{ data, error }` discriminated union into a transient
//      / permanent classification — the orchestrator throws on `transient`
//      so Inngest retries with backoff, and silently logs `transient: false`
//      so a permanent 4xx (bad From, bounced address, validation) doesn't
//      retry-loop.

import { Resend } from "resend";
import { loggerSafe, scrubString } from "@/lib/log/safe";

export interface SendEmailArgs {
  from: string;
  /** Single recipient — V1 audits are 1:1, never broadcasts. */
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export type SendEmailResult =
  | { ok: true; id: string | null }
  | { ok: false; status: number; transient: boolean; message: string };

export interface ResendClientDeps {
  /** Defaults to reading RESEND_API_KEY from env. Test injection point. */
  apiKey?: string | undefined;
  /** Test stub that mimics resend's `emails.send`. */
  send?: (
    args: SendEmailArgs,
  ) => Promise<{
    data: { id: string } | null;
    error: { message: string; statusCode: number | null } | null;
  }>;
  /** When true, treat the call as a no-op success (test / dev / no-key). */
  noop?: boolean;
}

let cachedClient: Resend | null = null;

function getResend(apiKey: string): Resend {
  if (cachedClient !== null) return cachedClient;
  cachedClient = new Resend(apiKey);
  return cachedClient;
}

/**
 * Send an email through Resend. Behavior:
 *   - No-op success when `RESEND_API_KEY` is unset OR `NODE_ENV === 'test'`.
 *     This is deliberate: dev runs (and the vitest suite) can exercise the
 *     full pipeline without hitting Resend, and the brand-rename DNS hasn't
 *     landed in prod yet so prod-without-key is also a graceful no-op.
 *   - 4xx → `{ ok: false, transient: false, ... }` so the caller logs +
 *     returns instead of throwing inside `step.run` (a thrown step retries,
 *     and a permanent 4xx never recovers).
 *   - 5xx / network → `{ ok: false, transient: true, ... }` so the caller
 *     throws and Inngest retries with exponential backoff.
 */
export async function sendEmail(
  args: SendEmailArgs,
  deps: ResendClientDeps = {},
): Promise<SendEmailResult> {
  const apiKey = deps.apiKey ?? process.env["RESEND_API_KEY"];
  const isTest = process.env["NODE_ENV"] === "test";
  const isNoop = deps.noop === true || isTest || !apiKey;

  if (isNoop) {
    // eslint-disable-next-line no-console
    console.warn(
      "[resend] no-op send (test env or RESEND_API_KEY unset)",
      loggerSafe({ to: args.to, subject: args.subject }),
    );
    return { ok: true, id: null };
  }

  // Default send implementation — wraps the Resend SDK.
  const send =
    deps.send ??
    (async (a: SendEmailArgs) => {
      const client = getResend(apiKey);
      const res = await client.emails.send({
        from: a.from,
        to: a.to,
        subject: a.subject,
        html: a.html,
        text: a.text,
        ...(a.replyTo ? { replyTo: a.replyTo } : {}),
      });
      return {
        data: res.data ? { id: res.data.id } : null,
        error: res.error
          ? { message: res.error.message, statusCode: res.error.statusCode }
          : null,
      };
    });

  try {
    const res = await send(args);
    if (res.error !== null) {
      const status = res.error.statusCode ?? 500;
      const transient = status >= 500 || status === 429 || status === 0;
      const message = scrubString(res.error.message);
      return { ok: false, status, transient, message };
    }
    return { ok: true, id: res.data?.id ?? null };
  } catch (err) {
    // Network errors land here. Treat as transient — retrying makes sense.
    const message = scrubString(
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false, status: 0, transient: true, message };
  }
}
