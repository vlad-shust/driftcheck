// src/lib/stripe/probe.test.ts
import { describe, expect, it, vi } from "vitest";
import { probeRestrictedKey } from "./probe";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("probeRestrictedKey", () => {
  it("rejects a missing key", async () => {
    const fetchFn = vi.fn();
    const out = await probeRestrictedKey("", { fetch: fetchFn });
    expect(out).toEqual({ ok: false, reason: "key_missing" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects a key without rk_ prefix", async () => {
    const fetchFn = vi.fn();
    const out = await probeRestrictedKey("sk_test_abc", { fetch: fetchFn });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe("key_shape_invalid");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("succeeds when all three calls return 200", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { id: "acct_123abc" }))
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }));

    const out = await probeRestrictedKey("rk_test_validkey", { fetch: fetchFn });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.accountId).toBe("acct_123abc");
      expect(out.customersReadable).toBe(true);
      expect(out.webhookEndpointsReadable).toBe(true);
    }
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("returns unauthorized on 401 from /account", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(401, { error: { type: "auth" } }));
    const out = await probeRestrictedKey("rk_test_bad", { fetch: fetchFn });
    expect(out).toEqual({ ok: false, reason: "unauthorized" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("returns forbidden on 403 from /customers (key missing read scope)", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { id: "acct_x" }))
      .mockResolvedValueOnce(jsonResponse(403, { error: { type: "permission" } }));
    const out = await probeRestrictedKey("rk_test_partial", { fetch: fetchFn });
    expect(out).toEqual({ ok: false, reason: "forbidden" });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns rate_limited on 429", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(429, { error: { type: "rate" } }));
    const out = await probeRestrictedKey("rk_test_throttled", { fetch: fetchFn });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe("rate_limited");
  });

  it("returns stripe_error on 500", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(503, { error: "outage" }));
    const out = await probeRestrictedKey("rk_test_x", { fetch: fetchFn });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe("stripe_error");
  });

  it("returns network_error when fetch throws", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const out = await probeRestrictedKey("rk_test_x", { fetch: fetchFn });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("network_error");
      expect(out.detail).toMatch(/ECONNREFUSED/);
    }
  });

  it("returns unexpected_response when /account body lacks id", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { weird: "shape" }));
    const out = await probeRestrictedKey("rk_test_x", { fetch: fetchFn });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe("unexpected_response");
  });

  it("forwards Stripe-Version header when supplied", async () => {
    const fetchFn = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { id: "acct_v" }))
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }));
    await probeRestrictedKey("rk_test_x", {
      fetch: fetchFn,
      stripeApiVersion: "2025-08-27.basil",
    });
    const firstCall = fetchFn.mock.calls[0];
    expect(firstCall).toBeDefined();
    const init = firstCall?.[1] as { headers: Record<string, string> };
    expect(init.headers["Stripe-Version"]).toBe("2025-08-27.basil");
    expect(init.headers["Authorization"]).toBe("Bearer rk_test_x");
  });
});
