// src/lib/csv/from-storage.test.ts
import { afterEach, describe, expect, it } from "vitest";
import { rm } from "node:fs/promises";
import { loadCsvFromStorage } from "./from-storage";
import { parseCsv } from "./parser";
import {
  encryptBytes,
  decryptBytes,
  generateKeyPair,
} from "@/lib/crypto/sealed-box";
import {
  downloadEncryptedCsv,
  LOCAL_STORAGE_ROOT,
  uploadEncryptedCsv,
} from "@/lib/storage/csv";

afterEach(async () => {
  await rm(LOCAL_STORAGE_ROOT, { recursive: true, force: true });
});

describe("loadCsvFromStorage", () => {
  it("download → decrypt → parse round-trips a real encrypted CSV", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const kp = await generateKeyPair();
    const csv = new TextEncoder().encode(
      "external_customer_id,email,plan_code,status\n" +
        "cust_1,a@b.c,pro,active\n" +
        "cust_2,d@e.f,starter,trialing\n",
    );
    const cipher = await encryptBytes(csv, kp.publicKeyBase64);
    const up = await uploadEncryptedCsv("ws_t", "aud_t", cipher);

    const result = await loadCsvFromStorage(up.path, {
      download: downloadEncryptedCsv,
      decryptBytes: (c) =>
        decryptBytes(c, kp.publicKeyBase64, kp.secretKeyBase64),
      parse: parseCsv,
    });

    expect(result.totalRows).toBe(2);
    expect(result.rows[0]?.email).toBe("a@b.c");
    expect(result.rows[1]?.status).toBe("trialing");
  });
});
