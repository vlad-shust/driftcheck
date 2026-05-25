// src/lib/csv/suggest-mapping.ts
//
// Pure orchestration for the AI column-mapping endpoint. Mirrors presign.ts:
// the route handler stays thin, this owns input validation, the exact-match
// short-circuit, rate limiting, the AI call, and post-processing. Types are
// colocated here, as in presign.ts. The AI call is injected (deps.generate)
// so tests never touch the real gateway.

import { z } from "zod";
import {
  CANONICAL_FIELDS,
  REQUIRED_CANONICAL_FIELDS,
  isCanonicalField,
} from "./canonical-fields";
import { scrubSamples } from "./scrub-samples";
import type { TokenBucket } from "@/lib/rate-limit/token-bucket";
import { describeError } from "@/lib/errors/describe";
import {
  AI_SPEND_KIND_SUGGEST_MAPPING,
  checkBudget,
  recordSpend,
  type SpendCeilingDeps,
} from "@/lib/ai/spend-ceiling";
import { haiku45CallCents } from "@/lib/ai/pricing";
import { loggerSafe } from "@/lib/log/safe";

// ─── Input ────────────────────────────────────────────────────────────────

const HEADER_COUNT_MAX = 60;
const HEADER_LEN_MAX = 200;
const SAMPLE_ROWS_MAX = 4;
const CELL_LEN_MAX = 240;

export const SuggestMappingSchema = z.object({
  headers: z.array(z.string().max(HEADER_LEN_MAX)).min(1).max(HEADER_COUNT_MAX),
  samples: z
    .array(z.array(z.string().max(CELL_LEN_MAX)).max(HEADER_COUNT_MAX))
    .max(SAMPLE_ROWS_MAX),
});

export interface SuggestMappingInput {
  headers: string[];
  samples: string[][];
  ipAddress: string;
}

// ─── Model output ─────────────────────────────────────────────────────────

// `target_field` stays a free string here (not a z.enum of canonical names):
// one hallucinated field name should degrade to null in post-processing, not
// fail the whole generation. Structural malformation is still rejected.
export const ModelMappingSchema = z.object({
  mappings: z.array(
    z.object({
      source_header: z.string(),
      target_field: z.string().nullable(),
      confidence: z.number(),
      reason: z.string(),
    }),
  ),
});

export type ModelMapping = z.infer<typeof ModelMappingSchema>;

// ─── Outcome ──────────────────────────────────────────────────────────────

export interface MappingSuggestion {
  sourceHeader: string;
  /** Canonical field name, or null when no field fits. */
  targetField: string | null;
  confidence: number;
  reason: string;
}

export type SuggestMappingOutcome =
  | {
      kind: "ok";
      status: 200;
      suggestions: MappingSuggestion[];
      unmappedRequired: string[];
      /** False when the exact-match short-circuit answered without the AI. */
      aiUsed: boolean;
    }
  | { kind: "validation"; status: 422; detail: string }
  | { kind: "rate_limit"; status: 429; detail: string }
  | { kind: "not_configured"; status: 503; detail: string }
  /**
   * Daily global spend ceiling hit. Surfaces as a 503 so the UI's existing
   * status-based degrade-to-manual branch (intake-form.tsx fetch handler)
   * picks it up with zero changes; the distinct `kind` is for observability.
   */
  | { kind: "over_budget"; status: 503; detail: string }
  | { kind: "ai_error"; status: 502; detail: string };

/**
 * One AI gateway invocation, plus the usage we need to charge the spend
 * counter. Tests pass token counts of 0 when they don't care about cost.
 */
export interface SuggestMappingGenerateResult {
  model: ModelMapping;
  inputTokens: number;
  outputTokens: number;
}

export interface SuggestMappingDeps {
  rateLimit: TokenBucket;
  aiConfigured: boolean;
  generate: (args: {
    system: string;
    prompt: string;
  }) => Promise<SuggestMappingGenerateResult>;
  spendCeiling: SpendCeilingDeps;
}

// ─── Orchestration ────────────────────────────────────────────────────────

