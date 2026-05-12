// src/lib/pdf/generate.ts — Playwright-based PDF rendering.
// React tree → renderToString → page.setContent → page.pdf({format:'A4'}).
//
// Browser selection:
//   - On Vercel (process.env.VERCEL === "1"): use `playwright-core` +
//     `@sparticuz/chromium`. The standard `playwright` package's bundled
//     Chromium binary is not present in Vercel's serverless function bundle
//     (~150MB binary, well over Vercel's function size limit). Sparticuz
//     ships a Lambda-optimized Chromium build that fits inside the function.
//   - Locally / in tests: use `playwright`'s bundled Chromium so dev + tests
//     don't need the Sparticuz binary path.
//
// `serverExternalPackages` in next.config.ts must include both
// `@sparticuz/chromium` and `playwright-core` so Next doesn't try to bundle
// them — they ship native binaries that have to be require()d at runtime.

import { type Browser } from "playwright-core";
import { AuditReport, type AuditReportProps } from "./audit-report";

export interface GeneratePdfDeps {
  /** Injected so tests can stub without launching real Chromium. */
  launchBrowser?: () => Promise<Browser>;
}

async function launchServerlessBrowser(): Promise<Browser> {
  const { chromium: chromiumCore } = await import("playwright-core");
  const sparticuz = (await import("@sparticuz/chromium")).default;
  return chromiumCore.launch({
    args: sparticuz.args,
    executablePath: await sparticuz.executablePath(),
    headless: true,
  });
}

async function launchLocalBrowser(): Promise<Browser> {
  // Dynamic import so prod bundles don't pull in the full `playwright`
  // package (which carries the heavy bundled-browser metadata).
  // `playwright` re-exports `playwright-core`'s `Browser`, but TS sees them
  // as two different types from two different `node_modules/.../playwright-core`
  // copies. The runtime shape is identical — cast through `unknown`.
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  return browser as unknown as Browser;
}

const DEFAULT_DEPS: Required<GeneratePdfDeps> = {
  launchBrowser: () =>
    process.env["VERCEL"] === "1"
      ? launchServerlessBrowser()
      : launchLocalBrowser(),
};

const DOCTYPE = "<!DOCTYPE html>";

export async function generateAuditPdf(
  props: AuditReportProps,
  deps: GeneratePdfDeps = {},
): Promise<Uint8Array> {
  const launch = deps.launchBrowser ?? DEFAULT_DEPS.launchBrowser;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = DOCTYPE + renderToStaticMarkup(AuditReport(props));

  const browser = await launch();
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    // `domcontentloaded` is enough — we don't fetch external assets.
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const buf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
      // @page { margin } in CSS handles the actual print margins so we get
      // consistent layout regardless of which @page rules CSS applies.
    });
    return new Uint8Array(buf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
