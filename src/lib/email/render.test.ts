// src/lib/email/render.test.ts
import { describe, expect, it } from "vitest";
import { pickVariant, renderAuditEmail } from "./render";

const baseProps = {
  findingsCount: 5,
  totalLeakageCents: 49_900,
  pdfDownloadUrl: "https://files.example.com/d/x",
  stripeAccountIdLast4: "1234",
  upgradeUrl: "https://driftcheck.io/upgrade",
};

describe("renderAuditEmail", () => {
  it("returns subject + html + text triplet", async () => {
    const out = await renderAuditEmail({ ...baseProps, variant: "happy" });
    expect(out.subject).toBe("Your audit is ready");
    expect(out.html).toContain("Your audit is ready");
    // Plain-text rendering of the AuditReadyEmail uppercases h1 — match
    // case-insensitively so the assertion is robust to react-email's
    // heading normalization.
    expect(out.text.toLowerCase()).toContain("your audit is ready");
    expect(out.text).not.toMatch(/<[a-z]+/);
  });

  it("subject is variant-specific and under 60 chars (Gmail truncation)", async () => {
    for (const variant of ["happy", "partial", "zero"] as const) {
      const out = await renderAuditEmail({ ...baseProps, variant });
      expect(out.subject.length).toBeLessThan(60);
    }
    expect(
      (await renderAuditEmail({ ...baseProps, variant: "partial" })).subject,
    ).toBe("Your audit ran (with caveats)");
    expect(
      (await renderAuditEmail({
        ...baseProps,
        variant: "zero",
        findingsCount: 0,
        totalLeakageCents: 0,
      })).subject,
    ).toBe("Audit complete: nothing to flag");
  });
});

describe("pickVariant", () => {
  it("zero findings → 'zero' (regardless of partial errors)", () => {
    expect(pickVariant({ findingsCount: 0, partialErrors: null })).toBe("zero");
    expect(pickVariant({ findingsCount: 0, partialErrors: ["x"] })).toBe(
      "zero",
    );
  });

  it("findings + partial errors → 'partial'", () => {
    expect(
      pickVariant({ findingsCount: 5, partialErrors: ["loadCsv: boom"] }),
    ).toBe("partial");
  });

  it("findings + null/empty partial errors → 'happy'", () => {
    expect(pickVariant({ findingsCount: 5, partialErrors: null })).toBe(
      "happy",
    );
    expect(pickVariant({ findingsCount: 5, partialErrors: [] })).toBe("happy");
  });
});
