// src/app/api/billing/redeem-success/route.ts
//
// Stripe Checkout success_url lands here, NOT directly on /account.
// Why: /account is a Server Component; Next.js 16 forbids `cookies().set()`
// during Server Component render. The session-cookie issue has to happen
// in a Route Handler (where cookie mutation is allowed), so we redeem the
// session_id here, set the cookie, then redirect to /account.
//
// This handler is a one-shot bearer-link consumer — Stripe's `session_id`
// is good for ~24h after checkout and grants the cookie to whoever holds
// the URL. The webhook-side `bindWorkspaceForCheckout` is the authoritative
// link between checkout and workspace; this handler just upgrades the
// browser session.

import { NextRequest, NextResponse } from "next/server";
import { redeemCheckoutSession } from "@/lib/billing/redeem-session";
import {
  defaultFulfillMonitorTrialDeps,
  fulfillMonitorTrialFirstScan,
} from "@/lib/billing/monitor-trial-fulfillment";
import { setSessionCookie } from "@/lib/auth/session";
import { AuditRunId } from "@/lib/types/brand";
import { loggerSafe, scrubString } from "@/lib/log/safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const sessionId = req.nextUrl.searchParams.get("session_id");
  const welcome = req.nextUrl.searchParams.get("welcome") === "1";

  if (!sessionId) {
    return NextResponse.redirect(new URL("/upgrade", req.url));
  }

  let result: Awaited<ReturnType<typeof redeemCheckoutSession>>;
  try {
    result = await redeemCheckoutSession({ sessionId });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[redeem-success] redemption threw",
      loggerSafe({
        message: scrubString(err instanceof Error ? err.message : String(err)),
      }),
    );
    return NextResponse.redirect(
      new URL("/account?error=session_redeem_failed", req.url),
    );
  }

  if (result.kind === "ok") {
    await setSessionCookie(result.userId);

    // MONITOR-TRIAL onboarding fast-path: a card is now on file, so fire the
    // deferred free first scan synchronously (don't wait on the webhook).
    // Fail-OPEN — the webhook backstop fires the same run (deduped by the
    // `monitor-trial-<id>` Inngest id), so a throw here must never block the
    // redirect to /account.
    if (result.monitorTrialRunId) {
      try {
        await fulfillMonitorTrialFirstScan(
          {
            sessionId,
            auditRunId: AuditRunId(result.monitorTrialRunId),
          },
          defaultFulfillMonitorTrialDeps(),
        );
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(
          "[redeem-success] monitor-trial first scan fire failed — webhook backstop",
          loggerSafe({
            message: scrubString(
              err instanceof Error ? err.message : String(err),
            ),
          }),
        );
      }
    }

    const target = welcome ? "/account?welcome=1" : "/account";
    return NextResponse.redirect(new URL(target, req.url));
  }

  if (result.kind === "user_not_found") {
    // Structurally unreachable in production — defaultResolveUserIdByEmail
    // upserts, so a non-null user is always returned. Keep a sane redirect
    // for belt-and-suspenders. Never bounce to /upgrade with a generic
    // failure copy — the user already paid Stripe.
    return NextResponse.redirect(
      new URL("/account?error=webhook_pending", req.url),
    );
  }

  return NextResponse.redirect(
    new URL("/account?error=session_redeem_failed", req.url),
  );
}
