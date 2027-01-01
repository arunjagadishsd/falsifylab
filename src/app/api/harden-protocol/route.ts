import { hardenRequestSchema, type HardenedProtocolResponse, type Telemetry } from "@/lib/contracts";
import {
  contentHash,
  protocolCache,
  protocolInflight,
  withContentCache,
  type LiveResult,
} from "@/lib/gemini/cache";
import { requireGeminiApiKey } from "@/lib/gemini/client";
import {
  elapsedMs,
  parseRequestBody,
  readJsonBody,
  successResponse,
  toErrorResponse,
} from "@/lib/gemini/http";
import { isExactUntouchedPreset } from "@/lib/gemini/preset-match";
import { runReasoningCascade, type ReasoningAttempt } from "@/lib/gemini/reasoning";
import { attachSessionCookie, resolveRequestSession } from "@/lib/gemini/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Local intersection until the optional telemetry fields land in contracts.ts.
type ReasoningTelemetry = Telemetry & {
  thoughtTokens?: number | null;
  attempts?: ReasoningAttempt[];
};

interface HardenLiveResult extends LiveResult<HardenedProtocolResponse> {
  thoughtTokens: number | null;
  attempts: ReasoningAttempt[];
}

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
      compute: async (): Promise<HardenLiveResult> => {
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
          thoughtTokens: live.thoughtTokens,
          attempts: live.attempts,
        };
      },
    });

    const sharedResponse = outcome.cacheStatus === "hit" || outcome.cacheStatus === "shared";
    const liveOutcome = outcome.cacheStatus === "miss" || outcome.cacheStatus === "bypass";
    const liveResult = outcome.result as Partial<HardenLiveResult>;
    // Cache hits/shares retain only original cache provenance; per-attempt
    // latency/status telemetry is only reported for calls made by this request.
    const telemetry: ReasoningTelemetry = {
      modelId: outcome.result.modelId,
      latencyMs: elapsedMs(startedAt),
      cacheStatus: outcome.cacheStatus,
      outputTokens: outcome.result.outputTokens,
      interactionId: sharedResponse ? null : outcome.result.interactionId,
      ...(liveOutcome
        ? {
            thoughtTokens: liveResult.thoughtTokens ?? null,
            attempts: liveResult.attempts ?? [],
          }
        : {}),
    };
    return attachSessionCookie(successResponse(outcome.result.data, telemetry), session, request);
  } catch (error) {
    return attachSessionCookie(toErrorResponse(error), session, request);
  }
}
