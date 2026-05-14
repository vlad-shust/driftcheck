import { afterEach, describe, expect, it } from "vitest";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  CSV_INBOX_PREFIX,
  downloadInboxCsv,
  finalPathFor,
  getCsvSignedUploadUrl,
  inboxPathFor,
  moveInboxToWorkspace,
  writeInboxLocal,
} from "./csv-signed-upload";
import { CSV_BUCKET, downloadEncryptedCsv, LOCAL_STORAGE_ROOT } from "./csv";

afterEach(async () => {
  await rm(LOCAL_STORAGE_ROOT, { recursive: true, force: true });
});

describe("csv-signed-upload (local fallback)", () => {
  it("inboxPathFor builds inbox/{auditId}.csv.enc", () => {
    expect(inboxPathFor("aud_1")).toBe(`${CSV_INBOX_PREFIX}/aud_1.csv.enc`);
  });

  it("finalPathFor builds {workspaceId}/{auditId}.csv.enc", () => {
    expect(finalPathFor("ws_x", "aud_1")).toBe("ws_x/aud_1.csv.enc");
  });

  it("getCsvSignedUploadUrl returns the local fallback URL when Supabase env is absent", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const out = await getCsvSignedUploadUrl("aud_42");
    expect(out.local).toBe(true);
    expect(out.path).toBe("inbox/aud_42.csv.enc");
    expect(out.url).toBe(
      "/api/_local-upload?path=inbox%2Faud_42.csv.enc",
    );
    expect(out.token).toBeNull();
  });

  it("end-to-end: write inbox → download inbox → move → download from final path", async () => {
    delete process.env["SUPABASE_URL"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const auditId = "aud_e2e";
    const workspaceId = "ws_e2e";
    const original = new TextEncoder().encode("encrypted-bytes-here");

    await writeInboxLocal(auditId, original);

    const fromInbox = await downloadInboxCsv(auditId);
    expect(new TextDecoder().decode(fromInbox)).toBe("encrypted-bytes-here");

    const finalRef = await moveInboxToWorkspace(auditId, workspaceId);
    expect(finalRef).toBe(`${CSV_BUCKET}/${workspaceId}/${auditId}.csv.enc`);

    const fromFinal = await downloadEncryptedCsv(finalRef);
    expect(new TextDecoder().decode(fromFinal)).toBe("encrypted-bytes-here");

    // Inbox copy is gone (rename, not copy).
    const inboxLocal = join(
      LOCAL_STORAGE_ROOT,
      CSV_BUCKET,
      inboxPathFor(auditId),
    );
    await expect(stat(inboxLocal)).rejects.toThrow();
  });
});
