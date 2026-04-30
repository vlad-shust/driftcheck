// src/instrumentation.test.ts
import { afterEach, describe, expect, it, vi } from "vitest";

describe("instrumentation.register — production startup assertions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is a no-op outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { register } = await import("./instrumentation");
    await expect(register()).resolves.toBeUndefined();
  });

  it("S4: throws when INNGEST_SIGNING_KEY missing in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service_role_key");
    vi.stubEnv("INNGEST_SIGNING_KEY", "");
    const { register } = await import("./instrumentation");
    await expect(register()).rejects.toThrow(/INNGEST_SIGNING_KEY/);
  });

  it("H1: throws when VERCEL is not 1 in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service_role_key");
    vi.stubEnv("INNGEST_SIGNING_KEY", "signing_key");
    const { register } = await import("./instrumentation");
    await expect(register()).rejects.toThrow(/VERCEL=1/);
  });
});