export async function processSuggestMapping(
  input: SuggestMappingInput,
  deps: SuggestMappingDeps,
): Promise<SuggestMappingOutcome> {
  const parsed = SuggestMappingSchema.safeParse({
    headers: input.headers,
    samples: input.samples,
  });
  if (!parsed.success) {
    return {
      kind: "validation",
      status: 422,
      detail: parsed.error.issues[0]?.message ?? "invalid input",
    };
  }
  const headers = parsed.data.headers.map((h) => h.trim());

  // A perfectly-canonical CSV needs no AI call — answer for free. Runs before
  // the not-configured / rate-limit gates: it has zero AI cost.
  const identity = tryIdentityMapping(headers);
  if (identity) {
    return {
      kind: "ok",
      status: 200,
      suggestions: identity,
      unmappedRequired: [],
      aiUsed: false,
    };
  }

  if (!deps.aiConfigured) {
    return {
      kind: "not_configured",
      status: 503,
      detail: "AI column mapping is not configured.",
    };
  }

  if (!deps.rateLimit.tryConsume(input.ipAddress)) {
    return {
      kind: "rate_limit",
      status: 429,
      detail: "Too many mapping requests. Try again in a few minutes.",
    };
  }

  // Global daily spend ceiling — checked after the per-IP burst limit so a
  // single legitimate user with a hot bucket fails on rate_limit first
  // (sharper error message). Fails open on counter outage; see
  // src/lib/ai/spend-ceiling.ts.
  const budget = await checkBudget(
    AI_SPEND_KIND_SUGGEST_MAPPING,
    deps.spendCeiling,
  );
  if (budget.kind === "over_budget") {
    // eslint-disable-next-line no-console
    console.warn(
      "[suggest-mapping] daily AI-spend ceiling hit; degrading to manual",
      loggerSafe({
        kind: AI_SPEND_KIND_SUGGEST_MAPPING,
        spentCents: budget.spentCents,
        ceilingCents: budget.ceilingCents,
      }),
    );
    return {
      kind: "over_budget",
      status: 503,
      detail: "AI column mapping is temporarily unavailable.",
    };
  }

  const scrubbed = scrubSamples(parsed.data.samples);

  let generated: SuggestMappingGenerateResult;
  try {
    generated = await deps.generate({
      system: MAPPING_SYSTEM_PROMPT,
      prompt: buildMappingPrompt(headers, scrubbed),
    });
  } catch (err) {
    // Log the real error server-side; return a generic detail so AI SDK /
    // gateway internals never reach the browser.
    // eslint-disable-next-line no-console
    console.warn("[suggest-mapping] AI call failed:", describeError(err));
    return {
      kind: "ai_error",
      status: 502,
      detail: "The mapping service is temporarily unavailable.",
    };
  }

  // Charge the spend counter post-call from the actual reported usage.
  // recordSpend swallows errors — by here the money is spent regardless.
  const callCents = haiku45CallCents(
    generated.inputTokens,
    generated.outputTokens,
  );
  await recordSpend(
    AI_SPEND_KIND_SUGGEST_MAPPING,
    callCents,
    deps.spendCeiling,
  );

  const suggestions = reconcile(headers, generated.model);
  const unmappedRequired = REQUIRED_CANONICAL_FIELDS.filter(
    (field) => !suggestions.some((s) => s.targetField === field),
  );

  return {
    kind: "ok",
    status: 200,
    suggestions,
    unmappedRequired,
    aiUsed: true,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/**
 * When every required canonical field is already present as a header, build
 * an identity mapping with no AI call. Returns null when a required field is
 * missing — that case needs the model.
 */
function tryIdentityMapping(headers: string[]): MappingSuggestion[] | null {
  const lowered = headers.map((h) => h.toLowerCase());
  const allRequiredPresent = REQUIRED_CANONICAL_FIELDS.every((f) =>
    lowered.includes(f),
  );
  if (!allRequiredPresent) return null;

  const claimed = new Set<string>();
  return headers.map((header, i): MappingSuggestion => {
    const lc = lowered[i] ?? "";
    if (isCanonicalField(lc) && !claimed.has(lc)) {
      claimed.add(lc);
      return {
        sourceHeader: header,
        targetField: lc,
        confidence: 1,
        reason: "Exact header match.",
      };
    }
    return {
      sourceHeader: header,
      targetField: null,
      confidence: 0,
      reason: isCanonicalField(lc)
        ? "Duplicate of another column."
        : "No canonical field matches.",
    };
  });
}

/**
 * Turn raw model output into header-aligned suggestions: coerce unknown
 * target fields to null, clamp confidence, and enforce at most one source
 * column per canonical field (highest confidence wins).
 */
function reconcile(headers: string[], model: ModelMapping): MappingSuggestion[] {
  const byHeader = new Map<string, ModelMapping["mappings"][number]>();
  for (const m of model.mappings) {
    if (!byHeader.has(m.source_header)) byHeader.set(m.source_header, m);
  }

  const suggestions = headers.map((header): MappingSuggestion => {
    const m = byHeader.get(header);
    if (!m) {
      return {
        sourceHeader: header,
        targetField: null,
        confidence: 0,
        reason: "No suggestion returned for this column.",
      };
    }
    const target =
      m.target_field !== null && isCanonicalField(m.target_field)
        ? m.target_field
        : null;
    return {
      sourceHeader: header,
      targetField: target,
      confidence: clamp01(m.confidence),
      reason: m.reason,
    };
  });

  // Highest-confidence column keeps a contested canonical field; the rest
  // are demoted to null so the same field is never mapped twice.
  const claimed = new Set<string>();
  for (const s of [...suggestions].sort((a, b) => b.confidence - a.confidence)) {
    if (s.targetField === null) continue;
    if (claimed.has(s.targetField)) {
      s.targetField = null;
      s.confidence = 0;
      s.reason = `${s.reason} (dropped — another column maps here)`;
    } else {
      claimed.add(s.targetField);
    }
  }

  return suggestions;
}

const MAPPING_SYSTEM_PROMPT = [
  "You map columns from a SaaS founder's customer/subscription CSV export to",
  "Driftcheck's canonical schema. For every source column you are given,",
  "choose the canonical field it best corresponds to, or null if none fits.",
  "",
  "Canonical fields:",
  ...CANONICAL_FIELDS.map(
    (f) =>
      `- ${f.name} (${f.required ? "REQUIRED" : "optional"}): ${f.description}`,
  ),
  "",
  "Rules:",
  "- Each canonical field may be used at most once. If two columns look like",
  "  the same field, map the weaker one to null.",
  "- Use null when no canonical field is a good fit — never force a match.",
  "- confidence is a number from 0 to 1 — how sure you are of the mapping.",
  "- Sample values are PII-scrubbed (***@***.tld, cus_***, [redacted]); read",
  "  them only as shape and type hints.",
  "- Return exactly one mapping object per source column, copying the column",
  "  header verbatim into source_header.",
].join("\n");

function buildMappingPrompt(
  headers: string[],
  samples: string[][],
): string {
  const lines = headers.map((header, i) => {
    const values = samples
      .map((row) => row[i] ?? "")
      .filter((v) => v !== "");
    const preview = values.length > 0 ? values.join(", ") : "(no sample values)";
    return `${i + 1}. "${header}" — ${preview}`;
  });
  return [
    "Map these columns. Return exactly one mapping per column.",
    "",
    "Columns (header — sample values):",
    ...lines,
  ].join("\n");
}
