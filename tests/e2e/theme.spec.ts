// tests/e2e/theme.spec.ts
//
// Theme persistence across server-rendered pages. The pre-paint script
// in layout.tsx reads localStorage["driftcheck-theme"] before first
// paint; without it, navigating from a dark landing to /privacy or
// /terms would flash white. Pin both directions + assert the
// computed background actually flips on the linked page.

import { test, expect } from "@playwright/test";

const DARK_BG = "rgb(26, 24, 22)";
const LIGHT_BG = "rgb(250, 248, 243)";

test.describe("Theme persistence across navigation", () => {
  test("dark theme persists from landing → /privacy with no flash", async ({
    page,
  }) => {
    await page.goto("/");
    // Set theme to dark and reload so the pre-paint script applies it
    // before any content renders.
    await page.evaluate(() =>
      localStorage.setItem("driftcheck-theme", "dark"),
    );
    await page.reload();

    // Sanity: landing now dark.
    const landingBg = await page
      .locator(".dc-page")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(landingBg).toBe(DARK_BG);

    // Click Privacy from the footer nav.
    await page.locator('.dc-foot__nav a[href="/privacy"]').click();
    await page.waitForURL(/\/privacy/);

    // Privacy page should render dark IMMEDIATELY (no flash). data-theme
    // is set by the pre-paint script before any visible paint, and
    // privacy's wrapper uses `dc-page` + dc tokens.
    const privacyBg = await page
      .locator(".dc-page")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(privacyBg).toBe(DARK_BG);
    expect(
      await page
        .locator("html")
        .evaluate((el) => el.getAttribute("data-theme")),
    ).toBe("dark");
  });

  test("dark theme persists landing → /terms", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() =>
      localStorage.setItem("driftcheck-theme", "dark"),
    );
    await page.goto("/terms");

    const termsBg = await page
      .locator(".dc-page")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(termsBg).toBe(DARK_BG);
  });

  test("light theme persists across navigation (default + explicit)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(() =>
      localStorage.setItem("driftcheck-theme", "light"),
    );
    await page.goto("/privacy");

    const bg = await page
      .locator(".dc-page")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe(LIGHT_BG);
  });

  test("body background matches dc-page bg (no white peek-through)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(() =>
      localStorage.setItem("driftcheck-theme", "dark"),
    );
    await page.reload();

    // body bg must match dc-bg dark. If body is still default-shadcn
    // white, overscroll / page-bottom shows a white slice.
    const bodyBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(bodyBg).toBe(DARK_BG);
  });
});
