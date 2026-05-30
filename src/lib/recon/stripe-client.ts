// src/lib/recon/stripe-client.ts
//
// Token-bucketed Stripe paginator. 50 req/s cap leaves headroom under
// Stripe's 100/s live limit; fetch is injected so tests can stub.

import Bottleneck from "bottleneck";
import type {
  StripeEvent,
  StripeInvoice,
  StripeSubscription,
  StripeWebhookEndpoint,
} from "./types";

const STRIPE_BASE = "https://api.stripe.com/v1";
const MAX_PAGES = 1000;

export interface StripeClientDeps {
  fetch: typeof globalThis.fetch;
  apiKey: string;
  apiVersion?: string;
  /**
   * Override the API root. Used by integration tests that point at a
   * locally-running `stripe-mock` (default for prod is the constant
   * STRIPE_BASE). Must include the `/v1` suffix to match path joins.
   */
  baseUrl?: string;
}

interface StripeListPage<T> {
  object: "list";
  data: T[];
  has_more: boolean;
}

export class StripeClient {
  private readonly limiter: Bottleneck;
  private readonly headers: Record<string, string>;
  private readonly baseUrl: string;

  constructor(private readonly deps: StripeClientDeps) {
    this.limiter = new Bottleneck({
      reservoir: 50,
      reservoirRefreshAmount: 50,
      reservoirRefreshInterval: 1000,
      maxConcurrent: 10,
    });
    this.headers = {
      Authorization: `Bearer ${deps.apiKey}`,
      ...(deps.apiVersion ? { "Stripe-Version": deps.apiVersion } : {}),
    };
    this.baseUrl = deps.baseUrl ?? STRIPE_BASE;
  }

  async *paginate<T extends { id: string }>(
    pathAndQuery: string,
  ): AsyncGenerator<T> {
    let cursor: string | null = null;
    // 1000 pages × 100 rows = 100k rows. Guards against an infinite-cursor
    // bug that would otherwise spin until rate limit or process kill.
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(`${this.baseUrl}${pathAndQuery}`);
      if (!url.searchParams.has("limit")) {
        url.searchParams.set("limit", "100");
      }
      if (cursor) url.searchParams.set("starting_after", cursor);

      // Each retry attempt re-acquires a Bottleneck slot. Previously
       // fetchWithBackoff held one slot for up to 4 internal HTTP attempts,
       // which let sustained 5xx retries push real req/s past Stripe's 100/s
       // live cap.
      const pageData = await fetchWithBackoff<StripeListPage<T>>(
        this.limiter,
        this.deps.fetch,
        url.toString(),
        this.headers,
      );

      for (const row of pageData.data) yield row;
      if (!pageData.has_more || pageData.data.length === 0) return;
      const last = pageData.data[pageData.data.length - 1];
      if (!last) return;
      cursor = last.id;
    }
    throw new Error(
      `Stripe paginator exceeded ${MAX_PAGES} pages on ${pathAndQuery}; aborting to avoid runaway fetch loop`,
    );
  }

  listWebhookEndpoints(): AsyncGenerator<StripeWebhookEndpoint> {
    return this.paginate<StripeWebhookEndpoint>("/webhook_endpoints");
  }

  // §7.5: paid invoices in 90d, customer expanded so D5 can read email
  // without a follow-up call per row.
  listPaidInvoicesSince(
    sinceEpochSeconds: number,
  ): AsyncGenerator<StripeInvoice> {
    return this.paginate<StripeInvoice>(
      listPath("/invoices", {
        status: "paid",
        "created[gte]": sinceEpochSeconds,
        "expand[]": ["data.customer"],
      }),
    );
  }

  // Per-customer subs lookup for D5 severity gate. limit=10 covers the
  // typical case (a customer rarely has more than ~10 subs). The
  // orchestrator collects every status into an array, then
  // classifyGhostStatus inspects them all to pick the most-severe label
  // (no early-out at the page-iteration level).
  listSubscriptionsForCustomer(
    customerId: string,
  ): AsyncGenerator<StripeSubscription> {
    return this.paginate<StripeSubscription>(
      listPath("/subscriptions", {
        customer: customerId,
        status: "all",
        limit: 10,
        // Basil 2025-03-31+ moved billing periods to items; expand so D7
        // can read sub.items.data[0].current_period_end.
        "expand[]": ["data.items"],
      }),
    );
  }

  // §7.4 D3: all subs created in the scan window with customer expanded so
  // the detector can fall back to email when external_customer_id misses.
  listSubscriptionsCreatedSince(
    sinceEpochSeconds: number,
  ): AsyncGenerator<StripeSubscription> {
    return this.paginate<StripeSubscription>(
      listPath("/subscriptions", {
        status: "all",
        "created[gte]": sinceEpochSeconds,
        // data.items is required for D7 on Basil 2025-03-31+; data.customer
        // for D3's email-fallback lookup.
        "expand[]": ["data.customer", "data.items"],
      }),
    );
  }

  // §7.4 D8/D9: every non-canceled subscription (Stripe's default status
  // filter), regardless of creation date — an expiring card or stale coupon
  // isn't bound to the 90d window. Expansions: discounts→coupon for D8,
  // default_payment_method→card for D9, items.price.unit_amount for $ impact,
  // customer for the explanation/email.
  listActiveSubscriptions(): AsyncGenerator<StripeSubscription> {
    return this.paginate<StripeSubscription>(
      listPath("/subscriptions", {
        "expand[]": [
          "data.customer",
          "data.discounts",
          "data.default_payment_method",
          "data.items.data.price",
        ],
      }),
    );
  }

  // Stripe's `events` API retains 30d by default; the spec promises 90d and
  // the API delivers what it has.
  listEventsSince(sinceEpochSeconds: number): AsyncGenerator<StripeEvent> {
    return this.paginate<StripeEvent>(
      listPath("/events", { "created[gte]": sinceEpochSeconds }),
    );
  }
}

