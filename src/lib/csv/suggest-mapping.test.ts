// src/lib/csv/suggest-mapping.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANONICAL_FIELD_NAMES,
  REQUIRED_CANONICAL_FIELDS,
} from "./canonical-fields";
import { OPTIONAL_FIELDS, REQUIRED_FIELDS } from "./parser";
import {
  processSuggestMapping,
  type ModelMapping,
  type SuggestMappingDeps,
  type SuggestMappingGenerateResult,
} from "./suggest-mapping";
import type { TokenBucket } from "@/lib/rate-limit/token-bucket";
import type { SpendCeilingDeps } from "@/lib/ai/spend-ceiling";

const allowBucket: TokenBucket = {
  tryConsume: () => true,
  peek: () => 1,
  reset: () => {},
};
const denyBucket: TokenBucket = {
  tryConsume: () => false,
  peek: () => 0,
  reset: () => {},
};

function model(mappings: ModelMapping["mappings"]): ModelMapping {
  return { mappings };
}

/** Default no-cost generate result for tests that don't care about charging. */
function freeResult(
  mappings: ModelMapping["mappings"] = [],
): SuggestMappingGenerateResult {
  return { model: model(mappings), inputTokens: 0, outputTokens: 0 };
}

function spendDeps(over: Partial<SpendCeilingDeps> = {}): SpendCeilingDeps {
  return {
    readTodaySpendCents: async () => 0,
    addSpendCents: async () => {},
    ...over,
  };
}

function deps(over: Partial<SuggestMappingDeps> = {}): SuggestMappingDeps {
  return {
    rateLimit: allowBucket,
    aiConfigured: true,
    generate: async () => freeResult(),
    spendCeiling: spendDeps(),
    ...over,
  };
}

