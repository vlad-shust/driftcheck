// src/lib/jobs/audit-pipeline.integration.test.ts
//
// Integration tests for the 3-step audit pipeline: recon → PDF → email.
// Each step is independently unit-tested elsewhere; this file pins the
// inter-step CONTRACT — the part that breaks silently if a step's
// failure shape changes:
//
//   1. PDF step returns null → DB stays without `pdfBlobRef` → email
//      step's `loadContext` sees `pdfBlobRef: null` → returns
//      `skipped: "no-pdf"`. No "your audit is ready" email with a
//      404 download link.
//
//   2. Email step's idempotency flag (`emailedToUserAt`) is read from
//      DB at the START of `sendAuditEmail`. An Inngest step-replay
//      that reaches `sendAuditEmail` a second time after the row was
//      stamped MUST short-circuit to `skipped: "already-sent"`.
//
//   3. Successful path produces a PDF row update + a `markEmailSent`
//      call exactly once.
//
// The Inngest `createFunction` wrapper itself is a thin orchestration
// layer; we don't call into it here. We exercise the BUSINESS LOGIC
// the wrapper invokes (`generateAndStorePdf`, `sendAuditEmail`) with
// the same DI shapes the wrapper uses, and verify the cross-step
// data-flow.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateAndStorePdf } from "./generate-pdf-step";
import { sendAuditEmail } from "@/lib/email/send";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { Finding } from "@/lib/recon/types";

const WS = WorkspaceId("ws_int");
const RUN = AuditRunId("run_int");

function fixtureFindings(): Finding[] {
  return [
    {
      workspaceId: WS,
      auditRunId: RUN,
      category: "D5",
      severity: "critical",
      stripeObjectType: "customer",
      stripeObjectId: "cus_a",
      csvRowExternalId: null,
      stripeValue: { paidCents: 9900 },
      csvValue: null,
      dollarImpactCents: 9900,
      explanation: "Stripe customer paid but no CSV row.",
      dedupeKey: "D5|cus_a|null|ghost",
    },
    {
      workspaceId: WS,
      auditRunId: RUN,
      category: "D6",
      severity: "high",
      stripeObjectType: "subscription",
      stripeObjectId: "sub_b",
      csvRowExternalId: "user_b",
      stripeValue: { status: "past_due" },
      csvValue: { status: "active" },
      dollarImpactCents: 2900,
      explanation: "Stripe sub past_due but app DB shows active.",
      dedupeKey: "D6|sub_b|user_b|stuck",
    },
  ];
}

