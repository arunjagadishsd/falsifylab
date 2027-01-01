import type { HardenedProtocolResponse } from "../contracts";
import { createGeminiClient, createSdkAttempt } from "./client";
import {
  CASCADE_DEADLINE_MS,
  INTERACTION_CALL_TIMEOUT_MS,
  MAX_OVERLOAD_RETRIES,
  GEMINI_OUTPUT_BUDGET,
  GEMMA_OUTPUT_BUDGET,
  REASONING_SYSTEM_INSTRUCTION,
  REASONING_TIERS,
  type ReasoningThinkingLevel,
  type ReasoningTier,
} from "./config";
import { registerStoredInteraction, resolveStoredContinuation } from "./continuation";
import {
  ApiFailure,
  getErrorStatus,
  isAuthError,
  isClearUnsupportedModelError,
  isRetryableOverload,
  jitteredBackoffMs,
  sleep,
  toOutputTokens,
} from "./errors";
import {
  buildReasoningInput,
  extractValidatedProtocol,
  hardenedProtocolJsonSchema,
  type ReasoningJob,
} from "./protocol";

interface InteractionTurnLike {
  id?: unknown;
  output_text?: unknown;
  usage?:
    | {
        total_output_tokens?: unknown;
        total_thought_tokens?: unknown;
      }
    | undefined;
}

export interface ReasoningContinuation {
  previousInteractionId: string;
  previousModel: string;
}

export type ReasoningAttemptOutcome =
  | "success"
  | "timeout"
  | "overload"
  | "invalid"
  | "error";

export interface ReasoningAttempt {
  modelId: string;
  latencyMs: number;
  outcome: ReasoningAttemptOutcome;
  status?: number;
}

export interface ReasoningSuccess {
  data: HardenedProtocolResponse;
  modelId: string;
  outputTokens: number | null;
  thoughtTokens: number | null;
  attempts: ReasoningAttempt[];
  interactionId: string | null;
}

type TierFailure = "overloaded" | "unsupported" | "error";

function elapsedSince(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  if (record.name === "TimeoutError" || record.name === "AbortError") return true;
  if (typeof record.message === "string" && /timed?\s*out|timeout/i.test(record.message)) {
    return true;
  }
  const status = getErrorStatus(error);
  return status === 408 || status === 504;
}

function failureOutcome(error: unknown): ReasoningAttemptOutcome {
  if (isRetryableOverload(error)) return "overload";
  if (isTimeoutError(error)) return "timeout";
  return "error";
}

/**
 * Preserve the default fast tier order, except when a hardening turn carries a
 * browser-bound stored interaction for a fallback tier. In that case, retry
 * that same tier first so its stored interaction can be continued without
 * repeating slower upstream fallbacks. Invalid or unbound IDs never reorder.
 */
function orderedReasoningTiers(
  jobKind: ReasoningJob["kind"],
  continuation: ReasoningContinuation | undefined,
  sessionId: string,
): readonly ReasoningTier[] {
  if (jobKind !== "harden" || !continuation || !sessionId) return REASONING_TIERS;
  const index = REASONING_TIERS.findIndex(
    (tier) => tier.store && tier.id === continuation.previousModel,
  );
  if (index <= 0) return REASONING_TIERS;
  const previousTier = REASONING_TIERS[index];
  const bound = resolveStoredContinuation(
    continuation.previousInteractionId,
    continuation.previousModel,
    previousTier.id,
    previousTier.store,
    sessionId,
  );
  if (!bound) return REASONING_TIERS;
  return [previousTier, ...REASONING_TIERS.filter((tier) => tier.id !== previousTier.id)];
}

function buildInteractionParams(
  tier: ReasoningTier,
  storeEnabled: boolean,
  input: string,
  continuationId: string | null,
) {
  const generationConfig: {
    max_output_tokens: number;
    thinking_level?: ReasoningThinkingLevel;
  } = {
    // Interactions counts thought and visible output together against this budget.
    max_output_tokens: tier.hostedGemma ? GEMMA_OUTPUT_BUDGET : GEMINI_OUTPUT_BUDGET,
  };
  if (!tier.hostedGemma && tier.thinkingLevel) {
    generationConfig.thinking_level = tier.thinkingLevel;
  }

  return {
    model: tier.id,
    input,
    store: storeEnabled,
    system_instruction: REASONING_SYSTEM_INSTRUCTION,
    response_format: {
      type: "text" as const,
      mime_type: "application/json",
      schema: hardenedProtocolJsonSchema,
    },
    generation_config: generationConfig,
    ...(storeEnabled && continuationId
      ? { previous_interaction_id: continuationId }
      : {}),
  };
}

function cascadeFailureMessage(failures: TierFailure[]): string {
  const hasOverloaded = failures.includes("overloaded");
  const hasUnsupported = failures.includes("unsupported");
  if (hasOverloaded && failures.every((reason) => reason === "overloaded" || reason === "unsupported")) {
    return "All approved reasoning models are currently rate-limited or unavailable. Wait a few seconds and retry.";
  }
  if (hasUnsupported && !hasOverloaded) {
    return "No approved reasoning model is available for this request. Verify model access for the configured API key and retry.";
  }
  if (hasOverloaded) {
    return "Approved reasoning models are rate-limited or temporarily unavailable. Wait a few seconds and retry.";
  }
  return "The reasoning service is temporarily unavailable across approved models. Please retry shortly.";
}

