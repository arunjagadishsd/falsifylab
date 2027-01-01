import { hardenRequestSchema, type Telemetry } from "@/lib/contracts";
import { contentHash, protocolCache, protocolInflight, withContentCache } from "@/lib/gemini/cache";
import { requireGeminiApiKey } from "@/lib/gemini/client";
import {
  elapsedMs,
  parseRequestBody,
  readJsonBody,
  successResponse,
  toErrorResponse,
} from "@/lib/gemini/http";
import { isExactUntouchedPreset } from "@/lib/gemini/preset-match";
import { runReasoningCascade } from "@/lib/gemini/reasoning";
import { attachSessionCookie, resolveRequestSession } from "@/lib/gemini/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const session = resolveRequestSession(request);
  try {
    const apiKey = requireGeminiApiKey();
    const raw = await readJsonBody(request);
    const parsed = parseRequestBody(hardenRequestSchema, raw, "Hardening request");

    const hasContinuationFields =
      parsed.previousInteractionId !== undefined || parsed.previousModel !== undefined;
    const untouched = !hasContinuationFields && isExactUntouchedPreset(parsed);
    const cacheKey = untouched ? contentHash("harden:v1", parsed) : undefined;

    const outcome = await withContentCache({
      cacheable: untouched,
      cacheKey,
      cache: protocolCache,
      inflight: protocolInflight,
      compute: async () => {
        const continuation =
          parsed.previousInteractionId && parsed.previousModel
            ? {
                previousInteractionId: parsed.previousInteractionId,
                previousModel: parsed.previousModel,
              }
            : undefined;
        const live = await runReasoningCascade(
          { kind: "harden", request: parsed },
          apiKey,
          session.sessionId,
          continuation,
        );
        return {
          data: live.data,
          modelId: live.modelId,
          outputTokens: live.outputTokens,
          interactionId: live.interactionId,
        };
      },
    });

    const sharedResponse = outcome.cacheStatus === "hit" || outcome.cacheStatus === "shared";
    const telemetry: Telemetry = {
      modelId: outcome.result.modelId,
      latencyMs: elapsedMs(startedAt),
      cacheStatus: outcome.cacheStatus,
      outputTokens: outcome.result.outputTokens,
      interactionId: sharedResponse ? null : outcome.result.interactionId,
    };
    return attachSessionCookie(successResponse(outcome.result.data, telemetry), session, request);
  } catch (error) {
    return attachSessionCookie(toErrorResponse(error), session, request);
  }
}
