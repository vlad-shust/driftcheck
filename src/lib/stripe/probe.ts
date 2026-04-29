// src/lib/stripe/probe.ts
//
// Stripe-API does not expose a restricted key's scope set, so we cannot
// directly reject keys with write scopes — we trust the 3 read probes and
// rely on the UI to instruct users to use read-only scopes. Real
// write-scope detection is V1.5.

import type { StripeAccountId } from "@/lib/types/brand";
import { StripeAccountId as toStripeAccountId } from "@/lib/types/brand";
import { RESTRICTED_KEY_RE } from "@/lib/validation/patterns";

export type ProbeFailure =
  | "key_missing"
  | "key_shape_invalid"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "stripe_error"
  | "network_error"
  | "unexpected_response";

export type ProbeResult =
  | {
      ok: true;
      accountId: StripeAccountId;
      customersReadable: boolean;
      webhookEndpointsReadable: boolean;
    }
  | { ok: false; reason: ProbeFailure; detail?: string };

const STRIPE_BASE = "https://api.stripe.com/v1";

export interface ProbeDeps {
  fetch: typeof globalThis.fetch;
  stripeApiVersion?: string;
}

export async function probeRestrictedKey(
  key: string,
  deps: ProbeDeps,
): Promise<ProbeResult> {
  if (!key) return { ok: false, reason: "key_missing" };
  if (!RESTRICTED_KEY_RE.test(key)) {
    return {
      ok: false,
      reason: "key_shape_invalid",
      detail: "expected key to start with rk_test_ or rk_live_",
    };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
  };
  if (deps.stripeApiVersion) {
    headers["Stripe-Version"] = deps.stripeApiVersion;
  }

  const accountResp = await safeFetch(deps.fetch, `${STRIPE_BASE}/account`, headers);
  if (!accountResp.ok) return accountResp.failure;
  const accountData = accountResp.json as { id?: unknown };
  if (typeof accountData.id !== "string") {
    return {
      ok: false,
      reason: "unexpected_response",
      detail: "/v1/account did not return an id",
    };
  }
  const accountId = toStripeAccountId(accountData.id);

  const customersResp = await safeFetch(
    deps.fetch,
    `${STRIPE_BASE}/customers?limit=1`,
    headers,
  );
  if (!customersResp.ok) return customersResp.failure;

  const endpointsResp = await safeFetch(
    deps.fetch,
    `${STRIPE_BASE}/webhook_endpoints?limit=1`,
    headers,
  );
  if (!endpointsResp.ok) return endpointsResp.failure;

  return {
    ok: true,
    accountId,
    customersReadable: true,
    webhookEndpointsReadable: true,
  };
}

// ─── Internals ────────────────────────────────────────────────────────────

type FetchOk = { ok: true; json: unknown };
type FetchFail = { ok: false; failure: ProbeResult & { ok: false } };

async function safeFetch(
  fetchFn: typeof globalThis.fetch,
  url: string,
  headers: Record<string, string>,
): Promise<FetchOk | FetchFail> {
  let resp: Response;
  try {
    resp = await fetchFn(url, { method: "GET", headers });
  } catch (err) {
    return {
      ok: false,
      failure: {
        ok: false,
        reason: "network_error",
        detail: err instanceof Error ? err.message : String(err),
      },
    };
  }

  if (resp.status === 401) {
    return { ok: false, failure: { ok: false, reason: "unauthorized" } };
  }
  if (resp.status === 403) {
    return { ok: false, failure: { ok: false, reason: "forbidden" } };
  }
  if (resp.status === 429) {
    return { ok: false, failure: { ok: false, reason: "rate_limited" } };
  }
  if (resp.status >= 500) {
    return {
      ok: false,
      failure: {
        ok: false,
        reason: "stripe_error",
        detail: `HTTP ${resp.status}`,
      },
    };
  }
  if (!resp.ok) {
    return {
      ok: false,
      failure: {
        ok: false,
        reason: "unexpected_response",
        detail: `HTTP ${resp.status}`,
      },
    };
  }

  let json: unknown;
  try {
    json = await resp.json();
  } catch (err) {
    return {
      ok: false,
      failure: {
        ok: false,
        reason: "unexpected_response",
        detail: `JSON parse failed: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
  return { ok: true, json };
}
