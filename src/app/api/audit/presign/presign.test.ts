import { beforeEach, describe, expect, it, vi } from "vitest";
import { processAuditPresign, type PresignDeps } from "./presign";
import { createBucket } from "@/lib/rate-limit/token-bucket";
import { AuditId, StripeAccountId } from "@/lib/types/brand";

const PUBKEY = Buffer.alloc(32, 5).toString("base64");
const AUDIT_ID = AuditId("11111111-2222-3333-4444-555555555555");

function makeDeps(overrides: Partial<PresignDeps> = {}): PresignDeps {
  return {
    probe: vi.fn().mockResolvedValue({
      ok: true,
      accountId: StripeAccountId("acct_123"),
      customersReadable: true,
      webhookEndpointsReadable: true,
    }),
    encryptKey: vi.fn().mockResolvedValue("ENCRYPTED"),
    getCsvSignedUploadUrl: vi.fn().mockResolvedValue({
      url: "https://signed.example/put",
      path: `inbox/${AUDIT_ID}.csv.enc`,
      token: "tok",
      local: false,
    }),
    signIntent: vi.fn().mockReturnValue("TOKEN.SIG"),
    newAuditId: vi.fn().mockReturnValue(AUDIT_ID),
    rateLimitAudit: createBucket({ capacity: 5, refillPerSec: 0 }),
    rateLimitSignup: createBucket({ capacity: 3, refillPerSec: 0 }),
    libsodiumPublicKey: PUBKEY,
    findPriorCompletedLiveAudit: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

describe("processAuditPresign", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("happy path with CSV returns signed upload + token", async () => {
    const deps = makeDeps();
    const out = await processAuditPresign(
      {
        email: "Vlad@Example.com",
        stripeKey: "rk_test_abc",
        ipAddress: "1.2.3.4",
        hasCsv: true,
      },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.intentToken).toBe("TOKEN.SIG");
    expect(out.libsodiumPublicKey).toBe(PUBKEY);
    expect(out.signedUpload?.path).toBe(`inbox/${AUDIT_ID}.csv.enc`);
    expect(out.csvBlobRef).toBe(`inbox/${AUDIT_ID}.csv.enc`);
    expect(out.auditId).toBe(AUDIT_ID);
    expect(deps.signIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "vlad@example.com",
        stripeAccountId: "acct_123",
        encryptedKey: "ENCRYPTED",
        auditId: AUDIT_ID,
        csvBlobRef: `inbox/${AUDIT_ID}.csv.enc`,
        source: null,
      }),
    );
  });

  it("happy path no CSV skips signed upload mint", async () => {
    const deps = makeDeps();
    const out = await processAuditPresign(
      {
        email: "v@x.io",
        stripeKey: "rk_test_abc",
        ipAddress: "1.2.3.4",
        hasCsv: false,
      },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.signedUpload).toBeNull();
    expect(out.csvBlobRef).toBeNull();
    expect(deps.getCsvSignedUploadUrl).not.toHaveBeenCalled();
    expect(deps.signIntent).toHaveBeenCalledWith(
      expect.objectContaining({ csvBlobRef: null }),
    );
  });

  it("422 on bad email", async () => {
    const deps = makeDeps();
    const out = await processAuditPresign(
      { email: "nope", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("validation");
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("422 when email is missing (now required)", async () => {
    const deps = makeDeps();
    const out = await processAuditPresign(
      { email: "", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("validation");
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("422 on key shape invalid", async () => {
    const deps = makeDeps();
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "sk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("validation");
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("422 probe_failed forwards reason verbatim", async () => {
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({ ok: false, reason: "unauthorized" }),
    });
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("probe_failed");
    if (out.kind !== "probe_failed") return;
    expect(out.reason).toBe("unauthorized");
    expect(deps.signIntent).not.toHaveBeenCalled();
  });

  it("502 on stripe_error", async () => {
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({ ok: false, reason: "stripe_error", detail: "503" }),
    });
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("stripe_error");
    expect(out.status).toBe(502);
  });

  it("429 when IP bucket is exhausted (probe never called)", async () => {
    const deps = makeDeps({
      rateLimitAudit: createBucket({ capacity: 0, refillPerSec: 0 }),
    });
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("rate_limit");
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("H2: probe failure does NOT consume the per-email bucket", async () => {
    const signupBucket = createBucket({ capacity: 1, refillPerSec: 0 });
    const tryConsumeSpy = vi.spyOn(signupBucket, "tryConsume");
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({ ok: false, reason: "invalid_key" }),
      rateLimitSignup: signupBucket,
    });
    const out = await processAuditPresign(
      {
        email: "victim@x.io",
        stripeKey: "rk_test_attackerfaked",
        ipAddress: "1.2.3.4",
        hasCsv: false,
      },
      deps,
    );
    expect(out.kind).toBe("probe_failed");
    expect(tryConsumeSpy).not.toHaveBeenCalled();
  });

  it("500 when signed upload mint fails", async () => {
    const deps = makeDeps({
      getCsvSignedUploadUrl: vi
        .fn()
        .mockRejectedValue(new Error("supabase signed upload url failed: down")),
    });
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: true },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(out.status).toBe(500);
    expect(deps.signIntent).not.toHaveBeenCalled();
  });

  it("500 when encryptKey throws", async () => {
    const deps = makeDeps({
      encryptKey: vi.fn().mockRejectedValue(new Error("libsodium not ready")),
    });
    const out = await processAuditPresign(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", hasCsv: false },
      deps,
    );
    expect(out.kind).toBe("internal");
  });

  describe("one-free-live-audit gate", () => {
    it("returns free_audit_used when a live key already has a completed live audit", async () => {
      const deps = makeDeps({
        findPriorCompletedLiveAudit: vi
          .fn()
          .mockResolvedValue({ auditRunId: "99999999-2222-4333-8444-555555555555" }),
      });
      const out = await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_live_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(out.kind).toBe("free_audit_used");
      if (out.kind !== "free_audit_used") return;
      expect(out.status).toBe(409);
      expect(out.priorAuditRunId).toBe("99999999-2222-4333-8444-555555555555");
      // Must bounce before minting an intent token.
      expect(deps.signIntent).not.toHaveBeenCalled();
    });

    it("never queries the gate for a test-mode key (sandbox stays free)", async () => {
      const spy = vi
        .fn()
        .mockResolvedValue({ auditRunId: "99999999-2222-4333-8444-555555555555" });
      const deps = makeDeps({ findPriorCompletedLiveAudit: spy });
      const out = await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_test_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(out.kind).toBe("ok");
      expect(spy).not.toHaveBeenCalled();
    });

    it("proceeds for a live key with no prior completed live audit", async () => {
      const deps = makeDeps({
        findPriorCompletedLiveAudit: vi.fn().mockResolvedValue(null),
      });
      const out = await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_live_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(out.kind).toBe("ok");
      expect(deps.findPriorCompletedLiveAudit).toHaveBeenCalledWith("acct_123");
    });

    it("fails OPEN when the gate query throws (audit still proceeds)", async () => {
      const deps = makeDeps({
        findPriorCompletedLiveAudit: vi
          .fn()
          .mockRejectedValue(new Error("db down")),
      });
      const out = await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_live_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(out.kind).toBe("ok");
      expect(deps.signIntent).toHaveBeenCalledWith(
        expect.objectContaining({ livemode: true }),
      );
    });

    it("signs livemode=true into the intent for a live key", async () => {
      const deps = makeDeps();
      await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_live_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(deps.signIntent).toHaveBeenCalledWith(
        expect.objectContaining({ livemode: true }),
      );
    });

    it("signs livemode=false into the intent for a test key", async () => {
      const deps = makeDeps();
      await processAuditPresign(
        { email: "v@x.io", stripeKey: "rk_test_abc", ipAddress: "1.2.3.4", hasCsv: false },
        deps,
      );
      expect(deps.signIntent).toHaveBeenCalledWith(
        expect.objectContaining({ livemode: false }),
      );
    });
  });
});