function listPath(
  resource: string,
  params: Record<string, string | number | readonly string[]>,
): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const v of value) sp.append(key, v);
    } else {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `${resource}?${qs}` : resource;
}

const MAX_RETRIES = 3;
const RETRY_AFTER_CEILING_MS = 30_000;

/** Parse a `Retry-After` header value as integer seconds. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

async function fetchWithBackoff<T>(
  limiter: Bottleneck,
  fetchFn: typeof globalThis.fetch,
  url: string,
  headers: Record<string, string>,
): Promise<T> {
  let attempt = 0;
  while (true) {
    // Each attempt acquires a fresh reservoir slot so retries count toward
    // the 50 req/s cap. The retry sleeps happen OUTSIDE schedule().
    let resp: Response | undefined;
    let networkErr: unknown;
    try {
      resp = await limiter.schedule(() =>
        fetchFn(url, { method: "GET", headers }),
      );
    } catch (err) {
      networkErr = err;
    }

    if (resp === undefined) {
      // Network errors: ECONNRESET, ETIMEDOUT, ENOTFOUND, etc.
      if (attempt < MAX_RETRIES) {
        await sleep(500 * 2 ** attempt);
        attempt++;
        continue;
      }
      throw new Error(
        `Stripe network error on ${url} after ${MAX_RETRIES + 1} attempts: ${
          networkErr instanceof Error ? networkErr.message : String(networkErr)
        }`,
      );
    }

    const retryable = resp.status === 429 || (resp.status >= 500 && resp.status < 600);
    if (retryable && attempt < MAX_RETRIES) {
      const ra = parseRetryAfter(resp.headers.get("retry-after"));
      const delay =
        ra !== null
          ? Math.min(ra * 1000, RETRY_AFTER_CEILING_MS)
          : 500 * 2 ** attempt;
      await sleep(delay);
      attempt++;
      continue;
    }
    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      throw new Error(`Stripe ${resp.status} on ${url}: ${body.slice(0, 200)}`);
    }
    return (await resp.json()) as T;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
