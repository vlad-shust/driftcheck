// src/app/audits/expired/page.test.tsx
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ExpiredLinkPage from "./page";
import { BRAND_URL } from "@/lib/brand";

describe("ExpiredLinkPage", () => {
  it("renders the headline + 7d/90d explanation + CTA back to BRAND_URL", () => {
    const html = renderToStaticMarkup(<ExpiredLinkPage />);
    expect(html).toContain("This download link expired");
    expect(html).toContain("7 days");
    expect(html).toContain("90 days");
    expect(html).toContain("Run a new audit");
    expect(html).toContain(BRAND_URL);
  });
});
