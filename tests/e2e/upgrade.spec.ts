// tests/e2e/upgrade.spec.ts
//
// /upgrade page smoke. Pins the visible surface that the audit PDF + email
// CTA both link to. Does NOT exercise the Stripe Checkout redirect — that
// requires real Stripe + a configured price ID and is covered by the unit
// suite (lib/billing/checkout.test.ts) plus the manual smoke harness.
//
// The page is gated on a UUID-shaped `audit_run` query param. Tests that
// need to render the form pass a well-formed placeholder UUID — the page
// guard only checks the shape, not DB existence (the Server Action does
// that on submit). Tests covering the gate itself hit /upgrade cold.

import { test, expect } from "@playwright/test";

const VALID_UUID = "11111111-1111-1111-1111-111111111111";

test.describe("/upgrade page", () => {
  test("renders hero + pricing + form + info panel", async ({ page }) => {
    await page.goto(`/upgrade?audit_run=${VALID_UUID}`);

    await expect(page).toHaveTitle(/Driftcheck/);

    // Hero headline: editorial line + italic accent.
    await expect(page.getByRole("heading", { level: 2 })).toContainText(
      /catch the next one/i,
    );
    await expect(page.getByRole("heading", { level: 2 })).toContainText(
      /before it costs you/i,
    );
    // Price + strap live inside the pricing card focal element.
    await expect(page.locator(".dc-up__price-amount")).toContainText("$29");
    await expect(page.locator(".dc-up__strap")).toContainText("14-day");

    // Form has the email field + submit button.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(
      page.getByRole("button", { name: /start the .*trial/i }),
    ).toBeVisible();

    // Trust grid ("What runs / What we never do") below the email preview.
    await expect(page.locator(".dc-up__trust-col")).toHaveCount(2);
    await expect(
      page.locator(".dc-up__trust-col-head").first(),
    ).toContainText(/runs/i);
  });

  test("email + audit_run pre-fill: locks email when both are present", async ({
    page,
  }) => {
    await page.goto(
      `/upgrade?email=founder%40example.com&audit_run=${VALID_UUID}`,
    );
    const email = page.locator('input[name="email"]');
    await expect(email).toHaveValue("founder@example.com");
    // readOnly when arriving from a real audit_run — prevents typos that
    // orphan the audit's workspace.
    await expect(email).toHaveAttribute("readonly", "");
  });

  test("renders cancel notice when ?canceled=1 (audit_run preserved by Stripe cancel_url)", async ({
    page,
  }) => {
    await page.goto(`/upgrade?audit_run=${VALID_UUID}&canceled=1`);
    await expect(page.getByRole("status")).toContainText(
      /canceled.*nothing was charged/i,
    );
  });

  test("renders error notice when ?error=invalid_email", async ({ page }) => {
    await page.goto(`/upgrade?audit_run=${VALID_UUID}&error=invalid_email`);
    await expect(page.getByRole("alert")).toContainText(
      /doesn.+t look right/i,
    );
  });
});

test.describe("/upgrade audit_run gate", () => {
  test("cold /upgrade hit redirects to / with no-audit banner", async ({
    page,
  }) => {
    await page.goto("/upgrade");
    await expect(page).toHaveURL(/\/\?from=upgrade&reason=no_audit/);
    await expect(page.getByRole("status")).toContainText(
      /run your 30-second audit first/i,
    );
  });

  test("malformed audit_run on /upgrade redirects to / with no-audit banner", async ({
    page,
  }) => {
    await page.goto("/upgrade?audit_run=not-a-uuid");
    await expect(page).toHaveURL(/\/\?from=upgrade&reason=no_audit/);
    await expect(page.getByRole("status")).toContainText(
      /run your 30-second audit first/i,
    );
  });
});
