// src/app/api/audit/intake.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { processAuditIntake, type IntakeDeps } from "./intake";
import { createBucket } from "@/lib/rate-limit/token-bucket";
import {
  AuditId,
  AuditRunId,
  StripeAccountId,
  WorkspaceId,
} from "@/lib/types/brand";

function makeDeps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  return {
    probe: vi
      .fn()
      .mockResolvedValue({
        ok: true,
        accountId: StripeAccountId("acct_123"),
        customersReadable: true,
        webhookEndpointsReadable: true,
      }),
    encryptKey: vi.fn().mockResolvedValue("ENCRYPTED"),
    parseCsv: vi.fn().mockReturnValue({
      rows: [],
      warnings: [],
      totalRows: 200,
      malformedRows: 0,
      malformedPct: 0,
    }),
    encryptCsv: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
    uploadEncryptedCsv: vi
      .fn()
      .mockResolvedValue({ path: "csv-uploads/ws/run.csv.enc", local: true }),
    persist: vi.fn().mockResolvedValue({
      workspaceId: WorkspaceId("ws_1"),
      auditId: AuditId("aud_1"),
      auditRunId: AuditRunId("run_1"),
    }),
    fireAuditRequested: vi.fn().mockResolvedValue(undefined),
    setAuditCsvBlobRef: vi.fn().mockResolvedValue(undefined),
    rateLimitAudit: createBucket({ capacity: 5, refillPerSec: 0 }),
    rateLimitSignup: createBucket({ capacity: 3, refillPerSec: 0 }),
    ...overrides,
  };
}

describe("processAuditIntake", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 202 with audit ids on the happy path (no CSV)", async () => {
    const deps = makeDeps();
    const out = await processAuditIntake(
      {
        email: "Vlad@Example.com",
        stripeKey: "rk_test_abc",
        ipAddress: "1.2.3.4",
        csv: undefined,
      },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.status).toBe(202);
    expect(out.workspaceId).toBe("ws_1");
    expect(out.csvRowCount).toBeNull();
    expect(deps.probe).toHaveBeenCalledWith("rk_test_abc");
    expect(deps.encryptKey).toHaveBeenCalledWith("rk_test_abc");
    expect(deps.parseCsv).not.toHaveBeenCalled();
    expect(deps.persist).toHaveBeenCalledTimes(1);
    expect(deps.persist).toHaveBeenCalledWith(
      expect.objectContaining({ email: "vlad@example.com" }),
    );
    expect(deps.fireAuditRequested).toHaveBeenCalledTimes(1);
  });

  it("happy path with CSV: parses, encrypts, uploads, returns row count", async () => {
    const deps = makeDeps();
    const csv = new TextEncoder().encode(
      "external_customer_id,email,plan_code,status\ncust_1,a@b.c,pro,active\n",
    );
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_abc", ipAddress: "1.2.3.4", csv },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.csvRowCount).toBe(200);
    expect(deps.encryptCsv).toHaveBeenCalledTimes(1);
    expect(deps.uploadEncryptedCsv).toHaveBeenCalledTimes(1);
    expect(deps.setAuditCsvBlobRef).toHaveBeenCalledWith(
      "aud_1",
      "csv-uploads/ws/run.csv.enc",
    );
  });

  it("422 on bad email", async () => {
    const deps = makeDeps();
    const out = await processAuditIntake(
      {
        email: "not-an-email",
        stripeKey: "rk_test_abc",
        ipAddress: "1.2.3.4",
        csv: undefined,
      },
      deps,
    );
    expect(out.kind).toBe("validation");
    expect(out.status).toBe(422);
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("422 on key without rk_ prefix", async () => {
    const deps = makeDeps();
    const out = await processAuditIntake(
      {
        email: "v@x.io",
        stripeKey: "sk_test_abc",
        ipAddress: "1.2.3.4",
        csv: undefined,
      },
      deps,
    );
    expect(out.kind).toBe("validation");
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("422 with probe reason on probe_failed (e.g. unauthorized)", async () => {
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({ ok: false, reason: "unauthorized" }),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("probe_failed");
    if (out.kind !== "probe_failed") return;
    expect(out.reason).toBe("unauthorized");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("502 on stripe_error / network_error", async () => {
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({
        ok: false,
        reason: "stripe_error",
        detail: "503",
      }),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("stripe_error");
    expect(out.status).toBe(502);
  });

  it("429 when audit rate limit is exhausted", async () => {
    const deps = makeDeps({
      rateLimitAudit: createBucket({ capacity: 0, refillPerSec: 0 }),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("rate_limit");
    expect(out.status).toBe(429);
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it("429 when signup rate limit is exhausted", async () => {
    const deps = makeDeps({
      rateLimitSignup: createBucket({ capacity: 0, refillPerSec: 0 }),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("rate_limit");
  });

  it("returns ok even if Inngest send fails (best-effort)", async () => {
    const deps = makeDeps({
      fireAuditRequested: vi.fn().mockRejectedValue(new Error("inngest down")),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("ok");
  });

  it("500 on internal failure during persist", async () => {
    const deps = makeDeps({
      persist: vi.fn().mockRejectedValue(new Error("DB down")),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(out.status).toBe(500);
  });
});
