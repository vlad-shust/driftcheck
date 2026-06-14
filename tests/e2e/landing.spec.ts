// tests/e2e/landing.spec.ts
//
// Landing page rendering + IntakeForm UI smoke. Pins the visible
// customer-facing surface — hero copy, all 4 form fields, browser
// HTML5 validation paths. Form submission round-trip against real
// Stripe is covered by the integration test T1
// (route.integration.test.ts); this spec verifies the BROWSER
// experience, not the server contract.

import { test, expect, type Page } from "@playwright/test";

// The intake form now lives in a modal opened from the pricing cards, not an
// inline section. Click the matching card and wait for the dialog.
//   · "key"  → $12.99 card (CSV field hidden)
//   · "data" → $20 "Audit + Data" card (CSV field shown + required)
async function openAudit(page: Page, tier: "key" | "data"): Promise<void> {
  const name = tier === "data" ? /Audit plus Data/i : /Stripe key only/i;
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("Landing page", () => {
  test("hero renders with editorial copy + slogan", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Driftcheck/);

    // One sentence across two typographic lines (Marc Lou feedback,
    // 2026-06-10): upright + italic accent. nbsp binds "losing money".
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Your Stripe is losing[\s\u00A0]money/,
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /you just can.t see\./i,
    );
  });

  test('"Where it hides" reconciliation exhibit renders the flagged drift row', async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator(".dc-exhibit")).toBeVisible();
    // The facing-ledger diff carries exactly one firebrick mismatch value
    // (Stripe's past_due); our redline names the $297.00 uncollected and the
    // tag names the detector + signals the other nine checks.
    await expect(page.locator(".dc-diff__miss")).toHaveCount(1);
    await expect(page.locator(".dc-diff__miss")).toContainText("past_due");
    await expect(page.locator(".dc-redline")).toContainText("$297.00");
    await expect(page.locator(".dc-redline__tag")).toContainText(
      "Failed-payment drift",
    );
  });

  test("intake form has all 3 fields with correct names", async ({ page }) => {
    await page.goto("/");
    // Open the $20 modal so the CSV field is visible alongside the others.
    await openAudit(page, "data");
    // Field name attributes MUST match what /api/audit reads. T1 also
    // pins this contract from the server side.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('input[name="stripeKey"]')).toBeVisible();
    // CSV input is visually-hidden (custom UI). Asserting the input exists.
    await expect(
      page.locator('input[name="csv"][type="file"]'),
    ).toBeAttached();
  });

  test("submit-empty form: required fields mark valueMissing when empty", async ({
    page,
  }) => {
    // Email and the Stripe key are both required (the PDF + any re-run
    // receipt go to the email). Asserting on the static constraint
    // (required + empty → valueMissing=true) avoids the post-submit
    // disabled-input race.
    await page.goto("/");
    await openAudit(page, "key");
    const email = page.locator('input[name="email"]');
    expect(
      await email.evaluate((el) => (el as HTMLInputElement).required),
    ).toBe(true);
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
    await openAudit(page, "key");
    await page.locator('input[name="email"]').fill("test@example.com");
    await page
      .locator('input[name="stripeKey"]')
      .fill("sk_definitely_not_restricted");
    // A malformed key fails the pattern, so it can't be submitted: the field
    // reports patternMismatch and the submit button stays disabled (the modal
    // gates submit on a valid key in every tier). No click — it's not
    // actionable.
    const key = page.locator('input[name="stripeKey"]');
    const validity = await key.evaluate(
      (el) => (el as HTMLInputElement).validity.patternMismatch,
    );
    expect(validity).toBe(true);
    await expect(
      page.getByRole("button", { name: /Run my Stripe audit/i }),
    ).toBeDisabled();
  });

  test("file attach UI: drop zone heading + subline render in empty state", async ({
    page,
  }) => {
    await page.goto("/");
    await openAudit(page, "data");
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
    await openAudit(page, "data");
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
    await openAudit(page, "data");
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

  test("canceled paid checkout reopens the intake modal with a notice", async ({
    page,
  }) => {
    // Stripe's cancel_url lands here. The modal must reopen (NOT a "scanning"
    // status page), on the tier the user was buying, with a canceled notice.
    await page.goto("/?audit_canceled=1&tier=data");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator(".dc-modal__notice")).toContainText(
      /payment canceled/i,
    );
    // tier=data → $20 key+CSV → the CSV field is present.
    await expect(
      page.locator('input[name="csv"][type="file"]'),
    ).toBeAttached();
    // Trigger params are stripped so a refresh / Back doesn't reopen it.
    await expect(page).not.toHaveURL(/audit_canceled/);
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
