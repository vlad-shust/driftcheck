import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FinalizeMappingSchema,
  processAuditFinalize,
  type FinalizeDeps,
} from "./finalize";
import { CsvParseError, MAX_CSV_BYTES } from "@/lib/csv/parser";
import type { IntentPayload } from "@/lib/auth/intent-token";
import {
  AuditId,
  AuditRunId,
  StripeAccountId,
  WorkspaceId,
} from "@/lib/types/brand";

const AUDIT_ID_STR = "11111111-2222-3333-4444-555555555555";
const AUDIT_ID = AuditId(AUDIT_ID_STR);
const WORKSPACE_ID = WorkspaceId("ws_1");
const RUN_ID = AuditRunId("run_1");

function intentWithCsv(): IntentPayload {
  return {
    email: "v@x.io",
    stripeAccountId: StripeAccountId("acct_123"),
    encryptedKey: "ENCRYPTED",
    auditId: AUDIT_ID_STR,
    csvBlobRef: `inbox/${AUDIT_ID_STR}.csv.enc`,
    source: "test",
    exp: Date.now() + 60_000,
  };
}

function intentNoCsv(): IntentPayload {
  return { ...intentWithCsv(), csvBlobRef: null };
}

function makeDeps(overrides: Partial<FinalizeDeps> = {}): FinalizeDeps {
  return {
    downloadInboxCsv: vi.fn().mockResolvedValue(new Uint8Array([9, 9, 9])),
    decryptCsv: vi.fn().mockResolvedValue(
      new TextEncoder().encode(
        "external_customer_id,email,plan_code,status\ncust_1,a@b.c,pro,active\n",
      ),
    ),
    parseCsv: vi.fn().mockReturnValue({
      rows: [],
      warnings: [],
      totalRows: 200,
      malformedRows: 0,
      malformedPct: 0,
    }),
    upsertWorkspace: vi.fn().mockResolvedValue({ workspaceId: WORKSPACE_ID }),
    moveInboxToWorkspace: vi
      .fn()
      .mockResolvedValue(`csv-uploads/${WORKSPACE_ID}/${AUDIT_ID_STR}.csv.enc`),
    createAuditRun: vi
      .fn()
      .mockResolvedValue({ auditId: AUDIT_ID, auditRunId: RUN_ID, replayed: false }),
    fireAuditRequested: vi.fn().mockResolvedValue(undefined),
    // Default: free path (test-mode / allowlisted). Live-key tests override.
    requiresPayment: vi.fn().mockReturnValue(false),
    createPaidAuditCheckout: vi
      .fn()
      .mockResolvedValue({ url: "https://checkout.stripe.test/cs_test_123" }),
    createMonitorTrialCheckout: vi
      .fn()
      .mockResolvedValue({ url: "https://checkout.stripe.test/cs_test_trial" }),
    ...overrides,
  };
}

