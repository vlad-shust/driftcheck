// src/app/api/audit/route.test.ts
import { describe, expect, it } from "vitest";
import { POST } from "./route";
import { NextRequest } from "next/server";
import { MAX_CSV_BYTES } from "@/lib/csv/parser";

describe("POST /api/audit — pre-formData size guard (S2/C7)", () => {
  it("rejects 413 when content-length exceeds MAX_CSV_BYTES + envelope margin", async () => {
    const oversizedLength = MAX_CSV_BYTES + 64 * 1024 + 1;
    const req = new NextRequest("http://localhost:3000/api/audit", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=----test",
        "content-length": String(oversizedLength),
      },
      // Body is irrelevant; the guard fires on the header.
      body: "",
    });
    const resp = await POST(req);
    expect(resp.status).toBe(413);
    const body = await resp.json();
    expect(body.error.code).toBe("csv_too_large");
  });

  it("does NOT reject on content-length within limit (falls through to formData parsing)", async () => {
    // Below the limit; we expect the handler to proceed past the size guard.
    // The request will fail at form parsing or downstream validation, which is
    // fine — we only need to verify the 413 path didn't fire.
    const req = new NextRequest("http://localhost:3000/api/audit", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=----test",
        "content-length": "100",
      },
      body: "",
    });
    const resp = await POST(req);
    // Anything except 413 csv_too_large is acceptable here.
    expect(resp.status).not.toBe(413);
  });
});
