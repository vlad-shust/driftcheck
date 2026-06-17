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
  test("renders hero + bridge + form + trust", async ({ page }) => {
    await page.goto(`/upgrade?audit_run=${VALID_UUID}`);

    await expect(page).toHaveTitle(/Driftcheck/);

    // Hero headline (h1): editorial line + italic accent.
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /you already did the hard part/i,
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /keep watching/i,
    );

    // Price + trial terms live in the pricing close block.
    await expect(page.locator(".dc-up__price-amt")).toContainText("$29");
    await expect(page.locator(".dc-up__price-sub")).toContainText("14-day");

    // Form has the email field + submit button.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(
      page.getByRole("button", { name: /start the .*trial/i }),
    ).toBeVisible();

    // Detection-only trust strip + the four "never" lines.
    await expect(
      page.getByRole("heading", { name: /we detect/i }),
    ).toBeVisible();
    await expect(page.locator(".dc-up__never li")).toHaveCount(4);

    // Nav carries the account entry point. Signed-out (no session in e2e) it's
    // a "Sign in" chip; returning customers get "Account" — same conditional
    // the audit-status nav uses.
    await expect(
      page.locator(".dc-nav__actions").getByRole("link", {
        name: /^(sign in|account)$/i,
      }),
    ).toBeVisible();
  });

  test("pricing 'what's included' rows are collapsible sections", async ({
    page,
  }) => {
    await page.goto(`/upgrade?audit_run=${VALID_UUID}`);
    const items = page.locator(".dc-up__incl-item");
    await expect(items).toHaveCount(3);
    // Collapsed by default — the detail body is hidden until expanded.
    const firstBody = items.first().locator(".dc-up__incl-body");
    await expect(firstBody).toBeHidden();
    // Clicking the summary expands it (native <details>, no client JS).
    await items.first().locator("summary").click();
    await expect(firstBody).toBeVisible();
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
  test("cold /upgrade hit redirects to / without the no-audit banner", async ({
    page,
  }) => {
    await page.goto("/upgrade");
    await expect(page).toHaveURL(/\/\?from=upgrade&reason=no_audit/);
    await expect(
      page.getByText(/run your 30-second audit first/i),
    ).toHaveCount(0);
  });

  test("malformed audit_run on /upgrade redirects to / without the no-audit banner", async ({
    page,
  }) => {
    await page.goto("/upgrade?audit_run=not-a-uuid");
    await expect(page).toHaveURL(/\/\?from=upgrade&reason=no_audit/);
    await expect(
      page.getByText(/run your 30-second audit first/i),
    ).toHaveCount(0);
  });
});
