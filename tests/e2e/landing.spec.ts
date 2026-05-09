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

    // H1 dialogue (current copy from iter15.5)
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Stripe says one thing.",
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "An audit, not a fix.",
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

  test("submit-empty form: email field marks valueMissing when empty", async ({
    page,
  }) => {
    // The form has `noValidate` — clicking submit triggers React's onSubmit
    // which immediately sets state=submitting → input disabled → barred from
    // constraint validation. Race-prone post-click. Asserting on the static
    // contract (input is required + empty → valueMissing=true) gives the
    // same coverage without the timing dependency.
    await page.goto("/");
    const email = page.locator('input[name="email"]');
    const validity = await email.evaluate((el) =>
      (el as HTMLInputElement).validity.valueMissing,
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

  test("file attach UI: choose CSV button + hint render in empty state", async ({
    page,
  }) => {
    await page.goto("/");
    // Pin iter15.3 markup
    await expect(page.locator(".dc-attach__btn")).toContainText(/Attach CSV/i);
    await expect(page.locator(".dc-attach__hint")).toContainText(
      /webhook \+ silent-fail still run/i,
    );
  });

  test("file attach UI: chosen state shows filename + change/remove", async ({
    page,
  }) => {
    await page.goto("/");
    const csvPath = "tests/e2e/fixtures/customers.csv";
    await page.locator('input[name="csv"]').setInputFiles(csvPath);

    await expect(page.locator(".dc-attach__name")).toContainText(
      "customers.csv",
    );
    await expect(page.locator(".dc-attach__check")).toBeVisible();
    // change + remove are both rendered with .dc-attach__action class.
    await expect(page.locator(".dc-attach__actions")).toContainText(/change/i);
    await expect(page.locator(".dc-attach__actions")).toContainText(/remove/i);
  });

  test("file attach: remove resets to empty state", async ({ page }) => {
    await page.goto("/");
    const csvPath = "tests/e2e/fixtures/customers.csv";
    await page.locator('input[name="csv"]').setInputFiles(csvPath);
    await expect(page.locator(".dc-attach__name")).toContainText(
      "customers.csv",
    );

    await page.getByRole("button", { name: /^remove$/i }).click();
    await expect(page.locator(".dc-attach__btn")).toContainText(/Attach CSV/i);
    await expect(page.locator(".dc-attach__name")).toHaveCount(0);
  });

  test("FAQ section renders with all 4 questions", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".dc-faq__item")).toHaveCount(4);
    await expect(page.locator("#faq-h2")).toContainText(
      "Questions founders ask",
    );
  });

  test("footer aligns with FAQ grid (column widths match)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator(".dc-foot__row").scrollIntoViewIfNeeded();

    const faqItem = await page
      .locator(".dc-faq__item")
      .first()
      .boundingBox();
    const footerRow = await page.locator(".dc-foot__row").boundingBox();
    expect(faqItem?.x).toBe(footerRow?.x);
    expect(faqItem?.width).toBe(footerRow?.width);
  });
});
