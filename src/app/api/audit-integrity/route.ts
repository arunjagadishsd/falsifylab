import { auditRequestSchema, type Telemetry } from "@/lib/contracts";
import { runDecisionAudit } from "@/lib/gemini/audit";
import { auditCache, auditInflight, contentHash, withContentCache } from "@/lib/gemini/cache";
import { requireGeminiApiKey } from "@/lib/gemini/client";
import { DECISION_MODEL_ID } from "@/lib/gemini/config";
import {
  elapsedMs,
  parseRequestBody,
  readJsonBody,
  successResponse,
  toErrorResponse,
} from "@/lib/gemini/http";
import { isExactUntouchedPreset } from "@/lib/gemini/preset-match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  try {
    const apiKey = requireGeminiApiKey();
    const raw = await readJsonBody(request);
    const parsed = parseRequestBody(auditRequestSchema, raw, "Audit request");
    const untouched = isExactUntouchedPreset(parsed);
    const cacheKey = untouched ? contentHash("audit:v1", parsed) : undefined;

    const outcome = await withContentCache({
      cacheable: untouched,
      cacheKey,
      cache: auditCache,
      inflight: auditInflight,
      compute: async () => {
        const live = await runDecisionAudit(parsed, apiKey);
        return {
          data: live.result,
          modelId: DECISION_MODEL_ID,
          outputTokens: live.outputTokens,
          interactionId: null,
        };
      },
    });

    const telemetry: Telemetry = {
      modelId: outcome.result.modelId,
      latencyMs: elapsedMs(startedAt),
      cacheStatus: outcome.cacheStatus,
      outputTokens: outcome.result.outputTokens,
      interactionId: null,
    };
    return successResponse(outcome.result.data, telemetry);
  } catch (error) {
    return toErrorResponse(error);
  }
}
