// src/app/api/billing/rerun-success/route.ts
//
// Stripe Checkout success_url for a paid ($12.99) audit re-run lands here.
// Unlike the subscription redeem-success route, this does NOT issue a session
// cookie — a re-run buyer is an anonymous free-audit user, not an /account
// holder. We verify the payment server-side, spin a fresh audit_run, and
// redirect to the live status page for the new run.
//
// All the logic lives in `processRerunSuccess` (in rerun-fulfillment.ts) so it
// can be unit-tested without loading the Stripe SDK; this file just wires
// `getStripe()` + maps the outcome to redirects.

import { NextRequest, NextResponse } from "next/server";
import { getStripe } from "@/lib/billing/stripe";
import {
  defaultFulfillRerunDeps,
  fulfillRerun,
  processRerunSuccess,
  type RerunSuccessDeps,
} from "@/lib/billing/rerun-fulfillment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function defaultDeps(): RerunSuccessDeps {
  const fulfillDeps = defaultFulfillRerunDeps();
  return {
    retrieveSession: (sessionId) =>
      getStripe().checkout.sessions.retrieve(sessionId),
    fulfill: (args) => fulfillRerun(args, fulfillDeps),
  };
}

export async function GET(req: NextRequest): Promise<Response> {
  const sessionId = req.nextUrl.searchParams.get("session_id");
  const outcome = await processRerunSuccess(sessionId, defaultDeps());

  switch (outcome.kind) {
    case "fulfilled":
      return NextResponse.redirect(
        new URL(`/audits/${outcome.newRunId}`, req.url),
      );
    case "pending":
      // We can't show the run id (fulfillment threw before returning one), but
      // the user paid — send them home with a reassuring flag rather than an
      // error. The webhook creates the run; their PDF still arrives by email.
      return NextResponse.redirect(new URL(`/?rerun_pending=1`, req.url));
    case "rejected":
      return NextResponse.redirect(
        new URL(`/?from=rerun&reason=${outcome.reason}`, req.url),
      );
  }
}
