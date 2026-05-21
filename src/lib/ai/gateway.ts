// src/lib/ai/gateway.ts
//
// Thin Vercel AI Gateway wrapper. Reads AI_GATEWAY_API_KEY directly from the
// environment — NOT via env.ts — so a missing key degrades gracefully: callers
// check isAiGatewayConfigured() and fall back to manual mapping rather than
// 500ing. Mirrors the optional-key gating in resend-client.ts.

import { generateObject } from "ai";
import type { z } from "zod";

/** Haiku is fast + cheap; column mapping is a light classification task. */
const MAPPING_MODEL = "anthropic/claude-haiku-4-5";

/** Hard ceiling on one gateway call so a hung request can't wedge the route.
 *  The UI targets sub-3s; 15s is the give-up point. */
const CALL_TIMEOUT_MS = 15_000;

export function isAiGatewayConfigured(): boolean {
  return (process.env["AI_GATEWAY_API_KEY"] ?? "").length > 0;
}

export interface GenerateStructuredArgs<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
}

export interface GenerateStructuredResult<T> {
  object: T;
  /** Token counts when the gateway reports them — used for cost logging. */
  inputTokens: number | undefined;
  outputTokens: number | undefined;
}

/**
 * Run one structured-output generation through the AI Gateway. Throws on
 * transport failure, timeout, or output the schema cannot validate — callers
 * are expected to map that to a 502.
 */
export async function generateStructured<T>(
  args: GenerateStructuredArgs<T>,
): Promise<GenerateStructuredResult<T>> {
  const result = await generateObject({
    model: MAPPING_MODEL,
    schema: args.schema,
    system: args.system,
    prompt: args.prompt,
    temperature: 0,
    abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  // Cost visibility — each call is metered input/output tokens.
  // eslint-disable-next-line no-console
  console.log("[ai-gateway] column-mapping call", {
    model: MAPPING_MODEL,
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
  });
  return {
    object: result.object,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
  };
}