const SCAN_AT = new Date("2026-05-05T12:00:00Z");
const PDF_BLOB_REF = "pdfs/ws_int/run_int.pdf";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Audit pipeline — recon → pdf → email integration contract", () => {
  it("happy chain: PDF generated + persisted → email step sends + stamps emailed_to_user_at", async () => {
    // ── PDF step ──────────────────────────────────────────────────
    const generate = vi.fn().mockResolvedValue(Buffer.from("pdf-bytes"));
    const upload = vi.fn().mockResolvedValue({
      path: PDF_BLOB_REF,
      local: true,
    });
    const persistPdf = vi.fn().mockResolvedValue(undefined);

    const pdfRes = await generateAndStorePdf(
      {
        workspaceId: WS,
        auditRunId: RUN,
        workspaceDisplayName: "Test Workspace",
        stripeAccountIdLast4: "1234",
        csvProvided: true,
        scanAt: SCAN_AT,
        findings: fixtureFindings(),
        findingsCount: 2,
        totalLeakageCents: 12_800,
        partialErrors: null,
        upgradeUrl: "https://driftcheck.io/upgrade",
      },
      { generate, upload, persist: persistPdf },
    );

    expect(pdfRes).not.toBeNull();
    expect(pdfRes?.pdfPath).toBe(PDF_BLOB_REF);
    expect(generate).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledWith(WS, RUN, expect.any(Buffer));
    expect(persistPdf).toHaveBeenCalledWith(
      RUN,
      PDF_BLOB_REF,
      expect.any(Date),
    );

    // ── Email step (reads from DB; we simulate the persisted state) ─
    const emailSend = vi.fn().mockResolvedValue({
      ok: true,
      id: "msg_id_1",
    });
    const markEmailSent = vi.fn().mockResolvedValue(true);
    const mintPdfUrl = vi
      .fn()
      .mockResolvedValue("https://supabase.example/signed/abc?t=xyz");

    const emailRes = await sendAuditEmail(RUN, {
      loadContext: async (id) => ({
        auditRunId: id,
        emailedToUserAt: null,
        recipientEmail: "founder@example.com",
        findingsCount: 2,
        totalLeakageCents: 12_800,
        partialErrors: null,
        stripeAccountIdLast4: "1234",
        pdfBlobRef: PDF_BLOB_REF,
      }),
      mintPdfUrl,
      send: emailSend,
      markEmailSent,
    });

    expect(emailRes).toEqual({
      ok: true,
      sent: true,
      messageId: "msg_id_1",
    });
    expect(emailSend).toHaveBeenCalledOnce();
    expect(markEmailSent).toHaveBeenCalledWith(RUN);
    expect(mintPdfUrl).toHaveBeenCalledWith(
      PDF_BLOB_REF,
      7 * 24 * 60 * 60, // 7-day TTL — pinned in send.ts
    );
  });

  it("PDF step throws → returns null, persist not called → email step sees pdfBlobRef:null → skips no-pdf", async () => {
    // Generate throws (Playwright crash, OOM, malformed JSX)
    const generate = vi
      .fn()
      .mockRejectedValue(new Error("playwright launch failed"));
    const upload = vi.fn();
    const persistPdf = vi.fn();

    const pdfRes = await generateAndStorePdf(
      {
        workspaceId: WS,
        auditRunId: RUN,
        workspaceDisplayName: "Test",
        stripeAccountIdLast4: "1234",
        csvProvided: false,
        scanAt: SCAN_AT,
        findings: fixtureFindings(),
        findingsCount: 2,
        totalLeakageCents: 0,
        partialErrors: null,
        upgradeUrl: "https://driftcheck.io/upgrade",
      },
      { generate, upload, persist: persistPdf },
    );

    // PDF step returns null — does NOT throw (per its swallow contract).
    expect(pdfRes).toBeNull();
    expect(upload).not.toHaveBeenCalled();
    expect(persistPdf).not.toHaveBeenCalled();

    // DB still has pdfBlobRef:null (no persist call). Email step's
    // loadContext returns null pdfBlobRef → sendAuditEmail short-circuits.
    const emailSend = vi.fn();
    const markEmailSent = vi.fn();
    const mintPdfUrl = vi.fn();

    const emailRes = await sendAuditEmail(RUN, {
      loadContext: async (id) => ({
        auditRunId: id,
        emailedToUserAt: null,
        recipientEmail: "founder@example.com",
        findingsCount: 2,
        totalLeakageCents: 0,
        partialErrors: null,
        stripeAccountIdLast4: "1234",
        pdfBlobRef: null, // ← persisted state after PDF failure
      }),
      mintPdfUrl,
      send: emailSend,
      markEmailSent,
    });

    expect(emailRes).toEqual({ ok: true, skipped: "no-pdf" });
    expect(emailSend).not.toHaveBeenCalled();
    expect(markEmailSent).not.toHaveBeenCalled();
    expect(mintPdfUrl).not.toHaveBeenCalled();
  });

  it("upload throws → returns null, persist not called → email skips", async () => {
    const generate = vi.fn().mockResolvedValue(Buffer.from("pdf-bytes"));
    const upload = vi
      .fn()
      .mockRejectedValue(new Error("supabase upload 5xx"));
    const persistPdf = vi.fn();

    const pdfRes = await generateAndStorePdf(
      {
        workspaceId: WS,
        auditRunId: RUN,
        workspaceDisplayName: null,
        stripeAccountIdLast4: "1234",
        csvProvided: true,
        scanAt: SCAN_AT,
        findings: [],
        findingsCount: 0,
        totalLeakageCents: 0,
        partialErrors: null,
        upgradeUrl: "https://driftcheck.io/upgrade",
      },
      { generate, upload, persist: persistPdf },
    );

    expect(pdfRes).toBeNull();
    expect(persistPdf).not.toHaveBeenCalled();
  });

  it("email step idempotent — second call after stamp returns skipped:already-sent", async () => {
    // Simulate Inngest step-replay: same auditRunId, but DB now has
    // emailed_to_user_at set from the prior successful call.
    const emailSend = vi.fn();
    const markEmailSent = vi.fn();
    const mintPdfUrl = vi.fn();

    const emailRes = await sendAuditEmail(RUN, {
      loadContext: async (id) => ({
        auditRunId: id,
        emailedToUserAt: new Date("2026-05-05T12:01:00Z"), // ← already sent
        recipientEmail: "founder@example.com",
        findingsCount: 2,
        totalLeakageCents: 12_800,
        partialErrors: null,
        stripeAccountIdLast4: "1234",
        pdfBlobRef: PDF_BLOB_REF,
      }),
      mintPdfUrl,
      send: emailSend,
      markEmailSent,
    });

    expect(emailRes).toEqual({ ok: true, skipped: "already-sent" });
    expect(emailSend).not.toHaveBeenCalled();
    expect(markEmailSent).not.toHaveBeenCalled();
    expect(mintPdfUrl).not.toHaveBeenCalled();
  });

  it("PDF retry succeeds independently — email step then runs once on a fresh call", async () => {
    // Simulate: PDF step fails once (returns null), retry succeeds (PDF
    // path is now populated). Then email step gets the populated
    // pdfBlobRef and sends. This pins the "PDF retries do not re-pull
    // recon, email retries do not re-render PDF" property.

    // First PDF attempt: fails.
    const failingGenerate = vi
      .fn()
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce(Buffer.from("pdf-bytes"));
    const upload = vi.fn().mockResolvedValue({
      path: PDF_BLOB_REF,
      local: true,
    });
    const persistPdf = vi.fn().mockResolvedValue(undefined);

    const args = {
      workspaceId: WS,
      auditRunId: RUN,
      workspaceDisplayName: null,
      stripeAccountIdLast4: "1234",
      csvProvided: true,
      scanAt: SCAN_AT,
      findings: fixtureFindings(),
      findingsCount: 2,
      totalLeakageCents: 12_800,
      partialErrors: null,
      upgradeUrl: "https://driftcheck.io/upgrade",
    };

    const firstAttempt = await generateAndStorePdf(args, {
      generate: failingGenerate,
      upload,
      persist: persistPdf,
    });
    expect(firstAttempt).toBeNull();
    expect(upload).not.toHaveBeenCalled();

    // Inngest retries the step → second call with same args succeeds.
    const secondAttempt = await generateAndStorePdf(args, {
      generate: failingGenerate,
      upload,
      persist: persistPdf,
    });
    expect(secondAttempt?.pdfPath).toBe(PDF_BLOB_REF);
    expect(persistPdf).toHaveBeenCalledOnce();

    // Email step runs once on the freshly-populated DB state.
    const emailSend = vi
      .fn()
      .mockResolvedValue({ ok: true, id: "msg_2" });
    const markEmailSent = vi.fn().mockResolvedValue(true);
    const emailRes = await sendAuditEmail(RUN, {
      loadContext: async (id) => ({
        auditRunId: id,
        emailedToUserAt: null,
        recipientEmail: "founder@example.com",
        findingsCount: 2,
        totalLeakageCents: 12_800,
        partialErrors: null,
        stripeAccountIdLast4: "1234",
        pdfBlobRef: PDF_BLOB_REF,
      }),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send: emailSend,
      markEmailSent,
    });
    expect(emailRes).toMatchObject({ ok: true, sent: true });
    expect(emailSend).toHaveBeenCalledOnce();
    expect(markEmailSent).toHaveBeenCalledOnce();
  });

  it("email-step transient failure throws → markEmailSent not called → next replay sees emailedToUserAt:null and re-tries", async () => {
    // Inngest semantics: throw from a step → step replay. We simulate the
    // first-attempt throw + subsequent successful retry.
    const transientFail = vi.fn().mockResolvedValueOnce({
      ok: false,
      transient: true,
      status: 502,
      message: "upstream",
    });
    const markEmailSent = vi.fn();

    await expect(
      sendAuditEmail(RUN, {
        loadContext: async (id) => ({
          auditRunId: id,
          emailedToUserAt: null,
          recipientEmail: "founder@example.com",
          findingsCount: 2,
          totalLeakageCents: 12_800,
          partialErrors: null,
          stripeAccountIdLast4: "1234",
          pdfBlobRef: PDF_BLOB_REF,
        }),
        mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
        send: transientFail,
        markEmailSent,
      }),
    ).rejects.toThrow(/transient/i);

    expect(markEmailSent).not.toHaveBeenCalled();

    // Retry: send succeeds, markEmailSent runs once.
    const successSend = vi
      .fn()
      .mockResolvedValue({ ok: true, id: "msg_retry" });
    const markEmailSent2 = vi.fn().mockResolvedValue(true);
    const retry = await sendAuditEmail(RUN, {
      loadContext: async (id) => ({
        auditRunId: id,
        emailedToUserAt: null, // Still null because markEmailSent didn't run
        recipientEmail: "founder@example.com",
        findingsCount: 2,
        totalLeakageCents: 12_800,
        partialErrors: null,
        stripeAccountIdLast4: "1234",
        pdfBlobRef: PDF_BLOB_REF,
      }),
      mintPdfUrl: vi.fn().mockResolvedValue("https://x"),
      send: successSend,
      markEmailSent: markEmailSent2,
    });
    expect(retry).toMatchObject({ ok: true, sent: true });
    expect(markEmailSent2).toHaveBeenCalledOnce();
  });
});
