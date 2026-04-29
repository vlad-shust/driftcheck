// src/lib/log/safe.test.ts
import { describe, expect, it } from "vitest";
import {
  CIRCULAR_PLACEHOLDER,
  REDACTED_FIELD,
  REDACTED_STRIPE_KEY,
  loggerSafe,
} from "./safe";

describe("loggerSafe", () => {
  it("redacts a top-level Stripe live secret key string", () => {
    expect(loggerSafe("sk_live_abcdef123")).toBe(REDACTED_STRIPE_KEY);
  });

  it("redacts a top-level Stripe restricted test key string", () => {
    expect(loggerSafe("rk_test_xyz")).toBe(REDACTED_STRIPE_KEY);
  });

  it("redacts a publishable key prefix", () => {
    expect(loggerSafe("pk_live_pub")).toBe(REDACTED_STRIPE_KEY);
  });

  it("does not redact a non-Stripe string that contains sk_", () => {
    // Only the prefix shape is sensitive; "asks_live_user" is fine.
    expect(loggerSafe("asks_live_user")).toBe("asks_live_user");
  });

  it("redacts an `email` field on a plain object", () => {
    expect(loggerSafe({ email: "vlad@example.com", name: "Vlad" })).toEqual({
      email: REDACTED_FIELD,
      name: "Vlad",
    });
  });

  it("redacts case-insensitively (Token, SECRET, Password)", () => {
    expect(
      loggerSafe({ Token: "abc", SECRET: "x", Password: "y", keep: "ok" }),
    ).toEqual({
      Token: REDACTED_FIELD,
      SECRET: REDACTED_FIELD,
      Password: REDACTED_FIELD,
      keep: "ok",
    });
  });

  it("redacts nested sensitive fields without touching siblings", () => {
    expect(
      loggerSafe({
        user: { email: "a@b.c", name: "Vlad" },
        meta: { build: 42, secret_token: "tk" },
      }),
    ).toEqual({
      user: { email: REDACTED_FIELD, name: "Vlad" },
      meta: { build: 42, secret_token: REDACTED_FIELD },
    });
  });

  it("redacts Stripe-shaped values inside arrays", () => {
    expect(loggerSafe(["sk_live_a", "ok", "rk_test_b"])).toEqual([
      REDACTED_STRIPE_KEY,
      "ok",
      REDACTED_STRIPE_KEY,
    ]);
  });

  it("redacts an array under a sensitive key as array of placeholders", () => {
    expect(loggerSafe({ apiKeys: ["sk_live_1", "sk_live_2"] })).toEqual({
      apiKeys: [REDACTED_FIELD, REDACTED_FIELD],
    });
  });

  it("does not mutate the input", () => {
    const input = { email: "a@b.c", nested: { token: "t" } };
    const snapshot = JSON.parse(JSON.stringify(input));
    loggerSafe(input);
    expect(input).toEqual(snapshot);
  });

  it("handles circular references without throwing", () => {
    const a: Record<string, unknown> = { name: "a" };
    a["self"] = a;
    const out = loggerSafe(a) as Record<string, unknown>;
    expect(out["name"]).toBe("a");
    expect(out["self"]).toBe(CIRCULAR_PLACEHOLDER);
  });

  it("passes through primitives untouched", () => {
    expect(loggerSafe(42)).toBe(42);
    expect(loggerSafe(true)).toBe(true);
    expect(loggerSafe(null)).toBe(null);
    expect(loggerSafe(undefined)).toBe(undefined);
  });

  it("redacts the value of `apiKey` regardless of the value content", () => {
    // Even if the value isn't Stripe-shaped, the key triggers redaction.
    expect(loggerSafe({ apiKey: "anything-at-all" })).toEqual({
      apiKey: REDACTED_FIELD,
    });
  });
});
