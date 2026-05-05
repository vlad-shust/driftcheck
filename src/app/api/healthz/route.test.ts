// src/app/api/healthz/route.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const executeMock = vi.fn();

vi.mock("@/lib/db/client", () => ({
  getDb: () => ({ execute: executeMock }),
}));

import { GET } from "./route";

beforeEach(() => {
  executeMock.mockReset();
});

afterEach(() => {
  executeMock.mockReset();
});

describe("GET /api/healthz", () => {
  it("200 + db:ok + latency when DB ping succeeds", async () => {
    executeMock.mockResolvedValueOnce([{ "?column?": 1 }]);
    const resp = await GET();
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as {
      ok: boolean;
      db: string;
      db_latency_ms: number;
      ts: string;
    };
    expect(body.ok).toBe(true);
    expect(body.db).toBe("ok");
    expect(typeof body.db_latency_ms).toBe("number");
    expect(body.db_latency_ms).toBeGreaterThanOrEqual(0);
    expect(body.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/); // ISO
  });

  it("503 + db:down when DB throws", async () => {
    executeMock.mockRejectedValueOnce(new Error("connection refused"));
    const resp = await GET();
    expect(resp.status).toBe(503);
    const body = (await resp.json()) as {
      ok: boolean;
      db: string;
      error: string;
    };
    expect(body.ok).toBe(false);
    expect(body.db).toBe("down");
    expect(body.error).toMatch(/connection refused/i);
  });

  it("Cache-Control: no-store on both success and failure", async () => {
    executeMock.mockResolvedValueOnce([]);
    const ok = await GET();
    expect(ok.headers.get("cache-control")).toBe("no-store");

    executeMock.mockRejectedValueOnce(new Error("boom"));
    const fail = await GET();
    expect(fail.headers.get("cache-control")).toBe("no-store");
  });

  it("ts is a fresh ISO timestamp on each request", async () => {
    executeMock.mockResolvedValueOnce([]);
    const a = await GET();
    const aBody = (await a.json()) as { ts: string };

    await new Promise((r) => setTimeout(r, 5));

    executeMock.mockResolvedValueOnce([]);
    const b = await GET();
    const bBody = (await b.json()) as { ts: string };

    expect(new Date(bBody.ts).getTime()).toBeGreaterThan(
      new Date(aBody.ts).getTime(),
    );
  });
});
