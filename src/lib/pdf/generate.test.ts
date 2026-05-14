// src/lib/pdf/generate.test.ts — verify the Playwright pipeline end-to-end
// without launching the real browser. We stub `launchBrowser` and assert
// the right calls happen in the right order; the buffer that comes back
// is whatever the stub returns.

import { describe, expect, it, vi } from "vitest";
import { generateAuditPdf } from "./generate";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";

const WS = WorkspaceId("ws_t");
const RUN = AuditRunId("run_t");
const SCAN_AT = new Date("2026-05-01T12:00:00Z");

function buildBrowserStub(opts: {
  pdfBuffer?: Uint8Array;
  closeError?: Error;
}): {
  browser: object;
  setContent: ReturnType<typeof vi.fn>;
  pdf: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const setContent = vi.fn().mockResolvedValue(undefined);
  const pdf = vi
    .fn()
    .mockResolvedValue(Buffer.from(opts.pdfBuffer ?? new Uint8Array([0x25, 0x50, 0x44, 0x46])));
  const close = opts.closeError
    ? vi.fn().mockRejectedValue(opts.closeError)
    : vi.fn().mockResolvedValue(undefined);
  const browser = {
    newContext: () =>
      Promise.resolve({
        newPage: () => Promise.resolve({ setContent, pdf }),
      }),
    close,
  };
  return { browser, setContent, pdf, close };
}

describe("generateAuditPdf", () => {
  it("renders HTML, drives Playwright, returns a buffer", async () => {
    const stub = buildBrowserStub({});
    const launchBrowser = vi.fn().mockResolvedValue(stub.browser);

    const buf = await generateAuditPdf(
      {
        workspaceDisplayName: "Acme",
        scanAt: SCAN_AT,
        stripeAccountIdLast4: "9876",
        csvProvided: true,
        findings: [],
        findingsCount: 0,
        totalLeakageCents: 0,
        partialErrors: null,
        upgradeUrl: "https://driftcheck.io/upgrade",
      },
      { launchBrowser },
    );

    expect(launchBrowser).toHaveBeenCalledOnce();
    expect(stub.setContent).toHaveBeenCalledOnce();
    const html = stub.setContent.mock.calls[0]?.[0] as string;
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Stripe Leak Audit");
    expect(html).toContain("Acme");
    expect(html).toContain("****9876");

    expect(stub.pdf).toHaveBeenCalledOnce();
    const opts = stub.pdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(opts.format).toBe("A4");
    expect(opts.printBackground).toBe(true);

    expect(stub.close).toHaveBeenCalledOnce();
    expect(buf).toBeInstanceOf(Uint8Array);
    expect(buf.length).toBeGreaterThan(0);
  });

  it("closes the browser even when pdf() throws", async () => {
    const setContent = vi.fn().mockResolvedValue(undefined);
    const pdf = vi.fn().mockRejectedValue(new Error("page.pdf failed"));
    const close = vi.fn().mockResolvedValue(undefined);
    const browser = {
      newContext: () =>
        Promise.resolve({
          newPage: () => Promise.resolve({ setContent, pdf }),
        }),
      close,
    };
    const launchBrowser = vi.fn().mockResolvedValue(browser);

    await expect(
      generateAuditPdf(
        {
          workspaceDisplayName: null,
          scanAt: SCAN_AT,
          stripeAccountIdLast4: "0000",
          csvProvided: false,
          findings: [],
          findingsCount: 0,
          totalLeakageCents: 0,
          partialErrors: null,
          upgradeUrl: "https://driftcheck.io/upgrade",
        },
        { launchBrowser },
      ),
    ).rejects.toThrow("page.pdf failed");
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not surface a close() error to the caller", async () => {
    const stub = buildBrowserStub({ closeError: new Error("close exploded") });
    const launchBrowser = vi.fn().mockResolvedValue(stub.browser);

    // The buffer from pdf() should still come back; close errors are
    // swallowed so a flaky teardown can't fail an otherwise-good run.
    await expect(
      generateAuditPdf(
        {
          workspaceDisplayName: "X",
          scanAt: SCAN_AT,
          stripeAccountIdLast4: "0000",
          csvProvided: false,
          findings: [],
          findingsCount: 0,
          totalLeakageCents: 0,
          partialErrors: null,
          upgradeUrl: "https://driftcheck.io/upgrade",
        },
        { launchBrowser },
      ),
    ).resolves.toBeInstanceOf(Uint8Array);
  });
});