function deadlineFailure(): ApiFailure {
  return new ApiFailure(
    "unavailable",
    "The reasoning request exceeded the server time budget across approved models. Please retry.",
    503,
  );
}

export async function runReasoningCascade(
  job: ReasoningJob,
  apiKey: string,
  sessionId = "",
  continuation?: ReasoningContinuation,
): Promise<ReasoningSuccess> {
  const client = createGeminiClient(apiKey);
  const failures: TierFailure[] = [];
  const attempts: ReasoningAttempt[] = [];
  const deadline = Date.now() + CASCADE_DEADLINE_MS;
  const tiers = orderedReasoningTiers(job.kind, continuation, sessionId);

  for (const tier of tiers) {
    if (Date.now() >= deadline) throw deadlineFailure();

    const storeEnabled = job.kind === "harden" ? tier.store : false;
    const continuationId =
      storeEnabled && continuation
        ? resolveStoredContinuation(
            continuation.previousInteractionId,
            continuation.previousModel,
            tier.id,
            storeEnabled,
            sessionId,
          )
        : null;

    let quotaRetries = 0;
    let validationAttempts = 0;
    let validationError: string | undefined;
    let tierFailure: TierFailure | null = null;
    let authFailed = false;
    let lastAttemptLatencyMs = 0;

    while (true) {
      if (Date.now() >= deadline) throw deadlineFailure();

      const input = buildReasoningInput(job, tier.hostedGemma, validationError);
      let turn: InteractionTurnLike | null = null;

      while (true) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw deadlineFailure();
        const attemptTimeout = Math.min(INTERACTION_CALL_TIMEOUT_MS, remaining);
        const attempt = createSdkAttempt(attemptTimeout);
        const attemptStartedAt = performance.now();
        let response: InteractionTurnLike | null = null;
        let callError: unknown = null;

        try {
          const result = await attempt.run(
            client.interactions.create(
              buildInteractionParams(tier, storeEnabled, input, continuationId),
              attempt.options,
            ),
          );
          response = result as unknown as InteractionTurnLike;
        } catch (error) {
          callError = error;
        } finally {
          attempt.clear();
        }
        lastAttemptLatencyMs = elapsedSince(attemptStartedAt);

        if (response !== null) {
          turn = response;
          break;
        }

        const status = getErrorStatus(callError);
        attempts.push({
          modelId: tier.id,
          latencyMs: lastAttemptLatencyMs,
          outcome: failureOutcome(callError),
          ...(status !== null ? { status } : {}),
        });

        if (isRetryableOverload(callError)) {
          if (quotaRetries < MAX_OVERLOAD_RETRIES) {
            quotaRetries += 1;
            const delay = jitteredBackoffMs(quotaRetries);
            if (Date.now() + delay >= deadline) throw deadlineFailure();
            await sleep(delay);
            continue;
          }
          tierFailure = "overloaded";
          break;
        }
        if (isAuthError(callError)) {
          authFailed = true;
          break;
        }
        if (isClearUnsupportedModelError(callError)) {
          tierFailure = "unsupported";
          break;
        }
        tierFailure = "error";
        break;
      }

      if (authFailed) {
        throw new ApiFailure(
          "unavailable",
          "Gemini API authentication failed. Check the server GEMINI_API_KEY configuration.",
          503,
        );
      }
      if (tierFailure !== null) {
        failures.push(tierFailure);
        break;
      }
      if (turn === null) {
        failures.push("error");
        break;
      }

      const validation = extractValidatedProtocol(turn.output_text);
      attempts.push({
        modelId: tier.id,
        latencyMs: lastAttemptLatencyMs,
        outcome: validation.ok ? "success" : "invalid",
      });
      if (validation.ok) {
        let interactionId: string | null = null;
        if (storeEnabled && typeof turn.id === "string" && turn.id.trim().length > 0) {
          registerStoredInteraction(turn.id, tier.id, sessionId);
          interactionId = turn.id;
        }
        const usage = turn.usage;
        const outputTokens = toOutputTokens(
          usage && typeof usage === "object" ? usage.total_output_tokens : undefined,
        );
        // Verified Interactions API usage field in @google/genai v3.12.
        const thoughtTokens = toOutputTokens(
          usage && typeof usage === "object" ? usage.total_thought_tokens : undefined,
        );
        return {
          data: validation.data,
          modelId: tier.id,
          outputTokens,
          thoughtTokens,
          attempts,
          interactionId,
        };
      }

      if (validationAttempts === 0) {
        validationAttempts += 1;
        validationError = validation.error;
        continue;
      }

      throw new ApiFailure(
        "invalid_response",
        `The reasoning model (${tier.id}) returned output that did not match the required JSON schema after one retry. Please retry.`,
        502,
      );
    }
  }

  throw new ApiFailure("unavailable", cascadeFailureMessage(failures), 503);
}
