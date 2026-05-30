// src/lib/billing/rerun-id.test.ts
import { describe, it, expect } from "vitest";
import { deriveRerunAuditRunId } from "./rerun-id";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("deriveRerunAuditRunId", () => {
  it("is deterministic for the same session id", () => {
    const a = deriveRerunAuditRunId("cs_test_abc123");
    const b = deriveRerunAuditRunId("cs_test_abc123");
    expect(a).toBe(b);
  });

  it("produces a value matching the app UUID regex", () => {
    expect(deriveRerunAuditRunId("cs_test_abc123")).toMatch(UUID_RE);
  });

  it("sets the v5 version + RFC 4122 variant nibbles", () => {
    const id = deriveRerunAuditRunId("cs_live_xyz");
    expect(id[14]).toBe("5"); // version nibble
    expect(["8", "9", "a", "b"]).toContain(id[19]!.toLowerCase()); // variant
  });

  it("differs for different session ids", () => {
    expect(deriveRerunAuditRunId("cs_test_a")).not.toBe(
      deriveRerunAuditRunId("cs_test_b"),
    );
  });
});
