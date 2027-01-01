import { compileRequestSchema, type Telemetry } from "@/lib/contracts";
import { requireGeminiApiKey } from "@/lib/gemini/client";
import {
  elapsedMs,
  parseRequestBody,
  readJsonBody,
  successResponse,
  toErrorResponse,
} from "@/lib/gemini/http";
import { runReasoningCascade } from "@/lib/gemini/reasoning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  try {
    const apiKey = requireGeminiApiKey();
    const raw = await readJsonBody(request);
    const parsed = parseRequestBody(compileRequestSchema, raw, "Compile request");

    const live = await runReasoningCascade({ kind: "compile", request: parsed }, apiKey);
    const telemetry: Telemetry = {
      modelId: live.modelId,
      latencyMs: elapsedMs(startedAt),
      cacheStatus: "bypass",
      outputTokens: live.outputTokens,
      interactionId: null,
    };
    return successResponse(live.data, telemetry);
  } catch (error) {
    return toErrorResponse(error);
  }
}
