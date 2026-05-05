// src/app/audits/[runId]/error.test.tsx
//
// Lightweight smoke test for the audit-status error boundary. The
// project's vitest config is `environment: "node"` (no DOM); a full
// react-testing-library setup would need happy-dom + tsx include,
// which is heavier than this small component warrants. Instead we:
//
//   - Import the component (catches build errors / bad imports).
//   - Render it with React's server-side `renderToStaticMarkup` to
//     produce the static HTML and verify the editorial card copy.
//   - Verify the CTA wires to a button (reset is checked manually
//     in dev — the visible flow is the same).

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AuditErrorBoundary from "./error";

describe("AuditErrorBoundary (SSR smoke)", () => {
  it("renders the interrupted-audit headline + recoverable copy", () => {
    const html = renderToStaticMarkup(
      <AuditErrorBoundary
        error={Object.assign(new Error("snapshot shape mismatch"), {
          digest: "test_digest_abc",
        })}
        reset={vi.fn()}
      />,
    );

    expect(html).toMatch(/<h1[^>]*>Something interrupted this audit\.<\/h1>/);
    expect(html).toMatch(/your audit is still running in the background/i);
    expect(html).toMatch(/mailto:support@/);
    expect(html).toMatch(/Try again/i);
  });

  it("renders nav back to landing for full recovery path", () => {
    const html = renderToStaticMarkup(
      <AuditErrorBoundary error={new Error("e")} reset={vi.fn()} />,
    );
    expect(html).toMatch(/Run another audit/);
    expect(html).toMatch(/href="\/"/);
  });

  it("includes the editorial chrome (dc-page wrapper + dc-statement card)", () => {
    const html = renderToStaticMarkup(
      <AuditErrorBoundary error={new Error("e")} reset={vi.fn()} />,
    );
    expect(html).toContain("dc-page");
    expect(html).toContain("dc-statement");
    expect(html).toContain("dc-statement__h1");
  });
});