beforeEach(() => {
  // Silence the [suggest-mapping] warn lines from over_budget / ai_error tests.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const IP = "203.0.113.7";

describe("processSuggestMapping — drift guard", () => {
  it("pins canonical field names against parser.ts", () => {
    expect(CANONICAL_FIELD_NAMES).toEqual([
      "external_customer_id",
      "email",
      "plan_code",
      "status",
      "current_period_end",
      "created_at",
      "is_trial",
      "mrr_cents",
      "cancellation_reason",
      "is_payment_failed",
    ]);
    expect(REQUIRED_CANONICAL_FIELDS).toEqual([
      "external_customer_id",
      "email",
      "plan_code",
      "status",
    ]);
  });

  it("stays in sync with parser.ts REQUIRED_FIELDS / OPTIONAL_FIELDS", () => {
    // The real cross-file guard: if parser.ts adds/renames a field but
    // canonical-fields.ts doesn't (or vice versa), this fails.
    expect(REQUIRED_CANONICAL_FIELDS).toEqual([...REQUIRED_FIELDS]);
    expect(CANONICAL_FIELD_NAMES).toEqual([
      ...REQUIRED_FIELDS,
      ...OPTIONAL_FIELDS,
    ]);
  });
});

describe("processSuggestMapping — short-circuit", () => {
  it("answers an exact-canonical CSV without calling the AI", async () => {
    const generate = vi.fn(async () => freeResult());
    const out = await processSuggestMapping(
      {
        headers: ["External_Customer_ID", "Email", "Plan_Code", "Status"],
        samples: [],
        ipAddress: IP,
      },
      // aiConfigured:false proves the short-circuit beats the config gate.
      deps({ generate, aiConfigured: false }),
    );

    expect(generate).not.toHaveBeenCalled();
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.aiUsed).toBe(false);
    expect(out.unmappedRequired).toEqual([]);
    expect(out.suggestions.map((s) => s.targetField)).toEqual([
      "external_customer_id",
      "email",
      "plan_code",
      "status",
    ]);
  });
});

describe("processSuggestMapping — AI path", () => {
  it("maps synonym headers via the model", async () => {
    const generate = vi.fn(async () =>
      freeResult([
        { source_header: "customer_id", target_field: "external_customer_id", confidence: 0.9, reason: "id-shaped" },
        { source_header: "user_email", target_field: "email", confidence: 0.97, reason: "email-shaped" },
        { source_header: "plan", target_field: "plan_code", confidence: 0.8, reason: "tier name" },
        { source_header: "sub_state", target_field: "status", confidence: 0.85, reason: "status" },
      ]),
    );
    const out = await processSuggestMapping(
      {
        headers: ["customer_id", "user_email", "plan", "sub_state"],
        samples: [],
        ipAddress: IP,
      },
      deps({ generate }),
    );

    expect(generate).toHaveBeenCalledOnce();
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.aiUsed).toBe(true);
    expect(out.unmappedRequired).toEqual([]);
    expect(out.suggestions.map((s) => s.targetField)).toEqual([
      "external_customer_id",
      "email",
      "plan_code",
      "status",
    ]);
  });

  it("coerces an unknown target field to null", async () => {
    const out = await processSuggestMapping(
      { headers: ["weird"], samples: [], ipAddress: IP },
      deps({
        generate: async () =>
          freeResult([
            { source_header: "weird", target_field: "made_up_field", confidence: 0.7, reason: "?" },
          ]),
      }),
    );
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.suggestions[0]?.targetField).toBeNull();
  });

  it("drops the lower-confidence column when two map to one field", async () => {
    const out = await processSuggestMapping(
      { headers: ["email_a", "email_b"], samples: [], ipAddress: IP },
      deps({
        generate: async () =>
          freeResult([
            { source_header: "email_a", target_field: "email", confidence: 0.9, reason: "primary" },
            { source_header: "email_b", target_field: "email", confidence: 0.6, reason: "secondary" },
          ]),
      }),
    );
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.suggestions[0]?.targetField).toBe("email");
    expect(out.suggestions[1]?.targetField).toBeNull();
  });

  it("fills a header the model omitted with a null suggestion", async () => {
    const out = await processSuggestMapping(
      { headers: ["a", "b"], samples: [], ipAddress: IP },
      deps({
        generate: async () =>
          freeResult([
            { source_header: "a", target_field: "email", confidence: 0.8, reason: "x" },
          ]),
      }),
    );
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.suggestions).toHaveLength(2);
    expect(out.suggestions[1]?.targetField).toBeNull();
    expect(out.suggestions[1]?.reason).toMatch(/no suggestion/i);
  });

  it("reports required fields the model left unmapped", async () => {
    const out = await processSuggestMapping(
      { headers: ["c1", "c2", "c3"], samples: [], ipAddress: IP },
      deps({
        generate: async () =>
          freeResult([
            { source_header: "c1", target_field: "email", confidence: 0.9, reason: "x" },
            { source_header: "c2", target_field: "plan_code", confidence: 0.9, reason: "x" },
            { source_header: "c3", target_field: "status", confidence: 0.9, reason: "x" },
          ]),
      }),
    );
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.unmappedRequired).toEqual(["external_customer_id"]);
  });

  it("clamps out-of-range confidence into [0,1]", async () => {
    const out = await processSuggestMapping(
      { headers: ["h"], samples: [], ipAddress: IP },
      deps({
        generate: async () =>
          freeResult([
            { source_header: "h", target_field: "email", confidence: 1.8, reason: "x" },
          ]),
      }),
    );
    if (out.kind !== "ok") throw new Error("expected ok");
    expect(out.suggestions[0]?.confidence).toBe(1);
  });

  it("scrubs sample values before they reach the model", async () => {
    let seenPrompt = "";
    await processSuggestMapping(
      {
        headers: ["email", "plan", "id", "state"],
        samples: [["real.person@gmail.com", "pro", "cus_LIVE123abc", "active"]],
        ipAddress: IP,
      },
      deps({
        generate: async (args) => {
          seenPrompt = args.prompt;
          return freeResult();
        },
      }),
    );
    expect(seenPrompt).toContain("***@***.com");
    expect(seenPrompt).not.toContain("real.person@gmail.com");
    expect(seenPrompt).toContain("cus_***");
  });
});

