// src/lib/email/send.test.ts
import { describe, expect, it, vi } from "vitest";
import { sendAuditEmail, type SendAuditEmailContext } from "./send";
import { AuditRunId } from "@/lib/types/brand";

const RUN = AuditRunId("run_t");

function ctx(overrides: Partial<SendAuditEmailContext> = {}): SendAuditEmailContext {
  return {
    auditRunId: RUN,
    emailedToUserAt: null,
    recipientEmail: "founder@example.com",
    findingsCount: 5,
    totalLeakageCents: 49_900,
    partialErrors: null,
    stripeAccountIdLast4: "1234",
    pdfBlobRef: "pdfs/ws/run.pdf",
    ...overrides,
  };
}

describe("sendAuditEmail", () => {
  it("happy path: renders, sends, and stamps emailed_to_user_at", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, id: "msg_123" });
    const mark = vi.fn().mockResolvedValue(true);
    const mintPdfUrl = vi
      .fn()
      .mockResolvedValue("https://example/signed/pdf?token=abc");

    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx(),
      mintPdfUrl,
      send,
      markEmailSent: mark,
    });

    expect(out.ok).toBe(true);
    if ("sent" in out) expect(out.sent).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    const sendArgs = send.mock.calls[0]?.[0];
    expect(sendArgs.to).toBe("founder@example.com");
    expect(sendArgs.subject).toBe("Your audit is ready");
    expect(sendArgs.html).toContain("$499");
    expect(sendArgs.text).toContain("$499");
    expect(mintPdfUrl).toHaveBeenCalledWith("pdfs/ws/run.pdf", 7 * 24 * 60 * 60);
    expect(mark).toHaveBeenCalledWith(RUN);
  });

  it("skips when emailed_to_user_at already set (idempotent)", async () => {
    const send = vi.fn();
    const mark = vi.fn();
    const out = await sendAuditEmail(RUN, {
      loadContext: async () =>
        ctx({ emailedToUserAt: new Date("2026-04-28T12:00:00Z") }),
      mintPdfUrl: vi.fn(),
      send,
      markEmailSent: mark,
    });
    expect(out).toEqual({ ok: true, skipped: "already-sent" });
    expect(send).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
  });

  it("skips when pdfBlobRef is null (PDF step failed)", async () => {
    const send = vi.fn();
    const mark = vi.fn();
    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx({ pdfBlobRef: null }),
      mintPdfUrl: vi.fn(),
      send,
      markEmailSent: mark,
    });
    expect(out).toEqual({ ok: true, skipped: "no-pdf" });
    expect(send).not.toHaveBeenCalled();
  });

  it("skips when recipient email missing", async () => {
    const send = vi.fn();
    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx({ recipientEmail: "" }),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send,
      markEmailSent: vi.fn(),
    });
    expect(out).toEqual({ ok: true, skipped: "no-recipient" });
    expect(send).not.toHaveBeenCalled();
  });

  it("Resend 4xx (permanent): returns ok:false, does not throw, does not mark sent", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      transient: false,
      message: "invalid from",
    });
    const mark = vi.fn();
    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx(),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send,
      markEmailSent: mark,
    });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.permanent).toBe(true);
      expect(out.status).toBe(422);
    }
    expect(mark).not.toHaveBeenCalled();
  });

  it("Resend 5xx (transient): throws so Inngest retries", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      transient: true,
      message: "upstream",
    });
    const mark = vi.fn();
    await expect(
      sendAuditEmail(RUN, {
        loadContext: async () => ctx(),
        mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
        send,
        markEmailSent: mark,
      }),
    ).rejects.toThrow(/transient/i);
    expect(mark).not.toHaveBeenCalled();
  });

  it("picks 'partial' variant when partial errors present", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, id: null });
    await sendAuditEmail(RUN, {
      loadContext: async () =>
        ctx({ partialErrors: ["loadCsv: ECONNRESET"] }),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send,
      markEmailSent: vi.fn().mockResolvedValue(true),
    });
    const sendArgs = send.mock.calls[0]?.[0];
    expect(sendArgs.subject).toBe("Your audit ran (with caveats)");
    expect(sendArgs.html).toContain("Heads up");
  });

  it("picks 'zero' variant for clean scans", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, id: null });
    await sendAuditEmail(RUN, {
      loadContext: async () =>
        ctx({ findingsCount: 0, totalLeakageCents: 0 }),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send,
      markEmailSent: vi.fn().mockResolvedValue(true),
    });
    const sendArgs = send.mock.calls[0]?.[0];
    expect(sendArgs.subject).toBe("Audit complete: nothing to flag");
    expect(sendArgs.html).toContain("Nothing to flag");
  });

  it("skips when mintPdfUrl returns null (local-storage dev) — never mails an about:blank link", async () => {
    const send = vi.fn();
    const mark = vi.fn();
    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx(),
      mintPdfUrl: vi.fn().mockResolvedValue(null),
      send,
      markEmailSent: mark,
    });
    expect(out).toEqual({ ok: true, skipped: "no-pdf-url" });
    expect(send).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
  });

  it("does NOT throw if markEmailSent fails after a successful send (avoids double-send on Inngest retry)", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, id: "msg_ok" });
    const mark = vi.fn().mockRejectedValue(new Error("DB unreachable"));
    const out = await sendAuditEmail(RUN, {
      loadContext: async () => ctx(),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send,
      markEmailSent: mark,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(mark).toHaveBeenCalledOnce();
    expect(out).toEqual({ ok: true, sent: true, messageId: "msg_ok" });
  });
});
