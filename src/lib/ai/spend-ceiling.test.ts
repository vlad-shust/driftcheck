// src/lib/ai/spend-ceiling.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_SPEND_KIND_SUGGEST_MAPPING,
  checkBudget,
  recordSpend,
  todayUtcDate,
  type SpendCeilingDeps,
} from "./spend-ceiling";

const KIND = AI_SPEND_KIND_SUGGEST_MAPPING;

function deps(over: Partial<SpendCeilingDeps> = {}): SpendCeilingDeps {
  return {
    readTodaySpendCents: async () => 0,
    addSpendCents: async () => {},
    ...over,
  };
}

beforeEach(() => {
  // Silence the warn-on-fail-open logs in the swallow tests.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("todayUtcDate", () => {
  it("returns YYYY-MM-DD in UTC, never local-tz", () => {
    // 23:30 UTC on 2026-05-22 = 16:30 PDT same day; either way the UTC date
    // string must be 2026-05-22.
    expect(todayUtcDate(new Date("2026-05-22T23:30:00Z"))).toBe("2026-05-22");
    // 00:10 UTC on 2026-05-23 = 17:10 PDT on 2026-05-22 — the JS Date is
    // already in UTC because of the Z, so this is just an explicit boundary.
    expect(todayUtcDate(new Date("2026-05-23T00:10:00Z"))).toBe("2026-05-23");
  });
});

describe("checkBudget", () => {
  it("returns ok when spend is well under the ceiling", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 100 }),
    );
    expect(out).toEqual({ kind: "ok", spentCents: 100, ceilingCents: 500 });
  });

  it("returns over_budget when spend equals the ceiling", async () => {
    // Boundary: the ceiling is hit, not exceeded. We block at >=, not >, so
    // the 501st cent never gets spent.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 500 }),
    );
    expect(out.kind).toBe("over_budget");
    if (out.kind !== "over_budget") throw new Error("expected over_budget");
    expect(out.spentCents).toBe(500);
    expect(out.ceilingCents).toBe(500);
  });

  it("returns over_budget when spend exceeds the ceiling", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 999 }),
    );
    expect(out.kind).toBe("over_budget");
  });

  it("treats a missing row as 0 spend (deps return 0)", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 0 }),
    );
    expect(out.kind).toBe("ok");
  });

  it("fails open when readTodaySpendCents throws (DB blip)", async () => {
    // A downed counter must not break user mapping. The route should still
    // get an ok response and let the AI call proceed.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const out = await checkBudget(
      KIND,
      deps({
        readTodaySpendCents: async () => {
          throw new Error("connection refused");
        },
      }),
    );
    expect(out).toEqual({ kind: "ok", spentCents: 0, ceilingCents: 500 });
  });

  it("falls back to 500¢ when the env var is unset", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 499 }),
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.ceilingCents).toBe(500);
  });

  it("falls back to 500¢ when the env var is non-numeric", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "not-a-number");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 0 }),
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.ceilingCents).toBe(500);
  });

  it("honors an override ceiling from env", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "2000");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 1500 }),
    );
    expect(out).toEqual({ kind: "ok", spentCents: 1500, ceilingCents: 2000 });
  });

  it("acts as a kill switch when ceiling=0", async () => {
    // Useful operator move: set ceiling to 0 to disable the AI route entirely
    // without redeploying. The very first call (spent=0) hits 0 >= 0 → blocked.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "0");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 0 }),
    );
    expect(out.kind).toBe("over_budget");
    if (out.kind !== "over_budget") throw new Error("expected over_budget");
    expect(out.spentCents).toBe(0);
    expect(out.ceilingCents).toBe(0);
  });

  it("rejects a negative ceiling env, falling back to 500¢", async () => {
    // Defensive — a negative ceiling would silently allow unbounded spend.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "-100");
    const out = await checkBudget(
      KIND,
      deps({ readTodaySpendCents: async () => 400 }),
    );
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.ceilingCents).toBe(500);
  });
});

describe("recordSpend", () => {
  it("calls addSpendCents with the kind + cents", async () => {
    const addSpendCents = vi.fn(async () => {});
    await recordSpend(KIND, 42, deps({ addSpendCents }));
    expect(addSpendCents).toHaveBeenCalledWith(KIND, 42);
  });

  it("is a no-op for zero or negative cents (don't even hit the DB)", async () => {
    const addSpendCents = vi.fn(async () => {});
    await recordSpend(KIND, 0, deps({ addSpendCents }));
    await recordSpend(KIND, -5, deps({ addSpendCents }));
    expect(addSpendCents).not.toHaveBeenCalled();
  });

  it("swallows addSpendCents errors so the user response is not blocked", async () => {
    // We've already paid the gateway; failing the user response on a
    // counter-write blip would be the wrong move.
    const addSpendCents = vi.fn(async () => {
      throw new Error("deadlock detected");
    });
    await expect(
      recordSpend(KIND, 1, deps({ addSpendCents })),
    ).resolves.toBeUndefined();
    expect(addSpendCents).toHaveBeenCalledOnce();
  });

  it("accumulates two sequential charges via the deps contract", async () => {
    // Sequential proxy for parallel-write atomicity: the production deps use
    // ON CONFLICT DO UPDATE so the row-level lock serializes; here we model
    // that behavior in the mock and assert the running total is correct.
    let total = 0;
    const addSpendCents = vi.fn(async (_k: string, c: number) => {
      total += c;
    });
    await recordSpend(KIND, 3, deps({ addSpendCents }));
    await recordSpend(KIND, 7, deps({ addSpendCents }));
    expect(total).toBe(10);
  });
});
