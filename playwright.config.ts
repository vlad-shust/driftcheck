// playwright.config.ts
//
// E2E test config for Driftcheck. Runs against `npm run dev` (Next 16 +
// Turbopack); CI installs the chromium browser binary and runs the same
// suite. Single worker for determinism — each spec mutates shared
// localStorage / theme state.

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env["PLAYWRIGHT_PORT"] ?? 3000);
const BASE_URL =
  process.env["PLAYWRIGHT_BASE_URL"] ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /.*\.spec\.ts$/,

  // Determinism: shared localStorage + theme attr means concurrent specs
  // can race. Single worker avoids that for V1.
  workers: 1,
  fullyParallel: false,
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? "github" : "list",

  timeout: 30_000,
  expect: { timeout: 5_000 },

  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },

  // Skip auto-starting `npm run dev` when an external base URL is provided
  // (e.g., `PLAYWRIGHT_BASE_URL=https://staging.driftcheck.io`). When
  // running locally without one, boot dev on the configured port and
  // wait for it to listen.
  ...(process.env["PLAYWRIGHT_BASE_URL"]
    ? {}
    : {
        webServer: {
          command: `npm run dev -- --port ${PORT}`,
          url: BASE_URL,
          reuseExistingServer: !process.env["CI"],
          timeout: 120_000,
          // Dev bypasses default OFF for the e2e suite. A developer who
          // set either flag in .env.local for local preview shouldn't see
          // gate-related specs go red. process.env wins over .env.local
          // in Next.js's load order, so the empty-string override sticks.
          env: {
            DRIFTCHECK_DEV_BYPASS_UPGRADE_GATE: "",
            DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE: "",
          },
        },
      }),

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
