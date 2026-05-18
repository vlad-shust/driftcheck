// tests/e2e/upgrade.spec.ts
//
// /upgrade page smoke. Pins the visible surface that the audit PDF + email
// CTA both link to. Does NOT exercise the Stripe Checkout redirect — that
// requires real Stripe + a configured price ID and is covered by the unit
// suite (lib/billing/checkout.test.ts) plus the manual smoke harness.

import { test, expect } from "@playwright/test";

test.describe("/upgrade page", () => {
  test("renders hero + pricing + form + info panel", async ({ page }) => {
    await page.goto("/upgrade");

    await expect(page).toHaveTitle(/Driftcheck/);

    // Hero headline: editorial couplet pairing audit ↔ monitor.
    await expect(page.getByRole("heading", { level: 2 })).toContainText(
      /free audit catches/i,
    );
    await expect(page.getByRole("heading", { level: 2 })).toContainText(
      /what shows up tomorrow/i,
    );
    // Pricing facts now live in the strip below the lede, not the headline.
    await expect(page.locator(".dc-upgrade2__pricestrip")).toContainText("$29");
    await expect(page.locator(".dc-upgrade2__pricestrip")).toContainText(
      "14-day",
    );

    // Form has the email field + submit button.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(
      page.getByRole("button", { name: /start the .*trial/i }),
    ).toBeVisible();

    // Trust grid ("What runs / What we never do") below the live ledger.
    await expect(page.locator(".dc-upgrade2-trust__col")).toHaveCount(2);
    await expect(
      page.locator(".dc-upgrade2-trust__eyebrow").first(),
    ).toContainText(/runs/i);
  });

  test("email + audit_run pre-fill: locks email when both are present", async ({
    page,
  }) => {
    await page.goto(
      "/upgrade?email=founder%40example.com&audit_run=11111111-1111-1111-1111-111111111111",
    );
    const email = page.locator('input[name="email"]');
    await expect(email).toHaveValue("founder@example.com");
    // readOnly when arriving from a real audit_run — prevents typos that
    // orphan the audit's workspace.
    await expect(email).toHaveAttribute("readonly", "");
  });

  test("renders cancel notice when ?canceled=1", async ({ page }) => {
    await page.goto("/upgrade?canceled=1");
    await expect(page.getByRole("status")).toContainText(
      /canceled.*nothing was charged/i,
    );
  });

  test("renders error notice when ?error=invalid_email", async ({ page }) => {
    await page.goto("/upgrade?error=invalid_email");
    await expect(page.getByRole("alert")).toContainText(
      /doesn.+t look right/i,
    );
  });
});