describe("processAuditFinalize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("happy path no-CSV skips download/decrypt/parse/move", async () => {
    const deps = makeDeps();
    const out = await processAuditFinalize({ intent: intentNoCsv() }, deps);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.csvRowCount).toBeNull();
    expect(deps.downloadInboxCsv).not.toHaveBeenCalled();
    expect(deps.decryptCsv).not.toHaveBeenCalled();
    expect(deps.parseCsv).not.toHaveBeenCalled();
    expect(deps.moveInboxToWorkspace).not.toHaveBeenCalled();
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({ csvBlobRef: null, csvRowCount: null }),
    );
    expect(deps.fireAuditRequested).toHaveBeenCalledTimes(1);
  });

  it("happy path with CSV: downloads, decrypts, parses, moves, fires", async () => {
    const deps = makeDeps();
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.csvRowCount).toBe(200);
    expect(deps.downloadInboxCsv).toHaveBeenCalledWith(AUDIT_ID_STR);
    expect(deps.decryptCsv).toHaveBeenCalledTimes(1);
    expect(deps.parseCsv).toHaveBeenCalledTimes(1);
    expect(deps.moveInboxToWorkspace).toHaveBeenCalledWith(
      AUDIT_ID_STR,
      WORKSPACE_ID,
    );
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({
        csvBlobRef: `csv-uploads/${WORKSPACE_ID}/${AUDIT_ID_STR}.csv.enc`,
        csvRowCount: 200,
      }),
    );
  });

  it("422 csv_malformed forwards errors[]", async () => {
    const deps = makeDeps({
      parseCsv: vi.fn().mockImplementation(() => {
        throw new CsvParseError(
          [{ row: 2, field: "email", message: "bad" }],
          0.5,
          10,
        );
      }),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("csv_malformed");
    if (out.kind !== "csv_malformed") return;
    expect(out.errors).toHaveLength(1);
    expect(deps.upsertWorkspace).not.toHaveBeenCalled();
    expect(deps.moveInboxToWorkspace).not.toHaveBeenCalled();
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("500 when inbox download fails (browser closed tab before PUT)", async () => {
    const deps = makeDeps({
      downloadInboxCsv: vi.fn().mockRejectedValue(new Error("404 not found")),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("internal");
    expect(deps.upsertWorkspace).not.toHaveBeenCalled();
  });

  it("422 csv_malformed when downloaded ciphertext exceeds MAX_CSV_BYTES + overhead", async () => {
    const oversized = new Uint8Array(MAX_CSV_BYTES + 2048);
    const deps = makeDeps({
      downloadInboxCsv: vi.fn().mockResolvedValue(oversized),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("csv_malformed");
    if (out.kind !== "csv_malformed") return;
    expect(out.detail).toMatch(/Encrypted CSV exceeds/);
    expect(deps.decryptCsv).not.toHaveBeenCalled();
    expect(deps.upsertWorkspace).not.toHaveBeenCalled();
  });

  it("500 when decrypt fails (garbage uploaded to signed URL)", async () => {
    const deps = makeDeps({
      decryptCsv: vi.fn().mockRejectedValue(new Error("bad sealed box")),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("internal");
    expect(deps.parseCsv).not.toHaveBeenCalled();
  });

  it("500 when move fails — no audit_run created", async () => {
    const deps = makeDeps({
      moveInboxToWorkspace: vi
        .fn()
        .mockRejectedValue(new Error("supabase copy failed")),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("internal");
    expect(deps.createAuditRun).not.toHaveBeenCalled();
  });

  it("replay idempotency: same auditId twice returns same runId, second call doesn't re-fire", async () => {
    const createAuditRun = vi.fn().mockImplementationOnce(async () => ({
      auditId: AUDIT_ID,
      auditRunId: RUN_ID,
      replayed: false,
    }));
    createAuditRun.mockImplementationOnce(async () => ({
      auditId: AUDIT_ID,
      auditRunId: RUN_ID,
      replayed: true,
    }));
    const fire = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({ createAuditRun, fireAuditRequested: fire });
    const out1 = await processAuditFinalize({ intent: intentNoCsv() }, deps);
    const out2 = await processAuditFinalize({ intent: intentNoCsv() }, deps);
    expect(out1.kind).toBe("ok");
    expect(out2.kind).toBe("ok");
    if (out1.kind !== "ok" || out2.kind !== "ok") return;
    expect(out1.auditRunId).toBe(out2.auditRunId);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("returns ok even if fireAuditRequested rejects (best-effort)", async () => {
    const deps = makeDeps({
      fireAuditRequested: vi.fn().mockRejectedValue(new Error("inngest down")),
    });
    const out = await processAuditFinalize({ intent: intentNoCsv() }, deps);
    expect(out.kind).toBe("ok");
  });

  it("500 when upsertWorkspace fails (CSV already in inbox, no leftover state)", async () => {
    const deps = makeDeps({
      upsertWorkspace: vi.fn().mockRejectedValue(new Error("DB down")),
    });
    const out = await processAuditFinalize({ intent: intentWithCsv() }, deps);
    expect(out.kind).toBe("internal");
    expect(deps.moveInboxToWorkspace).not.toHaveBeenCalled();
    expect(deps.createAuditRun).not.toHaveBeenCalled();
  });

  it("forwards the column mapping to parseCsv", async () => {
    const mapping = { user_id: "external_customer_id" };
    const deps = makeDeps();
    await processAuditFinalize({ intent: intentWithCsv(), mapping }, deps);
    expect(deps.parseCsv).toHaveBeenCalledWith(expect.anything(), mapping);
  });

  it("persists the column mapping onto the audit row", async () => {
    const mapping = { user_id: "external_customer_id" };
    const deps = makeDeps();
    await processAuditFinalize({ intent: intentWithCsv(), mapping }, deps);
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({ columnMapping: mapping }),
    );
  });

  it("forwards the intent's livemode onto the audit row", async () => {
    const deps = makeDeps();
    await processAuditFinalize(
      { intent: { ...intentNoCsv(), livemode: true } },
      deps,
    );
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({ livemode: true }),
    );
  });

  it("defaults livemode to null when the intent omits it (pre-V1.7 token)", async () => {
    const deps = makeDeps();
    await processAuditFinalize({ intent: intentNoCsv() }, deps);
    expect(deps.createAuditRun).toHaveBeenCalledWith(
      expect.objectContaining({ livemode: null }),
    );
  });

  it("free path returns checkoutUrl: null and fires immediately", async () => {
    const deps = makeDeps();
    const out = await processAuditFinalize({ intent: intentNoCsv() }, deps);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.checkoutUrl).toBeNull();
    expect(deps.fireAuditRequested).toHaveBeenCalledTimes(1);
    expect(deps.createPaidAuditCheckout).not.toHaveBeenCalled();
  });

  it("paid path (live, not allowlisted) defers the fire and returns a checkout URL", async () => {
    const deps = makeDeps({ requiresPayment: vi.fn().mockReturnValue(true) });
    const out = await processAuditFinalize(
      { intent: { ...intentNoCsv(), livemode: true } },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.checkoutUrl).toBe("https://checkout.stripe.test/cs_test_123");
    // The pipeline MUST NOT fire before payment.
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
    expect(deps.createPaidAuditCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ auditRunId: RUN_ID, hasCsv: false }),
    );
  });

  it("paid path with a CSV passes hasCsv: true (selects the $20 price)", async () => {
    const deps = makeDeps({ requiresPayment: vi.fn().mockReturnValue(true) });
    await processAuditFinalize(
      { intent: { ...intentWithCsv(), livemode: true } },
      deps,
    );
    expect(deps.createPaidAuditCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ hasCsv: true }),
    );
  });

  it("fails CLOSED: a checkout error returns 500 and never fires a free live audit", async () => {
    const deps = makeDeps({
      requiresPayment: vi.fn().mockReturnValue(true),
      createPaidAuditCheckout: vi
        .fn()
        .mockRejectedValue(new Error("stripe down")),
    });
    const out = await processAuditFinalize(
      { intent: { ...intentNoCsv(), livemode: true } },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("replay never creates a checkout even when payment is required", async () => {
    const createAuditRun = vi.fn().mockResolvedValue({
      auditId: AUDIT_ID,
      auditRunId: RUN_ID,
      replayed: true,
    });
    const deps = makeDeps({
      createAuditRun,
      requiresPayment: vi.fn().mockReturnValue(true),
    });
    const out = await processAuditFinalize(
      { intent: { ...intentNoCsv(), livemode: true } },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.checkoutUrl).toBeNull();
    expect(deps.createPaidAuditCheckout).not.toHaveBeenCalled();
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("monitor_trial defers behind the SUBSCRIPTION checkout, not the $20 paid gate", async () => {
    const deps = makeDeps({
      // Even with a live key + payment "required", the monitor-trial branch
      // takes precedence and routes to the (free-scan) subscription checkout.
      requiresPayment: vi.fn().mockReturnValue(true),
    });
    const out = await processAuditFinalize(
      { intent: { ...intentWithCsv(), livemode: true, flow: "monitor_trial" } },
      deps,
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.checkoutUrl).toBe("https://checkout.stripe.test/cs_test_trial");
    expect(deps.createMonitorTrialCheckout).toHaveBeenCalledWith({
      auditRunId: RUN_ID,
      email: "v@x.io",
    });
    // Neither the free fire nor the paid-audit gate runs.
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
    expect(deps.createPaidAuditCheckout).not.toHaveBeenCalled();
  });

  it("monitor_trial fails CLOSED when the subscription checkout errors", async () => {
    const deps = makeDeps({
      createMonitorTrialCheckout: vi
        .fn()
        .mockRejectedValue(new Error("stripe down")),
    });
    const out = await processAuditFinalize(
      { intent: { ...intentWithCsv(), flow: "monitor_trial" } },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("monitor_trial with a null-email intent is an internal invariant error", async () => {
    const deps = makeDeps();
    const out = await processAuditFinalize(
      { intent: { ...intentWithCsv(), email: null, flow: "monitor_trial" } },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(deps.createMonitorTrialCheckout).not.toHaveBeenCalled();
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });

  it("monitor_trial with no CSV is an internal invariant error (never a half baseline)", async () => {
    const deps = makeDeps();
    const out = await processAuditFinalize(
      { intent: { ...intentNoCsv(), flow: "monitor_trial" } },
      deps,
    );
    expect(out.kind).toBe("internal");
    expect(deps.createMonitorTrialCheckout).not.toHaveBeenCalled();
    expect(deps.fireAuditRequested).not.toHaveBeenCalled();
  });
});

describe("FinalizeMappingSchema", () => {
  it("accepts a valid mapping", () => {
    const r = FinalizeMappingSchema.safeParse({
      user_id: "external_customer_id",
      tier: "plan_code",
    });
    expect(r.success).toBe(true);
  });

  it("rejects two columns mapped to the same field", () => {
    const r = FinalizeMappingSchema.safeParse({ a: "email", b: "email" });
    expect(r.success).toBe(false);
  });

  it("rejects more than 80 mapped columns", () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 81; i++) big[`col_${i}`] = `field_${i}`;
    expect(FinalizeMappingSchema.safeParse(big).success).toBe(false);
  });
});
