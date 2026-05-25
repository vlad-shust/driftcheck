// src/app/api/intake/suggest-mapping/route.ts
//
// Thin handler for the AI column-mapping step. The browser sends the probed
// headers + (PII-scrubbed) sample rows; this returns a suggested mapping to
// Driftcheck's canonical schema. All real work — validation, short-circuit,
// rate limit, AI call, post-processing — lives in processSuggestMapping.

import { NextRequest } from "next/server";
import { generateStructured, isAiGatewayConfigured } from "@/lib/ai/gateway";
import {
  ModelMappingSchema,
  processSuggestMapping,
} from "@/lib/csv/suggest-mapping";
import { getClientIp } from "@/lib/http/client-ip";
import { SUGGEST_MAPPING_BUCKET } from "@/lib/rate-limit/token-bucket";
import { defaultSpendCeilingDeps } from "@/lib/ai/spend-ceiling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
}

function asStringGrid(value: unknown): string[][] {
  return Array.isArray(value) ? value.map(asStringArray) : [];
}

export async function POST(req: NextRequest): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch (err) {
    return Response.json(
      { error: { code: "bad_form", detail: String(err) } },
      { status: 400 },
    );
  }

  const input = body as { headers?: unknown; samples?: unknown };

  const outcome = await processSuggestMapping(
    {
      headers: asStringArray(input.headers),
      samples: asStringGrid(input.samples),
      ipAddress: getClientIp(req),
    },
    {
      rateLimit: SUGGEST_MAPPING_BUCKET,
      aiConfigured: isAiGatewayConfigured(),
      generate: async (args) => {
        const result = await generateStructured({
          system: args.system,
          prompt: args.prompt,
          schema: ModelMappingSchema,
        });
        return {
          model: result.object,
          inputTokens: result.inputTokens ?? 0,
          outputTokens: result.outputTokens ?? 0,
        };
      },
      spendCeiling: defaultSpendCeilingDeps(),
    },
  );

  if (outcome.kind === "ok") {
    return Response.json(
      {
        ok: true,
        suggestions: outcome.suggestions,
        unmappedRequired: outcome.unmappedRequired,
        aiUsed: outcome.aiUsed,
      },
      { status: 200 },
    );
  }

  return Response.json(
    { error: { code: outcome.kind, detail: outcome.detail } },
    { status: outcome.status },
  );
}
