// src/app/upgrade/actions.test.ts
//
// Pins the audit_run gate on the /upgrade Server Action. The gate matches
// the page-level guard: only callers with a valid, DB-resident audit_run
// can mint a Stripe Checkout session. Cold submits get bounced to /. The
// DB owner email — not the form email — is what we pass to Stripe.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class RedirectError extends Error {
  constructor(public readonly path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new RedirectError(path);
  },
}));

vi.mock("next/headers", () => ({
  headers: async () =>
    new Map([
      ["host", "driftcheck.io"],
      ["x-forwarded-proto", "https"],
    ]) as unknown as Headers,
}));

vi.mock("@/lib/env", () => ({
  env: { STRIPE_PRICE_ID_MONTHLY: "price_test_monthly" },
}));

const mockGetOwner = vi.fn<(id: string) => Promise<string | null>>();
vi.mock("@/lib/recon/db-adapters", () => ({
  getAuditRunOwnerEmail: (id: string) => mockGetOwner(id),
}));

const mockCreateCheckout = vi.fn<
  (args: { email: string; auditRunId?: string }) => Promise<{
    url: string;
    sessionId: string;
  }>
>();
vi.mock("@/lib/billing/checkout", () => ({
  createCheckoutSession: (args: {
    email: string;
    auditRunId?: string;
  }): Promise<{ url: string; sessionId: string }> => mockCreateCheckout(args),
}));

import { createCheckoutAction } from "./actions";

const VALID_UUID = "11111111-2222-3333-4444-555555555555";

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

beforeEach(() => {
  mockGetOwner.mockReset();
  mockCreateCheckout.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createCheckoutAction — audit_run gate", () => {
  it("redirects home with reason=no_audit when auditRunId is missing", async () => {
    await expect(
      createCheckoutAction(fd({ email: "founder@example.com" })),
    ).rejects.toMatchObject({ path: "/?from=upgrade&reason=no_audit" });
    expect(mockGetOwner).not.toHaveBeenCalled();
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });

  it("redirects home with reason=no_audit when auditRunId is malformed", async () => {
    await expect(
      createCheckoutAction(
        fd({ email: "founder@example.com", auditRunId: "not-a-uuid" }),
      ),
    ).rejects.toMatchObject({ path: "/?from=upgrade&reason=no_audit" });
    expect(mockGetOwner).not.toHaveBeenCalled();
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });

  it("redirects home with reason=invalid_audit when the audit_run is unknown", async () => {
    mockGetOwner.mockResolvedValueOnce(null);
    await expect(
      createCheckoutAction(
        fd({ email: "founder@example.com", auditRunId: VALID_UUID }),
      ),
    ).rejects.toMatchObject({ path: "/?from=upgrade&reason=invalid_audit" });
    expect(mockGetOwner).toHaveBeenCalledWith(VALID_UUID);
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });

  it("redirects home with reason=invalid_audit when the lookup throws", async () => {
    mockGetOwner.mockRejectedValueOnce(new Error("db down"));
    await expect(
      createCheckoutAction(
        fd({ email: "founder@example.com", auditRunId: VALID_UUID }),
      ),
    ).rejects.toMatchObject({ path: "/?from=upgrade&reason=invalid_audit" });
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });

  it("uses the DB owner email — not the form email — when creating the session", async () => {
    mockGetOwner.mockResolvedValueOnce("Owner@Example.com");
    mockCreateCheckout.mockResolvedValueOnce({
      url: "https://checkout.stripe.com/c/test_xyz",
      sessionId: "cs_test_xyz",
    });

    // Attacker tries to swap the email server-side. Action must ignore it.
    await expect(
      createCheckoutAction(
        fd({
          email: "attacker@evil.example",
          auditRunId: VALID_UUID,
        }),
      ),
    ).rejects.toMatchObject({ path: "https://checkout.stripe.com/c/test_xyz" });

    expect(mockCreateCheckout).toHaveBeenCalledTimes(1);
    const arg = mockCreateCheckout.mock.calls[0]?.[0];
    expect(arg?.email).toBe("owner@example.com");
    expect(arg?.auditRunId).toBe(VALID_UUID);
  });

  it("bounces back to /upgrade with audit_run preserved when Stripe call fails", async () => {
    mockGetOwner.mockResolvedValueOnce("owner@example.com");
    mockCreateCheckout.mockRejectedValueOnce(new Error("stripe 500"));

    await expect(
      createCheckoutAction(
        fd({ email: "owner@example.com", auditRunId: VALID_UUID }),
      ),
    ).rejects.toMatchObject({
      path: `/upgrade?audit_run=${VALID_UUID}&error=checkout_failed`,
    });
  });
});
