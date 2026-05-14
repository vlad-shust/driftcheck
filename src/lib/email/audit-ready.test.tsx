// src/lib/email/audit-ready.test.tsx
import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import { AuditReadyEmail, type AuditReadyEmailProps } from "./audit-ready";

// React inserts `<!-- -->` markers between adjacent text/expression
// boundaries during SSR. Email clients render these as nothing, so the
// visible text is correct, but raw substring matching against the HTML
// fails. Strip comments before content assertions.
function stripComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

const baseProps: AuditReadyEmailProps = {
  variant: "happy",
  findingsCount: 23,
  totalLeakageCents: 1_482_000,
  pdfDownloadUrl: "https://files.example.com/download/abc",
  stripeAccountIdLast4: "1234",
  upgradeUrl:
    "https://driftcheck.io/upgrade?email=founder%40example.com&audit_run=run-abc",
};

describe("AuditReadyEmail HTML", () => {
  it("happy variant: hero $ + findings count + CTA + acct last4", async () => {
    const raw = await render(AuditReadyEmail(baseProps), { plainText: false });
    const html = stripComments(raw);
    expect(html).toContain("Your audit is ready");
    expect(html).toContain("$14,820");
    expect(html).toContain("23 things worth looking at");
    expect(html).toContain("Download your audit (PDF)");
    expect(html).toContain("****1234");
    expect(raw).toContain("https://files.example.com/download/abc");
    // Methodology block (happy variant only)
    expect(html).toContain("How we got the numbers");
    // No partial-errors warn
    expect(html).not.toContain("Heads up.");
  });

  it("partial variant: shows warn block + adjusted hero caveat", async () => {
    const raw = await render(
      AuditReadyEmail({ ...baseProps, variant: "partial", findingsCount: 11 }),
      { plainText: false },
    );
    const html = stripComments(raw);
    expect(html).toContain("Your audit ran, but light");
    expect(html).toContain("Heads up.");
    expect(html).toContain("Partial scan");
    expect(html).toContain("11 things worth looking at");
    expect(html).toContain("What");
  });

  it("zero variant: 'Nothing to flag' headline + monitor upgrade CTA", async () => {
    const html = await render(
      AuditReadyEmail({
        ...baseProps,
        variant: "zero",
        findingsCount: 0,
        totalLeakageCents: 0,
      }),
      { plainText: false },
    );
    expect(html).toContain("Nothing to flag");
    expect(html).toContain("$0");
    expect(html).toContain("All seven checks ran clean");
    expect(html).toContain("clean-scan PDF");
    // Spec 7: monitor is live. Email links zero-finding users into the
    // $29/mo continuous monitor (the only sane upsell for a clean scan).
    expect(html).toContain("Start the monitor");
    expect(html).toContain("/upgrade");
    expect(html).toContain("$29");
  });

  it("happy + partial variants both render the monitor upgrade CTA", async () => {
    for (const variant of ["happy", "partial"] as const) {
      const html = await render(
        AuditReadyEmail({ ...baseProps, variant }),
        { plainText: false },
      );
      expect(html).toContain("Start the trial");
      expect(html).toContain("Catch the next one");
      // React/react-email HTML-encodes `&` in href attrs to `&amp;`. Match
      // the encoded form; verify the underlying query parts independently.
      expect(html).toContain("/upgrade?email=founder%40example.com");
      expect(html).toContain("audit_run=run-abc");
    }
  });

  it("renders single-finding copy correctly (singular vs plural)", async () => {
    const raw = await render(
      AuditReadyEmail({ ...baseProps, findingsCount: 1 }),
      { plainText: false },
    );
    const html = stripComments(raw);
    expect(html).toContain("1 thing worth looking at");
    expect(html).not.toContain("1 things worth looking at");
  });

  it("renders SUPPORT_EMAIL as a mailto link", async () => {
    const html = await render(AuditReadyEmail(baseProps), { plainText: false });
    expect(html).toMatch(/mailto:support@/);
  });
});

describe("AuditReadyEmail plain text", () => {
  // react-email's plain-text renderer uppercases <h1>; we assert
  // case-insensitively on the headline to stay robust to that normalization.
  it("plain-text mirror is readable in a terminal mail client", async () => {
    const text = await render(AuditReadyEmail(baseProps), { plainText: true });
    expect(text.toLowerCase()).toContain("your audit is ready");
    expect(text).not.toMatch(/<[a-z]+/);
    expect(text).toContain("$14,820");
    expect(text).toContain("23 things worth looking at");
    // Download URL inlined
    expect(text).toContain("https://files.example.com/download/abc");
    expect(text).toContain("****1234");
  });

  it("plain text for zero variant pitches the monitor upgrade", async () => {
    const text = await render(
      AuditReadyEmail({
        ...baseProps,
        variant: "zero",
        findingsCount: 0,
        totalLeakageCents: 0,
      }),
      { plainText: true },
    );
    expect(text.toLowerCase()).toContain("nothing to flag");
    expect(text).toContain("Start the monitor");
    expect(text).toContain("$29");
  });

  it("plain text for partial variant includes warn copy", async () => {
    const text = await render(
      AuditReadyEmail({ ...baseProps, variant: "partial" }),
      { plainText: true },
    );
    expect(text).toContain("Heads up");
    expect(text).toContain("Partial scan");
  });
});
