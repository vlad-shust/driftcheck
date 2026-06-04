// tests/e2e/intake-mapping.spec.ts
//
// E2E for the V1.6 AI column-mapping intake step. With AI_GATEWAY_API_KEY
// unset (the test-env default) the endpoint returns 503 and the table runs
// in manual mode. Assertions drive the dropdowns explicitly, so they hold
// whether or not the AI pre-fills suggestions.

import { test, expect, type Page } from "@playwright/test";
import { resolve } from "node:path";

const NONCANONICAL = resolve(__dirname, "../fixtures/noncanonical-headers.csv");
const CANONICAL = resolve(__dirname, "../fixtures/sample-app-db.csv");
const SUBMIT = /Run my Stripe audit/i;

// The CSV field only exists on the $20 "Audit + Data" tier, which lives in a
// modal opened from that pricing card.
async function openDataAudit(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Audit plus Data/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("Intake column mapping", () => {
  test("non-canonical CSV shows the mapping table and gates submit", async ({
    page,
  }) => {
    await page.goto("/");
    await openDataAudit(page);
    await page.locator('input[name="csv"]').setInputFiles(NONCANONICAL);

    await expect(page.locator(".dc-mapping")).toBeVisible();
    await expect(page.locator(".dc-mapping__row")).toHaveCount(5);

    const submit = page.getByRole("button", { name: SUBMIT });

    await page
      .locator('select[aria-label="Maps to, for column customer_uuid"]')
      .selectOption("external_customer_id");
    await page
      .locator('select[aria-label="Maps to, for column user_email"]')
      .selectOption("email");
    await page
      .locator('select[aria-label="Maps to, for column tier"]')
      .selectOption("plan_code");
    await page
      .locator('select[aria-label="Maps to, for column subscription_state"]')
      .selectOption("status");

    await expect(page.locator(".dc-mapping__status")).toHaveText(
      /All required columns mapped/i,
    );
    await expect(submit).toBeEnabled();

    // Un-mapping a required field re-blocks submit.
    await page
      .locator('select[aria-label="Maps to, for column user_email"]')
      .selectOption("");
    await expect(page.locator(".dc-mapping__status")).toHaveText(
      /Still required/i,
    );
    await expect(submit).toBeDisabled();
  });

  test("canonical CSV skips the mapping table", async ({ page }) => {
    await page.goto("/");
    await openDataAudit(page);
    await page.locator('input[name="csv"]').setInputFiles(CANONICAL);

    await expect(page.locator(".dc-dropzone__name")).toBeVisible();
    await expect(page.locator(".dc-mapping")).toHaveCount(0);
    await expect(page.getByRole("button", { name: SUBMIT })).toBeEnabled();
  });
});
