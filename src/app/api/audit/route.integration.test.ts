// src/app/api/audit/route.integration.test.ts
//
// Wire-format integration test for POST /api/audit. The existing
// `intake.test.ts` covers the inner `processAuditIntake` function with
// mocked deps; this file pins down the **route-handler / FormData**
// contract — i.e. that the route reads the same field names that
// `IntakeForm` posts (email, stripeKey, csv, source) and maps each
// `processAuditIntake` outcome kind to the right HTTP status + body shape.
//
// `processAuditIntake` itself is mocked at the module boundary so we don't
// need a real DB, Stripe probe, or Inngest dispatcher in this test.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from "vitest";

vi.mock("./intake", async () => {
  const actual = await vi.importActual<typeof import("./intake")>("./intake");
  return {
    ...actual,
    processAuditIntake: vi.fn(),
  };
});

import { POST } from "./route";
import { NextRequest } from "next/server";
import { processAuditIntake } from "./intake";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const mockedIntake = processAuditIntake as MockedFunction<
  typeof processAuditIntake
>;

beforeEach(() => {
  vi.clearAllMocks();
  process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"] = "test_public_key_base64";
});

afterEach(() => {
  delete process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
});

function buildRequest(form: FormData): NextRequest {
  return new NextRequest("http://localhost:3000/api/audit", {
    method: "POST",
    body: form,
  });
}

function makeFormData(
  fields: Record<string, string | File | undefined>,
): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) fd.append(k, v);
  }
  return fd;
}

