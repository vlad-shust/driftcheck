// src/lib/storage/csv.test.ts
import { afterEach, describe, expect, it } from "vitest";
import { rm } from "node:fs/promises";
import {
  downloadEncryptedCsv,
  LOCAL_STORAGE_ROOT,
  uploadEncryptedCsv,
} from "./csv";

afterEach(async () => {
  await rm(LOCAL_STORAGE_ROOT, { recursive: true, force: true });
});

describe("storage/csv local-fs fallback", () => {
  it("upload then download round-trips bytes via local-fs (no Supabase env)", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const original = new TextEncoder().encode("encrypted-csv-bytes-here");
    const up = await uploadEncryptedCsv("ws_a", "aud_b", original);
    expect(up.local).toBe(true);
    expect(up.path).toBe("csv-uploads/ws_a/aud_b.csv.enc");

    const back = await downloadEncryptedCsv(up.path);
    expect(new TextDecoder().decode(back)).toBe("encrypted-csv-bytes-here");
  });

  it("download accepts both full and relative paths", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const data = new TextEncoder().encode("X");
    await uploadEncryptedCsv("ws_x", "aud_y", data);

    const viaFull = await downloadEncryptedCsv("csv-uploads/ws_x/aud_y.csv.enc");
    const viaRel = await downloadEncryptedCsv("ws_x/aud_y.csv.enc");
    expect(new TextDecoder().decode(viaFull)).toBe("X");
    expect(new TextDecoder().decode(viaRel)).toBe("X");
  });
});
