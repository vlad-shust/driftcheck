// src/lib/brand.test.ts

import { describe, expect, it } from "vitest";
import { buildUpgradeUrl, UPGRADE_URL } from "./brand";

describe("buildUpgradeUrl", () => {
  it("returns the bare /upgrade URL when no args are provided", () => {
    expect(buildUpgradeUrl({})).toBe(UPGRADE_URL);
  });

  it("appends email when provided", () => {
    expect(buildUpgradeUrl({ email: "founder@example.com" })).toBe(
      `${UPGRADE_URL}?email=founder%40example.com`,
    );
  });

  it("appends audit_run when provided", () => {
    expect(
      buildUpgradeUrl({ auditRunId: "11111111-1111-1111-1111-111111111111" }),
    ).toBe(`${UPGRADE_URL}?audit_run=11111111-1111-1111-1111-111111111111`);
  });

  it("appends both when provided (using a real UUID, as production callers do)", () => {
    const url = buildUpgradeUrl({
      email: "f@x.io",
      auditRunId: "11111111-2222-3333-4444-555555555555",
    });
    expect(url).toBe(
      `${UPGRADE_URL}?email=f%40x.io&audit_run=11111111-2222-3333-4444-555555555555`,
    );
  });

  it("skips null / empty values without producing a trailing ?", () => {
    expect(buildUpgradeUrl({ email: null, auditRunId: null })).toBe(UPGRADE_URL);
    expect(buildUpgradeUrl({ email: "", auditRunId: "" })).toBe(UPGRADE_URL);
  });

  it("url-encodes special characters in email", () => {
    expect(buildUpgradeUrl({ email: "a+b@x.io" })).toBe(
      `${UPGRADE_URL}?email=a%2Bb%40x.io`,
    );
  });
});
