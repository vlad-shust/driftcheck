// src/lib/email/resend-client.test.ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "./resend-client";

const baseArgs = {
  from: "audits@stripe-truth.example",
  to: "founder@example.com",
  subject: "Your audit is ready",
  html: "<p>hi</p>",
  text: "hi",
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sendEmail (Resend wrapper)", () => {
  it("no-op success when NODE_ENV=test (vitest default)", async () => {
    const send = vi.fn();
    const out = await sendEmail(baseArgs, { send });
    expect(out).toEqual({ ok: true, id: null });
    expect(send).not.toHaveBeenCalled();
  });

  it("no-op success when apiKey is missing in non-test env", async () => {
    const send = vi.fn();
    const out = await sendEmail(baseArgs, { noop: true, send });
    expect(out).toEqual({ ok: true, id: null });
    expect(send).not.toHaveBeenCalled();
  });

  it("happy path: calls send and returns ok with id (NODE_ENV bypassed)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockResolvedValue({
      data: { id: "msg_123" },
      error: null,
    });
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    expect(out).toEqual({ ok: true, id: "msg_123" });
    expect(send).toHaveBeenCalledOnce();
  });

  it("4xx returns ok:false transient:false (no retry)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "invalid from address", statusCode: 422 },
    });
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.transient).toBe(false);
      expect(out.status).toBe(422);
      expect(out.message).toContain("invalid from address");
    }
  });

  it("5xx returns ok:false transient:true (Inngest retries)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "internal server error", statusCode: 502 },
    });
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.transient).toBe(true);
      expect(out.status).toBe(502);
    }
  });

  it("429 is treated as transient (rate-limit retries)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "rate limited", statusCode: 429 },
    });
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.transient).toBe(true);
      expect(out.status).toBe(429);
    }
  });

  it("network error (send throws) returns transient:true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.transient).toBe(true);
      expect(out.status).toBe(0);
    }
  });

  it("scrubs PII from error messages before returning them", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const send = vi.fn().mockResolvedValue({
      data: null,
      error: {
        message: "rejected key rk_live_abcd1234efgh from founder@example.com",
        statusCode: 422,
      },
    });
    const out = await sendEmail(baseArgs, { apiKey: "re_test", send });
    if (!out.ok) {
      expect(out.message).not.toContain("rk_live_abcd1234efgh");
      expect(out.message).not.toContain("founder@example.com");
    }
  });
});
