// src/lib/jobs/generate-pdf-step.test.ts
import { describe, expect, it, vi } from "vitest";
import { generateAndStorePdf } from "./generate-pdf-step";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { Finding } from "@/lib/recon/types";

const RUN = AuditRunId("run_t");
const WS = WorkspaceId("ws_t");

const baseArgs = {
  workspaceId: WS,
  auditRunId: RUN,
  workspaceDisplayName: "Acme Inc",
  stripeAccountIdLast4: "1234",
  csvProvided: false,
  scanAt: new Date("2026-04-28T12:00:00Z"),
  findings: [] as readonly Finding[],
  findingsCount: 0,
  totalLeakageCents: 0,
  partialErrors: null as string[] | null,
  upgradeUrl: "https://driftcheck.io/upgrade",
};

describe("generateAndStorePdf", () => {
  it("calls generate → upload → persist with workspace meta + findings", async () => {
    const generate = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const upload = vi
      .fn()
      .mockResolvedValue({ path: "pdfs/ws_t/run_t.pdf", local: false });
    const persist = vi.fn().mockResolvedValue(true);

    const out = await generateAndStorePdf(baseArgs, {
      generate,
      upload,
      persist,
    });

    expect(out).not.toBeNull();
    expect(out?.pdfPath).toBe("pdfs/ws_t/run_t.pdf");
    expect(generate).toHaveBeenCalledOnce();
    const generateArg = generate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(generateArg.workspaceDisplayName).toBe("Acme Inc");
    expect(generateArg.stripeAccountIdLast4).toBe("1234");
    expect(generateArg.csvProvided).toBe(false);
    expect(Array.isArray(generateArg.findings)).toBe(true);

    expect(upload).toHaveBeenCalledWith(WS, RUN, expect.any(Uint8Array));
    expect(persist).toHaveBeenCalledWith(
      RUN,
      "pdfs/ws_t/run_t.pdf",
      expect.any(Date),
    );
  });

  it("computes a 90-day signed-URL expiry from scanAt", async () => {
    const generate = vi.fn().mockResolvedValue(new Uint8Array());
    const upload = vi
      .fn()
      .mockResolvedValue({ path: "pdfs/x/y.pdf", local: false });
    const persist = vi.fn().mockResolvedValue(true);

    const scanAt = new Date("2026-04-28T12:00:00Z");
    const expectedExpiry = new Date(
      scanAt.getTime() + 90 * 24 * 60 * 60 * 1000,
    );

    const out = await generateAndStorePdf(
      { ...baseArgs, scanAt },
      { generate, upload, persist },
    );
    expect(out?.signedUrlExpiresAt.toISOString()).toBe(
      expectedExpiry.toISOString(),
    );
  });

  it("returns null and does not throw when generate fails (caller skips email)", async () => {
    const generate = vi
      .fn()
      .mockRejectedValue(new Error("playwright launch failed"));
    const upload = vi.fn();
    const persist = vi.fn();

    const out = await generateAndStorePdf(baseArgs, {
      generate,
      upload,
      persist,
    });
    expect(out).toBeNull();
    expect(upload).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it("returns null and does not throw when upload fails", async () => {
    const generate = vi.fn().mockResolvedValue(new Uint8Array());
    const upload = vi
      .fn()
      .mockRejectedValue(new Error("supabase upload failed"));
    const persist = vi.fn();

    const out = await generateAndStorePdf(baseArgs, {
      generate,
      upload,
      persist,
    });
    expect(out).toBeNull();
    expect(persist).not.toHaveBeenCalled();
  });

  it("returns null when persist throws (audit stays completed)", async () => {
    const generate = vi.fn().mockResolvedValue(new Uint8Array());
    const upload = vi
      .fn()
      .mockResolvedValue({ path: "pdfs/x/y.pdf", local: false });
    const persist = vi.fn().mockRejectedValue(new Error("db boom"));

    const out = await generateAndStorePdf(baseArgs, {
      generate,
      upload,
      persist,
    });
    expect(out).toBeNull();
  });
});
