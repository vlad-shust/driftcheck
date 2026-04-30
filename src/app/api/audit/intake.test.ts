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
    upsertWorkspace: vi.fn().mockResolvedValue({
      workspaceId: WorkspaceId("ws_1"),
    }),
    createAuditRun: vi.fn().mockImplementation(async (args: { auditId: AuditId }) => ({
      auditId: args.auditId,
      auditRunId: AuditRunId("run_1"),
    })),
    newAuditId: vi.fn().mockReturnValue(AuditId("aud_1")),
    fireAuditRequested: vi.fn().mockResolvedValue(undefined),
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
    expect(deps.upsertWorkspace).toHaveBeenCalledTimes(1);
    expect(deps.upsertWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ email: "vlad@example.com" }),
    );
    expect(deps.createAuditRun).toHaveBeenCalledTimes(1);
    expect(deps.fireAuditRequested).toHaveBeenCalledTimes(1);
  });

  it("happy path with CSV: parses, encrypts, uploads, returns row count, csvBlobRef set on createAuditRun", async () => {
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
    // R6: createAuditRun receives the populated csvBlobRef. There's no
    // separate setAuditCsvBlobRef step.
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({
        csvBlobRef: "csv-uploads/ws/run.csv.enc",
        csvRowCount: 200,
      }),
    );
  });

  it("R6: upload failure aborts before createAuditRun (no pending audit_run row)", async () => {
    const createAuditRun = vi.fn().mockImplementation(async (args: { auditId: AuditId }) => ({
      auditId: args.auditId,
      auditRunId: AuditRunId("run_1"),
    }));
    const deps = makeDeps({
      uploadEncryptedCsv: vi.fn().mockRejectedValue(new Error("supabase down")),
      createAuditRun,
    });
    const csv = new TextEncoder().encode(
      "external_customer_id,email,plan_code,status\ncust_1,a@b.c,pro,active\n",
    );
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_abc", ipAddress: "1.2.3.4", csv },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(out.status).toBe(500);
    expect(createAuditRun).not.toHaveBeenCalled();
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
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
    expect(deps.upsertWorkspace).not.toHaveBeenCalled();
    expect(deps.createAuditRun).not.toHaveBeenCalled();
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

  it("H2: probe failure does NOT consume the per-email bucket", async () => {
    const signupBucket = createBucket({ capacity: 1, refillPerSec: 0 });
    const tryConsumeSpy = vi.spyOn(signupBucket, "tryConsume");
    const deps = makeDeps({
      probe: vi.fn().mockResolvedValue({
        ok: false,
        reason: "invalid_key",
        detail: "Invalid API Key provided",
      }),
      rateLimitSignup: signupBucket,
    });
    const out = await processAuditIntake(
      {
        email: "victim@x.io",
        stripeKey: "rk_test_attackerfaked",
        ipAddress: "1.2.3.4",
        csv: undefined,
      },
      deps,
    );
    expect(out.kind).toBe("probe_failed");
    // The signup bucket was never asked to consume — attacker can't burn
    // the victim's 3/hr cap with invalid-probe spam.
    expect(tryConsumeSpy).not.toHaveBeenCalled();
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

  it("500 on internal failure during upsertWorkspace", async () => {
    const deps = makeDeps({
      upsertWorkspace: vi.fn().mockRejectedValue(new Error("DB down")),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(out.status).toBe(500);
  });

  it("500 on internal failure during createAuditRun", async () => {
    const deps = makeDeps({
      createAuditRun: vi.fn().mockRejectedValue(new Error("DB down")),
    });
    const out = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(out.status).toBe(500);
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("R5: re-submission with same email + stripe account is idempotent at the upsertWorkspace boundary", async () => {
    // The unique-index + onConflictDoUpdate live in route.ts's
    // upsertWorkspace impl. From the orchestrator's POV, the contract
    // is: calling upsertWorkspace twice with same (email, stripeAccountId)
    // must return the same workspaceId.
    const upsertWorkspace = vi.fn().mockResolvedValue({
      workspaceId: WorkspaceId("ws_same"),
    });
    const deps = makeDeps({ upsertWorkspace });
    const a = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps,
    );
    const deps2 = makeDeps({ upsertWorkspace });
    const b = await processAuditIntake(
      { email: "v@x.io", stripeKey: "rk_test_x", ipAddress: "1.2.3.4", csv: undefined },
      deps2,
    );
    expect(a.kind).toBe("ok");
    expect(b.kind).toBe("ok");
    if (a.kind !== "ok" || b.kind !== "ok") return;
    expect(a.workspaceId).toBe(b.workspaceId);
    expect(upsertWorkspace).toHaveBeenCalledTimes(2);
    const firstArgs = upsertWorkspace.mock.calls[0]?.[0];
    const secondArgs = upsertWorkspace.mock.calls[1]?.[0];
    expect(firstArgs?.email).toBe(secondArgs?.email);
    expect(firstArgs?.stripeAccountId).toBe(secondArgs?.stripeAccountId);
  });
});
