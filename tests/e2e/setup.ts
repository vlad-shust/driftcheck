// tests/e2e/setup.ts
//
// Stripe `route()` interception for E2E tests. The probe handler in
// `src/lib/stripe/probe.ts` calls `https://api.stripe.com/v1/account`
// and `https://api.stripe.com/v1/webhook_endpoints?limit=1` to verify
// scopes. We intercept those at the page level so no real Stripe calls
// fire during E2E runs.
//
// Real audit-pipeline calls (subscriptions/invoices/events) only happen
// inside the Inngest worker, not the browser, so we don't need to
// intercept those for the intake flow specs.

import type { Page } from "@playwright/test";

export async function mockStripe(page: Page): Promise<void> {
  await page.route("https://api.stripe.com/v1/**", async (route) => {
    const url = route.request().url();

    // GET /v1/account → returns a fake account ID
    if (url.includes("/v1/account") && route.request().method() === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "acct_e2e_test" }),
      });
    }

    // GET /v1/webhook_endpoints?limit=1 → returns empty list (read scope OK)
    if (url.includes("/v1/webhook_endpoints")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ object: "list", data: [], has_more: false }),
      });
    }

    // GET /v1/customers?limit=1 → empty list (read scope OK)
    if (url.includes("/v1/customers")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ object: "list", data: [], has_more: false }),
      });
    }

    // Any other Stripe call: refuse so we notice unexpected probes.
    return route.fulfill({
      status: 501,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: `E2E mock: ${url} not stubbed` },
      }),
    });
  });
}