describe("processSuggestMapping — failure modes", () => {
  it("returns 429 when the rate limit is exhausted", async () => {
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({ rateLimit: denyBucket }),
    );
    expect(out).toMatchObject({ kind: "rate_limit", status: 429 });
  });

  it("returns 503 when the AI gateway is not configured", async () => {
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({ aiConfigured: false }),
    );
    expect(out).toMatchObject({ kind: "not_configured", status: 503 });
  });

  it("returns 502 when the model call throws", async () => {
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({
        generate: async () => {
          throw new Error("gateway boom");
        },
      }),
    );
    expect(out).toMatchObject({ kind: "ai_error", status: 502 });
    // The raw error must not reach the client — generic detail only.
    if (out.kind === "ai_error") {
      expect(out.detail).not.toContain("gateway boom");
      expect(out.detail).toMatch(/temporarily unavailable/i);
    }
  });

  it("returns 422 for empty headers", async () => {
    const out = await processSuggestMapping(
      { headers: [], samples: [], ipAddress: IP },
      deps(),
    );
    expect(out).toMatchObject({ kind: "validation", status: 422 });
  });

  it("returns 422 when there are too many headers", async () => {
    const out = await processSuggestMapping(
      {
        headers: Array.from({ length: 61 }, (_, i) => `col_${i}`),
        samples: [],
        ipAddress: IP,
      },
      deps(),
    );
    expect(out).toMatchObject({ kind: "validation", status: 422 });
  });
});

describe("processSuggestMapping — spend ceiling", () => {
  it("returns over_budget (503) and never calls generate when daily ceiling is hit", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const generate = vi.fn(async () => freeResult());
    const addSpendCents = vi.fn(async () => {});
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({
        generate,
        spendCeiling: spendDeps({
          readTodaySpendCents: async () => 500,
          addSpendCents,
        }),
      }),
    );
    expect(out).toMatchObject({ kind: "over_budget", status: 503 });
    expect(generate).not.toHaveBeenCalled();
    expect(addSpendCents).not.toHaveBeenCalled();
  });

  it("records post-call spend computed from reported token usage", async () => {
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const addSpendCents = vi.fn(async () => {});
    const out = await processSuggestMapping(
      { headers: ["a"], samples: [], ipAddress: IP },
      deps({
        // 100K input + 100K output = $0.10 + $0.50 = 60¢
        generate: async () => ({
          model: model([
            { source_header: "a", target_field: "email", confidence: 0.9, reason: "x" },
          ]),
          inputTokens: 100_000,
          outputTokens: 100_000,
        }),
        spendCeiling: spendDeps({ addSpendCents }),
      }),
    );
    expect(out.kind).toBe("ok");
    expect(addSpendCents).toHaveBeenCalledOnce();
    expect(addSpendCents).toHaveBeenCalledWith("suggest_mapping", 60);
  });

  it("fails open when the counter read throws (DB blip)", async () => {
    // A downed counter must not block legitimate users. The AI call still
    // runs, the result still returns ok.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const generate = vi.fn(async () => freeResult());
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({
        generate,
        spendCeiling: spendDeps({
          readTodaySpendCents: async () => {
            throw new Error("connection refused");
          },
        }),
      }),
    );
    expect(out.kind).toBe("ok");
    expect(generate).toHaveBeenCalledOnce();
  });

  it("rate_limit gate fires before the spend ceiling (sharper error message)", async () => {
    // A legit user hitting their own bucket should see "too many requests"
    // — not the generic "AI is unavailable" we surface for the global cap.
    vi.stubEnv("AI_SPEND_CEILING_CENTS_DAILY", "500");
    const readTodaySpendCents = vi.fn(async () => 999); // over budget too
    const out = await processSuggestMapping(
      { headers: ["x1", "x2"], samples: [], ipAddress: IP },
      deps({
        rateLimit: denyBucket,
        spendCeiling: spendDeps({ readTodaySpendCents }),
      }),
    );
    expect(out).toMatchObject({ kind: "rate_limit", status: 429 });
    // The ceiling was never consulted — order matters for the UX hierarchy.
    expect(readTodaySpendCents).not.toHaveBeenCalled();
  });
});
