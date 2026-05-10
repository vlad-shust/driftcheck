// src/lib/pdf/generate.ts — Playwright-based PDF rendering.
// React tree → renderToString → page.setContent → page.pdf({format:'A4'}).
// Single browser launch per call; we run inline as an Inngest step in V1
// (the §7.2 separate Railway worker happens later when bundle weight matters).

import { chromium, type Browser } from "playwright";
import { AuditReport, type AuditReportProps } from "./audit-report";

// `react-dom/server` is loaded dynamically inside `generateAuditPdf` —
// Next 16 / Turbopack rejects a static `import` of `react-dom/server` from
// any module reachable from a route handler (it pushes server-side HTML
// rendering toward Server Components). Our use case is a one-shot
// render-to-string for Playwright's `setContent`, which is legitimate
// non-component rendering — so we hop the static check via dynamic import.

export interface GeneratePdfDeps {
  /** Injected so tests can stub without launching real Chromium. */
  launchBrowser?: () => Promise<Browser>;
}

const DEFAULT_DEPS: Required<GeneratePdfDeps> = {
  launchBrowser: () => chromium.launch({ headless: true }),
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
