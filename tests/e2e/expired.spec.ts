// tests/e2e/expired.spec.ts
//
// Static expired-link landing. Customers hit this if they click an
// audit-email PDF link after the 7-day signed-URL TTL window. The page
// must explain calmly + offer a re-run path; a panicked or punishing
// page would erode trust on a perfectly recoverable miss.

import { test, expect } from "@playwright/test";

test.describe("/audits/expired", () => {
  test("renders editorial card with explanation + CTA", async ({ page }) => {
    await page.goto("/audits/expired");
    await expect(page).toHaveTitle(/Driftcheck/);

    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /This download link expired/i,
    );
    // Explains the 7-day TTL + 90-day storage retention. The lede has
    // multiple paragraphs; use page.locator(...).first() to pin the
    // specific one with the durations.
    await expect(page.locator(".dc-statement__lede").first()).toContainText(
      /7 days/i,
    );
    await expect(page.locator(".dc-statement__lede").first()).toContainText(
      /90 days/i,
    );

    // CTA back to landing.
    const cta = page.getByRole("link", { name: /Run a new audit/i });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveAttribute(
      "href",
      expect.stringMatching(/^(\/|https?:\/\/.*driftcheck\.io)/),
    );
  });

  test("CTA points to driftcheck.io home (or local origin)", async ({
    page,
  }) => {
    // CTA uses BRAND_URL which resolves to https://driftcheck.io in
    // production. We don't actually click-and-navigate to a real domain
    // in test — just verify the href shape.
    await page.goto("/audits/expired");
    const cta = page.getByRole("link", { name: /Run a new audit/i });
    const href = await cta.getAttribute("href");
    expect(href).toMatch(/^(https?:\/\/.*driftcheck\.io|\/)/);
  });
});
