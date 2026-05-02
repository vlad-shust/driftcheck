"use client";

// Client island for the audit intake form. POSTs to /api/audit via fetch,
// renders inline errors mapped from the API's discriminated error codes,
// and redirects to /audits/{auditRunId} on 202.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const BRAND_COLOR = "#1E3A8A";

interface ErrorPayload {
  code: string;
  detail?: string;
}

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; error: ErrorPayload; status: number };

export function IntakeForm(): React.ReactNode {
  const [state, setState] = useState<SubmitState>({ kind: "idle" });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState({ kind: "submitting" });

    let res: Response;
    try {
      res = await fetch("/api/audit", { method: "POST", body: form });
    } catch (err) {
      setState({
        kind: "error",
        status: 0,
        error: {
          code: "network",
          detail:
            err instanceof Error
              ? err.message
              : "Network error. Check your connection and try again.",
        },
      });
      return;
    }

    if (res.status === 202) {
      const body = (await res.json().catch(() => null)) as
        | { auditRunId?: string }
        | null;
      if (body?.auditRunId) {
        window.location.assign(`/audits/${body.auditRunId}`);
        return;
      }
      // Body shape unexpected — fall through to error state.
      setState({
        kind: "error",
        status: 202,
        error: { code: "internal", detail: "Submission accepted but no run id was returned." },
      });
      return;
    }

    const body = (await res.json().catch(() => null)) as
      | { error?: ErrorPayload }
      | null;
    setState({
      kind: "error",
      status: res.status,
      error: body?.error ?? { code: "unknown", detail: `HTTP ${res.status}` },
    });
  }

  const submitting = state.kind === "submitting";

  return (
    <form onSubmit={onSubmit} className="mt-8 space-y-5">
      {state.kind === "error" ? <ErrorBanner state={state} /> : null}

      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="founder@yourcompany.com"
          disabled={submitting}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="stripeKey">
          Stripe restricted key (read-only scopes)
        </Label>
        <Input
          id="stripeKey"
          name="stripeKey"
          type="password"
          required
          pattern="^rk_(live|test)_.+"
          placeholder="rk_live_…"
          disabled={submitting}
        />
        <p className="text-xs text-slate-500">
          Required scopes (all read): customers, subscriptions, invoices,
          charges, events, webhook_endpoints, prices, products. We reject any
          key that includes a write scope.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="csv">App-DB CSV (optional)</Label>
        <Input
          id="csv"
          name="csv"
          type="file"
          accept=".csv,text/csv"
          disabled={submitting}
        />
        <p className="text-xs text-slate-500">
          Columns:{" "}
          <code className="rounded bg-slate-100 px-1 font-mono text-xs">
            external_customer_id, email, plan_code, status, current_period_end,
            created_at
          </code>
          . Without it we still surface webhook delivery and silent-fail
          findings.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="source">How did you find us? (optional)</Label>
        <Input
          id="source"
          name="source"
          type="text"
          placeholder="e.g. r/stripe, Hacker News, a friend"
          disabled={submitting}
        />
      </div>

      <Button
        type="submit"
        size="lg"
        style={{ backgroundColor: BRAND_COLOR }}
        className="w-full text-white hover:opacity-90 disabled:opacity-60"
        disabled={submitting}
      >
        {submitting
          ? "Queueing your audit…"
          : "Run my free Stripe Leak Audit"}
      </Button>
      <p className="text-xs text-slate-500">
        We never see card data. The key never leaves our worker unencrypted.
        You can delete the workspace from your dashboard at any time (7-day
        hard purge).
      </p>
    </form>
  );
}

function ErrorBanner({
  state,
}: {
  state: { kind: "error"; error: ErrorPayload; status: number };
}): React.ReactNode {
  const { headline, body } = mapError(state.error, state.status);
  return (
    <div
      role="alert"
      className="rounded-md border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
    >
      <p className="font-semibold">{headline}</p>
      <p className="mt-1">{body}</p>
    </div>
  );
}

function mapError(
  error: ErrorPayload,
  status: number,
): { headline: string; body: string } {
  // Empty-string detail is treated as missing — the API uses "" to mean
  // "no extra context" on probe failures, and falling through to it
  // produces an empty paragraph in the banner.
  const detail =
    typeof error.detail === "string" && error.detail.trim() !== ""
      ? error.detail
      : undefined;

  // Probe failures pass the inner reason as `error.code`. Common values
  // surface specific copy; everything else falls through to the generic
  // detail-based path.
  switch (error.code) {
    case "rate_limit":
      return {
        headline: "Slow down a moment.",
        body:
          detail ??
          "Too many submissions from this IP or email. Try again in an hour.",
      };
    case "csv_too_large":
      return {
        headline: "CSV is too large.",
        body:
          detail ??
          "We accept up to 10 MB. Larger datasets are part of our deeper-audit upsell — contact us.",
      };
    case "csv_malformed":
      return {
        headline: "CSV had errors.",
        body:
          detail ??
          "More than 5% of rows failed validation. Check the column list and try again.",
      };
    case "validation":
      return {
        headline: "Please check the form.",
        body: detail ?? "Email and Stripe key are required.",
      };
    case "write_scope":
    case "write_scope_detected":
      return {
        headline: "That key has write scopes.",
        body: "We only accept read-only restricted keys. Create a new key in your Stripe dashboard with read-only scopes for customers, subscriptions, invoices, charges, events, webhook_endpoints, prices, and products.",
      };
    case "auth_failed":
    case "invalid_key":
    case "unauthorized":
      return {
        headline: "Stripe rejected the key.",
        body:
          detail ??
          "Stripe didn't accept that key. Double-check it (or create a fresh restricted key with read-only scopes).",
      };
    case "stripe_error":
      return {
        headline: "Stripe didn't respond.",
        body: "Try again in a minute. If it keeps happening, ping us.",
      };
    case "not_configured":
      return {
        headline: "Service not configured.",
        body:
          detail ??
          "Our setup isn't complete on this environment. Reach out and we'll fix it.",
      };
    case "bad_form":
      return {
        headline: "Form submission was malformed.",
        body: "Refresh the page and try again.",
      };
    case "network":
      return {
        headline: "Network error.",
        body: detail ?? "Check your connection and try again.",
      };
    default:
      return {
        headline: status >= 500 ? "Something went wrong on our side." : "Couldn't process that submission.",
        body: detail ?? "Try again, or contact us if it keeps happening.",
      };
  }
}