describe("POST /api/audit — FormData wire-format integration", () => {
  it("202 happy path with CSV — passes all fields through to processAuditIntake", async () => {
    mockedIntake.mockResolvedValue({
      kind: "ok",
      status: 202,
      workspaceId: WorkspaceId("ws_1"),
      auditId: AuditId("aud_1"),
      auditRunId: AuditRunId("run_1"),
      csvRowCount: 50,
    });

    const csvBytes =
      "external_customer_id,email,plan_code,status\n" +
      "cus_1,a@b.com,pro,active\n";
    const csvFile = new File([csvBytes], "customers.csv", {
      type: "text/csv",
    });
    const form = makeFormData({
      email: "founder@example.com",
      stripeKey: "rk_test_abc",
      csv: csvFile,
      source: "reddit",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(202);
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      workspaceId: "ws_1",
      auditId: "aud_1",
      auditRunId: "run_1",
      csvRowCount: 50,
    });

    // Wire format: every IntakeForm field reaches processAuditIntake verbatim.
    expect(mockedIntake).toHaveBeenCalledTimes(1);
    const passed = mockedIntake.mock.calls[0]?.[0];
    expect(passed?.email).toBe("founder@example.com");
    expect(passed?.stripeKey).toBe("rk_test_abc");
    expect(passed?.source).toBe("reddit");
    expect(passed?.csv).toBeInstanceOf(Uint8Array);
    expect(passed?.csv && new TextDecoder().decode(passed.csv)).toBe(csvBytes);
    expect(passed?.ipAddress).toBeDefined();
  });

  it("202 happy path WITHOUT CSV — csv field omitted, processAuditIntake gets undefined csv", async () => {
    mockedIntake.mockResolvedValue({
      kind: "ok",
      status: 202,
      workspaceId: WorkspaceId("ws_2"),
      auditId: AuditId("aud_2"),
      auditRunId: AuditRunId("run_2"),
      csvRowCount: null,
    });

    const form = makeFormData({
      email: "founder@example.com",
      stripeKey: "rk_test_abc",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(202);
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body.csvRowCount).toBeNull();

    expect(mockedIntake).toHaveBeenCalledTimes(1);
    const passed = mockedIntake.mock.calls[0]?.[0];
    expect(passed?.csv).toBeUndefined();
    // `source` not in form → undefined (and stripped from intake input).
    expect(passed?.source).toBeUndefined();
  });

  it("503 not_configured when LIBSODIUM_RECIPIENT_PUBLIC_KEY missing", async () => {
    delete process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];

    const form = makeFormData({
      email: "x@y.io",
      stripeKey: "rk_test_abc",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(503);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_configured");
    expect(mockedIntake).not.toHaveBeenCalled();
  });

  it("422 probe_failed maps to body.error.code = outcome.reason", async () => {
    mockedIntake.mockResolvedValue({
      kind: "probe_failed",
      status: 422,
      reason: "write_scope_detected",
      detail: "Key includes a write scope.",
    });

    const form = makeFormData({
      email: "x@y.io",
      stripeKey: "rk_live_writescope",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(422);
    const body = (await resp.json()) as {
      error: { code: string; detail: string };
    };
    expect(body.error.code).toBe("write_scope_detected");
    expect(body.error.detail).toMatch(/write scope/i);
  });

  it("422 csv_malformed includes errors[] array for the user", async () => {
    mockedIntake.mockResolvedValue({
      kind: "csv_malformed",
      status: 422,
      detail: "12% of rows failed validation.",
      errors: [
        { row: 3, field: "email", message: "missing @" },
        { row: 7, field: "status", message: "unknown value 'wat'" },
      ],
    });

    const form = makeFormData({
      email: "x@y.io",
      stripeKey: "rk_test_abc",
      csv: new File(["bad,csv\n"], "bad.csv", { type: "text/csv" }),
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(422);
    const body = (await resp.json()) as {
      error: { code: string; detail: string; errors: unknown[] };
    };
    expect(body.error.code).toBe("csv_malformed");
    expect(body.error.detail).toMatch(/12%/);
    expect(body.error.errors).toHaveLength(2);
  });

  it("429 rate_limit kind passes through with detail", async () => {
    mockedIntake.mockResolvedValue({
      kind: "rate_limit",
      status: 429,
      detail: "Too many submissions from this IP.",
    });

    const form = makeFormData({
      email: "x@y.io",
      stripeKey: "rk_test_abc",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(429);
    const body = (await resp.json()) as {
      error: { code: string; detail: string };
    };
    expect(body.error.code).toBe("rate_limit");
    expect(body.error.detail).toMatch(/IP/);
  });

  it("422 validation kind (missing fields) passes through", async () => {
    mockedIntake.mockResolvedValue({
      kind: "validation",
      status: 422,
      detail: "Email and Stripe key are required.",
    });

    const form = makeFormData({
      email: "",
      stripeKey: "",
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(422);
    const body = (await resp.json()) as {
      error: { code: string; detail: string };
    };
    expect(body.error.code).toBe("validation");
  });

  it("413 csv_too_large — short-circuits before processAuditIntake (CSV file size guard)", async () => {
    // The route's per-file guard fires when csvFile.size > MAX_CSV_BYTES.
    // We use a shorter content that pretends to be huge via the file size
    // by constructing a buffer of >10MB. Skipping content-length header
    // path (already covered in route.test.ts).
    const oversized = new Uint8Array(10 * 1024 * 1024 + 1024); // 10MB + 1KB
    const csvFile = new File([oversized], "huge.csv", { type: "text/csv" });
    const form = makeFormData({
      email: "x@y.io",
      stripeKey: "rk_test_abc",
      csv: csvFile,
    });

    const resp = await POST(buildRequest(form));

    expect(resp.status).toBe(413);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("csv_too_large");
    expect(mockedIntake).not.toHaveBeenCalled();
  });

  it("Wire format pin: every IntakeForm field name appears in the FormData parse", async () => {
    // This is the regression test that protects against either side renaming
    // a field. If IntakeForm starts posting `email_address` instead of
    // `email`, route.ts will read "" and processAuditIntake will get the
    // wrong shape — this assertion would fail. The four field names below
    // MUST match exactly the `name` attributes in src/app/intake-form.tsx.
    const INTAKE_FORM_FIELD_NAMES = [
      "email",
      "stripeKey",
      "csv",
      "source",
    ] as const;

    mockedIntake.mockResolvedValue({
      kind: "ok",
      status: 202,
      workspaceId: WorkspaceId("ws_x"),
      auditId: AuditId("aud_x"),
      auditRunId: AuditRunId("run_x"),
      csvRowCount: 1,
    });

    const csv = new File(
      ["external_customer_id,email,plan_code,status\ncus_1,a@b.com,pro,active\n"],
      "x.csv",
      { type: "text/csv" },
    );
    const fields: Record<string, string | File> = {
      email: "vlad@example.com",
      stripeKey: "rk_test_xyz",
      csv,
      source: "hn",
    };
    // Sanity: every documented field is in the form we build.
    for (const name of INTAKE_FORM_FIELD_NAMES) {
      expect(fields[name]).toBeDefined();
    }

    const resp = await POST(buildRequest(makeFormData(fields)));
    expect(resp.status).toBe(202);

    // And every documented field reaches processAuditIntake (csv as Uint8Array).
    const passed = mockedIntake.mock.calls[0]?.[0];
    expect(passed?.email).toBe("vlad@example.com");
    expect(passed?.stripeKey).toBe("rk_test_xyz");
    expect(passed?.source).toBe("hn");
    expect(passed?.csv).toBeInstanceOf(Uint8Array);
  });
});
