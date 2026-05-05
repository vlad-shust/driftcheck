// src/app/api/audit-runs/[id]/route.test.ts
//
// Polling endpoint test. The status page hits this every 5s; the four
// client-side polling states (loading/pending/running/completed/failed)
// all flow through this single endpoint, so the response shape MUST be
// stable. We also pin the signed-URL TTL constant — the email pipeline
// uses a 7d URL, the polling endpoint a 5min one — and they must not
// drift out of sync.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from "vitest";

const limitMock = vi.fn();

vi.mock("@/lib/db/client", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: (n: number) => limitMock(n),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/storage/pdf", () => ({
  getPdfSignedUrl: vi.fn(),
}));

import { GET } from "./route";
import { NextRequest } from "next/server";
import { getPdfSignedUrl } from "@/lib/storage/pdf";

const mockedSignedUrl = getPdfSignedUrl as MockedFunction<
  typeof getPdfSignedUrl
>;

const VALID_UUID = "11111111-2222-4333-8444-555555555555";

interface RowOverrides {
  status?: "pending" | "running" | "completed" | "failed";
  findingsCount?: number;
  totalLeakageCents?: number;
  pdfBlobRef?: string | null;
  emailedToUserAt?: Date | null;
  partialErrors?: string[] | null;
  errorMessage?: string | null;
  createdAt?: Date;
}

function makeRow(overrides: RowOverrides = {}) {
  return {
    status: "completed" as const,
    findingsCount: 5,
    totalLeakageCents: 12_345,
    pdfBlobRef: "pdfs/ws_x/run_y.pdf",
    emailedToUserAt: null,
    partialErrors: null,
    errorMessage: null,
    createdAt: new Date("2026-05-05T10:00:00Z"),
    ...overrides,
  };
}

function buildCtx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

const REQ = new NextRequest("http://localhost:3000/api/audit-runs/x");

beforeEach(() => {
  vi.clearAllMocks();
  limitMock.mockReset();
});

afterEach(() => {
  limitMock.mockReset();
});

describe("GET /api/audit-runs/[id] — polling endpoint", () => {
  it("404 on non-UUID id (no DB lookup)", async () => {
    const resp = await GET(REQ, buildCtx("not-a-uuid"));
    expect(resp.status).toBe(404);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_found");
    expect(limitMock).not.toHaveBeenCalled();
  });

  it("404 when row not found", async () => {
    limitMock.mockResolvedValueOnce([]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(404);
    const body = (await resp.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_found");
  });

  it("pending status returns snapshot with no PDF + no email", async () => {
    limitMock.mockResolvedValueOnce([
      makeRow({ status: "pending", pdfBlobRef: null, findingsCount: 0, totalLeakageCents: 0 }),
    ]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(200);
    const body = await resp.json();
    expect(body).toMatchObject({
      status: "pending",
      findingsCount: 0,
      totalLeakageCents: 0,
      hasPdf: false,
      pdfDownloadUrl: null,
      emailedToUserAt: null,
    });
    expect(mockedSignedUrl).not.toHaveBeenCalled();
  });

  it("running status — no PDF yet, no signing call", async () => {
    limitMock.mockResolvedValueOnce([
      makeRow({ status: "running", pdfBlobRef: null }),
    ]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as { status: string; hasPdf: boolean };
    expect(body.status).toBe("running");
    expect(body.hasPdf).toBe(false);
    expect(mockedSignedUrl).not.toHaveBeenCalled();
  });

  it("completed with PDF — mints signed URL with 5-min TTL", async () => {
    mockedSignedUrl.mockResolvedValueOnce(
      "https://supabase.example/signed/abc?token=xyz",
    );
    limitMock.mockResolvedValueOnce([makeRow({ status: "completed" })]);

    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as {
      status: string;
      hasPdf: boolean;
      pdfDownloadUrl: string;
    };
    expect(body.status).toBe("completed");
    expect(body.hasPdf).toBe(true);
    expect(body.pdfDownloadUrl).toBe(
      "https://supabase.example/signed/abc?token=xyz",
    );
    // TTL pin: polling endpoint mints 5-min URL (300s).
    expect(mockedSignedUrl).toHaveBeenCalledWith(
      "pdfs/ws_x/run_y.pdf",
      5 * 60,
    );
  });

  it("completed without PDF — hasPdf:false, downloadUrl:null", async () => {
    limitMock.mockResolvedValueOnce([
      makeRow({ status: "completed", pdfBlobRef: null }),
    ]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as { hasPdf: boolean; pdfDownloadUrl: null };
    expect(body.hasPdf).toBe(false);
    expect(body.pdfDownloadUrl).toBeNull();
    expect(mockedSignedUrl).not.toHaveBeenCalled();
  });

  it("completed with email sent — emailedToUserAt returned as ISO string", async () => {
    mockedSignedUrl.mockResolvedValueOnce("https://x/signed");
    const sentAt = new Date("2026-05-05T11:23:45Z");
    limitMock.mockResolvedValueOnce([makeRow({ emailedToUserAt: sentAt })]);

    const resp = await GET(REQ, buildCtx(VALID_UUID));
    const body = (await resp.json()) as { emailedToUserAt: string };
    expect(body.emailedToUserAt).toBe(sentAt.toISOString());
  });

  it("failed status — surfaces errorMessage", async () => {
    limitMock.mockResolvedValueOnce([
      makeRow({
        status: "failed",
        errorMessage: "Stripe key revoked mid-scan",
        pdfBlobRef: null,
      }),
    ]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    const body = (await resp.json()) as {
      status: string;
      errorMessage: string;
    };
    expect(body.status).toBe("failed");
    expect(body.errorMessage).toBe("Stripe key revoked mid-scan");
  });

  it("partial errors — passed through verbatim for the partial banner", async () => {
    mockedSignedUrl.mockResolvedValueOnce("https://x/signed");
    limitMock.mockResolvedValueOnce([
      makeRow({
        partialErrors: [
          "loadCsv: ECONNRESET",
          "stripe.subscriptions.list: 5xx after 4 retries",
        ],
      }),
    ]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    const body = (await resp.json()) as { partialErrors: string[] };
    expect(body.partialErrors).toEqual([
      "loadCsv: ECONNRESET",
      "stripe.subscriptions.list: 5xx after 4 retries",
    ]);
  });

  it("signed-URL throw — does not fail the poll, returns null url with hasPdf:true", async () => {
    mockedSignedUrl.mockRejectedValueOnce(new Error("supabase down"));
    limitMock.mockResolvedValueOnce([makeRow()]);

    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as {
      hasPdf: boolean;
      pdfDownloadUrl: string | null;
    };
    expect(body.hasPdf).toBe(true);
    expect(body.pdfDownloadUrl).toBeNull();
  });

  it("Cache-Control header is no-store (status page polls every 5s)", async () => {
    limitMock.mockResolvedValueOnce([makeRow({ pdfBlobRef: null })]);
    const resp = await GET(REQ, buildCtx(VALID_UUID));
    expect(resp.headers.get("cache-control")).toBe("no-store");
  });
});
