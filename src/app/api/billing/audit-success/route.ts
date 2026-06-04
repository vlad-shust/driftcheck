// src/app/api/billing/audit-success/route.ts
//
// Stripe Checkout success_url for a paid ENTRY audit ($12.99 key-only / $20
// key+CSV) lands here. The audit_run row already exists (created at
// `status: "pending"` during intake finalize); its pipeline fire was deferred
// behind this payment. We verify the payment server-side, fire the deferred
// recon→pdf→email pipeline, and redirect to the live status page for the run.
// Like rerun-success, no session cookie is issued — a one-time-audit buyer is
// not an /account holder.
//
// All the logic lives in `processPaidAuditSuccess` (paid-audit-fulfillment.ts)
// so it's unit-testable without loading the Stripe SDK; this file wires
// `getStripe()` + maps the outcome to redirects.

import { NextRequest, NextResponse } from "next/server";
import { getStripe } from "@/lib/billing/stripe";
import {
  defaultFulfillPaidAuditDeps,
  fulfillPaidAudit,
  processPaidAuditSuccess,
  type PaidAuditSuccessDeps,
} from "@/lib/billing/paid-audit-fulfillment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function defaultDeps(): PaidAuditSuccessDeps {
  const fulfillDeps = defaultFulfillPaidAuditDeps();
  return {
    retrieveSession: (sessionId) =>
      getStripe().checkout.sessions.retrieve(sessionId),
    fulfill: (args) => fulfillPaidAudit(args, fulfillDeps),
  };
}

export async function GET(req: NextRequest): Promise<Response> {
  const sessionId = req.nextUrl.searchParams.get("session_id");
  const outcome = await processPaidAuditSuccess(sessionId, defaultDeps());

  switch (outcome.kind) {
    case "fulfilled":
      return NextResponse.redirect(
        new URL(`/audits/${outcome.auditRunId}`, req.url),
      );
    case "pending":
      // Paid, but the pipeline fire threw — land the user on their run's page
      // with a reassuring flag. The webhook backstop fires the pipeline; their
      // PDF still arrives by email.
      return NextResponse.redirect(
        new URL(`/audits/${outcome.auditRunId}?paid_pending=1`, req.url),
      );
    case "rejected":
      return NextResponse.redirect(
        new URL(`/?from=paid_audit&reason=${outcome.reason}`, req.url),
      );
  }
}
