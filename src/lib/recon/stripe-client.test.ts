// src/lib/recon/stripe-client.test.ts
import { describe, expect, it, vi } from "vitest";
import { StripeClient } from "./stripe-client";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("StripeClient.paginate", () => {
  it("yields all rows across pages and stops on has_more=false", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({
          object: "list",
          has_more: true,
          data: [{ id: "we_1" }, { id: "we_2" }],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          object: "list",
          has_more: false,
          data: [{ id: "we_3" }],
        }),
      );

    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const rows: Array<{ id: string }> = [];
    for await (const r of client.paginate<{ id: string }>("/webhook_endpoints")) {
      rows.push(r);
    }
    expect(rows.map((r) => r.id)).toEqual(["we_1", "we_2", "we_3"]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // Second call should include starting_after=we_2
    const secondCall = fetchFn.mock.calls[1];
    expect(secondCall?.[0]).toMatch(/starting_after=we_2/);
  });

  it("retries with backoff on 429 (up to 3 retries)", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResp({}, 429))
      .mockResolvedValueOnce(jsonResp({}, 429))
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [{ id: "we_a" }] }),
      );

    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const rows: Array<{ id: string }> = [];
    for await (const r of client.paginate<{ id: string }>("/webhook_endpoints")) {
      rows.push(r);
    }
    expect(rows).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  }, 10000);

  it("C9: retries re-acquire Bottleneck slots (one schedule call per attempt)", async () => {
    // 4 sequential 429 responses force 3 retries → 4 attempts → 4 schedule calls.
    // Before the C9 fix, retries happened inside one schedule() invocation,
    // letting up to 4 actual fetches fire per Bottleneck slot.
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResp({}, 429))
      .mockResolvedValueOnce(jsonResp({}, 429))
      .mockResolvedValueOnce(jsonResp({}, 429))
      .mockResolvedValueOnce(jsonResp({}, 429));
    // Bottleneck.prototype.schedule is what we want to count, but spying on
    // an instance is cleaner and more local.
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    // Reach into the (private) limiter via cast — test-only.
    const limiter = (client as unknown as { limiter: { schedule: (fn: () => unknown) => unknown } }).limiter;
    const scheduleSpy = vi.spyOn(limiter, "schedule");
    await expect(async () => {
      for await (const _ of client.paginate<{ id: string }>("/webhook_endpoints")) {
        void _;
      }
    }).rejects.toThrow(/Stripe 429/);
    // 4 attempts (initial + 3 retries) ⇒ 4 limiter.schedule invocations,
    // each consuming one reservoir slot.
    expect(scheduleSpy).toHaveBeenCalledTimes(4);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  }, 15000);

  it("throws on non-OK non-429 response", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResp({ error: "bad" }, 401));
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const it = client.paginate<{ id: string }>("/webhook_endpoints");
    await expect(it.next()).rejects.toThrow(/Stripe 401/);
  });

  it("forwards Stripe-Version header when supplied", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [] }),
      );
    const client = new StripeClient({
      fetch: fetchFn,
      apiKey: "rk_test_x",
      apiVersion: "2025-08-27.basil",
    });
    for await (const _ of client.paginate("/webhook_endpoints")) {
      void _;
    }
    const init = fetchFn.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(init.headers["Stripe-Version"]).toBe("2025-08-27.basil");
    expect(init.headers["Authorization"]).toBe("Bearer rk_test_x");
  });

  it("encodes the events filter with created[gte] correctly", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    for await (const _ of client.listEventsSince(1735689600)) {
      void _;
    }
    expect(fetchFn.mock.calls[0]?.[0]).toMatch(/created%5Bgte%5D=1735689600/);
  });

  it("paid-invoices URL includes status=paid + customer expansion", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    for await (const _ of client.listPaidInvoicesSince(1735689600)) {
      void _;
    }
    const url = fetchFn.mock.calls[0]?.[0] as string;
    expect(url).toMatch(/status=paid/);
    expect(url).toMatch(/created%5Bgte%5D=1735689600/);
    expect(url).toMatch(/expand%5B%5D=data.customer/);
  });

  it("subscriptions-for-customer URL filters by customer + status=all", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    for await (const _ of client.listSubscriptionsForCustomer("cus_123")) {
      void _;
    }
    const url = fetchFn.mock.calls[0]?.[0] as string;
    expect(url).toMatch(/customer=cus_123/);
    expect(url).toMatch(/status=all/);
  });

  it("subscriptions-created-since URL filters status=all + expands customer", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    for await (const _ of client.listSubscriptionsCreatedSince(1735689600)) {
      void _;
    }
    const url = fetchFn.mock.calls[0]?.[0] as string;
    expect(url).toMatch(/status=all/);
    expect(url).toMatch(/created%5Bgte%5D=1735689600/);
    expect(url).toMatch(/expand%5B%5D=data.customer/);
  });

  it("retries on 503 then succeeds", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResp({ error: "outage" }, 503))
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [{ id: "we_x" }] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const rows: Array<{ id: string }> = [];
    for await (const r of client.paginate<{ id: string }>("/webhook_endpoints")) {
      rows.push(r);
    }
    expect(rows).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  }, 10000);

  it("retries on a thrown network error then succeeds", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(Object.assign(new Error("ECONNRESET"), { code: "ECONNRESET" }))
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [{ id: "we_y" }] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const rows: Array<{ id: string }> = [];
    for await (const r of client.paginate<{ id: string }>("/webhook_endpoints")) {
      rows.push(r);
    }
    expect(rows).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  }, 10000);

  it("throws after 1000 pages of has_more: true (R7 runaway guard)", async () => {
    // Always return has_more=true with one row; paginator must abort
    // after 1000 pages instead of spinning forever.
    let pageNum = 0;
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => {
        pageNum++;
        return jsonResp({
          object: "list",
          has_more: true,
          data: [{ id: `row_${pageNum}` }],
        });
      });
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const it = client.paginate<{ id: string }>("/webhook_endpoints");
    await expect(async () => {
      for await (const _ of it) void _;
    }).rejects.toThrow(/exceeded 1000 pages/);
    // Capped at 1000 pages even though the mock would happily continue.
    expect(fetchFn).toHaveBeenCalledTimes(1000);
  }, 30000);

  it("honors Retry-After header on 429 (clamped to 30s ceiling)", async () => {
    // Spy on the global setTimeout so we can inspect the requested delay.
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response("{}", {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "1" },
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({ object: "list", has_more: false, data: [{ id: "we_z" }] }),
      );
    const client = new StripeClient({ fetch: fetchFn, apiKey: "rk_test_x" });
    const rows: Array<{ id: string }> = [];
    for await (const r of client.paginate<{ id: string }>("/webhook_endpoints")) {
      rows.push(r);
    }
    expect(rows).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // The retry-after-driven sleep should be 1000 ms (1 second).
    const calls = setTimeoutSpy.mock.calls;
    const sawRetryAfterDelay = calls.some(([, delay]) => delay === 1000);
    expect(sawRetryAfterDelay).toBe(true);
    setTimeoutSpy.mockRestore();
  }, 10000);
});
