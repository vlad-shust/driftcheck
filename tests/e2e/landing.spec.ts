// tests/e2e/landing.spec.ts
//
// Landing page rendering + IntakeForm UI smoke. Pins the visible
// customer-facing surface — hero copy, all 4 form fields, browser
// HTML5 validation paths. Form submission round-trip against real
// Stripe is covered by the integration test T1
// (route.integration.test.ts); this spec verifies the BROWSER
// experience, not the server contract.

import { test, expect } from "@playwright/test";

test.describe("Landing page", () => {
  test("hero renders with editorial copy + slogan", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Driftcheck/);

    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your Stripe is leaking money.",
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /you just don.t see it/i,
    );
  });

  test("intake form has all 4 fields with correct names", async ({ page }) => {
    await page.goto("/");
    // Field name attributes MUST match what /api/audit reads. T1 also
    // pins this contract from the server side.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('input[name="stripeKey"]')).toBeVisible();
    // CSV input is visually-hidden (custom UI). Asserting the input
    // exists as a child of the .dc-attach control.
    await expect(
      page.locator('input[name="csv"][type="file"]'),
    ).toBeAttached();
    await expect(page.locator('input[name="source"]')).toBeVisible();
  });

  test("submit-empty form: required Stripe key marks valueMissing when empty", async ({
    page,
  }) => {
    // Email is now optional (results render on-page); the Stripe key is the
    // one required field. Asserting on the static constraint (required + empty
    // → valueMissing=true) avoids the post-submit disabled-input race.
    await page.goto("/");
    const email = page.locator('input[name="email"]');
    expect(
      await email.evaluate((el) => (el as HTMLInputElement).required),
    ).toBe(false);
    const key = page.locator('input[name="stripeKey"]');
    const validity = await key.evaluate(
      (el) => (el as HTMLInputElement).validity.valueMissing,
    );
    expect(validity).toBe(true);
  });

  test("malformed Stripe key triggers HTML5 pattern validation", async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator('input[name="email"]').fill("test@example.com");
    await page
      .locator('input[name="stripeKey"]')
      .fill("sk_definitely_not_restricted");
    await page.getByRole("button", { name: /run my free.*audit/i }).click();
    const key = page.locator('input[name="stripeKey"]');
    const validity = await key.evaluate(
      (el) => (el as HTMLInputElement).validity.patternMismatch,
    );
    expect(validity).toBe(true);
  });

  test("file attach UI: drop zone heading + subline render in empty state", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator(".dc-dropzone__heading")).toContainText(
      /Drop a CSV here/i,
    );
    await expect(page.locator(".dc-dropzone__sub")).toContainText(
      /click to browse · 10 MB max/i,
    );
  });

  test("file attach UI: chosen state shows filename + change/remove", async ({
    page,
  }) => {
    await page.goto("/");
    const csvPath = "tests/e2e/fixtures/customers.csv";
    await page.locator('input[name="csv"]').setInputFiles(csvPath);

    await expect(page.locator(".dc-dropzone__name")).toContainText(
      "customers.csv",
    );
    await expect(page.locator(".dc-dropzone__check")).toBeVisible();
    await expect(page.locator(".dc-dropzone__actions")).toContainText(/change/i);
    await expect(page.locator(".dc-dropzone__actions")).toContainText(/remove/i);
  });

  test("file attach: remove resets to empty state", async ({ page }) => {
    await page.goto("/");
    const csvPath = "tests/e2e/fixtures/customers.csv";
    await page.locator('input[name="csv"]').setInputFiles(csvPath);
    await expect(page.locator(".dc-dropzone__name")).toContainText(
      "customers.csv",
    );

    await page.getByRole("button", { name: /^remove$/i }).click();
    await expect(page.locator(".dc-dropzone__heading")).toContainText(
      /Drop a CSV here/i,
    );
    await expect(page.locator(".dc-dropzone__name")).toHaveCount(0);
  });

  test("FAQ section renders with all 6 questions", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".dc-acc__item")).toHaveCount(6);
    await expect(page.locator("#faq-h2")).toContainText(
      "The six things you want to know",
    );
  });

  test("footer aligns with FAQ grid (column widths match)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator(".dc-foot__row").scrollIntoViewIfNeeded();

    const faqItem = await page
      .locator(".dc-acc__item")
      .first()
      .boundingBox();
    const footerRow = await page.locator(".dc-foot__row").boundingBox();
    expect(faqItem?.x).toBe(footerRow?.x);
    expect(faqItem?.width).toBe(footerRow?.width);
  });
});
