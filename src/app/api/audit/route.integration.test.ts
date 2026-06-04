// Wire-format integration test for POST /api/audit (finalize).
// processAuditFinalize is mocked at the module boundary — we only pin
// down the JSON body shape + verifyIntent gate + the env-key check.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from "vitest";

vi.mock("./finalize", async () => {
  const actual = await vi.importActual<typeof import("./finalize")>("./finalize");
  return { ...actual, processAuditFinalize: vi.fn() };
});

import { POST } from "./route";
import { NextRequest } from "next/server";
import { processAuditFinalize } from "./finalize";
import { signIntent } from "@/lib/auth/intent-token";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

const mockedFinalize = processAuditFinalize as MockedFunction<
  typeof processAuditFinalize
>;

const TEST_SECRET_B64 = Buffer.alloc(32, 7).toString("base64");
const VALID_INTENT = {
  email: "founder@example.com",
  stripeAccountId: "acct_123",
  encryptedKey: Buffer.from("not-real").toString("base64"),
  auditId: "11111111-2222-3333-4444-555555555555",
  csvBlobRef: "inbox/11111111-2222-3333-4444-555555555555.csv.enc",
  source: "hn",
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env["SESSION_COOKIE_SECRET"] = TEST_SECRET_B64;
  process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"] = "pub_b64";
  process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"] = "sec_b64";
});

afterEach(() => {
  delete process.env["SESSION_COOKIE_SECRET"];
  delete process.env["LIBSODIUM_RECIPIENT_PUBLIC_KEY"];
  delete process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"];
});

function buildRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/audit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/audit (finalize) — JSON wire format", () => {
  it("202 happy path passes the verified intent into processAuditFinalize", async () => {
    mockedFinalize.mockResolvedValue({
      kind: "ok",
      status: 202,
      workspaceId: WorkspaceId("ws_1"),
      auditId: AuditId(VALID_INTENT.auditId),
      auditRunId: AuditRunId("run_1"),
      csvRowCount: 50,
      checkoutUrl: null,
    });

    const token = signIntent(VALID_INTENT);
    const resp = await POST(buildRequest({ intentToken: token }));

    expect(resp.status).toBe(202);
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      workspaceId: "ws_1",
      auditId: VALID_INTENT.auditId,
      auditRunId: "run_1",
      csvRowCount: 50,
      checkoutUrl: null,
    });
    expect(mockedFinalize).toHaveBeenCalledTimes(1);
    const passed = mockedFinalize.mock.calls[0]?.[0];
    expect(passed?.intent.email).toBe("founder@example.com");
    expect(passed?.intent.auditId).toBe(VALID_INTENT.auditId);
  });

  it("422 validation when token is missing", async () => {
    const resp = await POST(buildRequest({}));
    expect(resp.status).toBe(422);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("validation");
    expect(mockedFinalize).not.toHaveBeenCalled();
  });

  it("422 validation when token signature/expiry is bad", async () => {
    const resp = await POST(buildRequest({ intentToken: "garbage.token" }));
    expect(resp.status).toBe(422);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("validation");
    expect(mockedFinalize).not.toHaveBeenCalled();
  });

  it("503 not_configured when LIBSODIUM keys are missing", async () => {
    delete process.env["LIBSODIUM_RECIPIENT_SECRET_KEY"];
    const token = signIntent(VALID_INTENT);
    const resp = await POST(buildRequest({ intentToken: token }));
    expect(resp.status).toBe(503);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_configured");
    expect(mockedFinalize).not.toHaveBeenCalled();
  });

  it("400 bad_form when body is not JSON", async () => {
    const req = new NextRequest("http://localhost:3000/api/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not-json",
    });
    const resp = await POST(req);
    expect(resp.status).toBe(400);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("bad_form");
  });

  it("422 csv_malformed forwards errors[] verbatim", async () => {
    mockedFinalize.mockResolvedValue({
      kind: "csv_malformed",
      status: 422,
      detail: "12% of rows failed validation.",
      errors: [
        { row: 3, field: "email", message: "missing @" },
        { row: 7, field: "status", message: "unknown value 'wat'" },
      ],
    });

    const token = signIntent(VALID_INTENT);
    const resp = await POST(buildRequest({ intentToken: token }));
    expect(resp.status).toBe(422);
    const body = (await resp.json()) as {
      error: { code: string; detail: string; errors: unknown[] };
    };
    expect(body.error.code).toBe("csv_malformed");
    expect(body.error.errors).toHaveLength(2);
  });

  it("500 internal kind passes through", async () => {
    mockedFinalize.mockResolvedValue({
      kind: "internal",
      status: 500,
      detail: "supabase down",
    });
    const token = signIntent(VALID_INTENT);
    const resp = await POST(buildRequest({ intentToken: token }));
    expect(resp.status).toBe(500);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal");
  });
});
