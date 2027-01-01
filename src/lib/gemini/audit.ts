import {
  auditResultSchema,
  type AuditRequest,
  type AuditResult,
  type GateResult,
  type SimulationParams,
  stages,
} from "../contracts";
import { buildDecisionQuestions, integrityGates } from "../integrity-gates";
import { createGeminiClient, createSdkAttempt } from "./client";
import {
  DECISION_CALL_TIMEOUT_MS,
  DECISION_MODEL_ID,
  MAX_AUDIT_INPUT_BYTES,
  MAX_OVERLOAD_RETRIES,
  TRUNCATION_MARKER,
} from "./config";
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
import { reconcileAuditGates } from "./reconcile-gates";
import type { ProtocolStep } from "../contracts";

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * Truncates to a UTF-8 byte budget on code-point boundaries and appends an
 * explicit marker so omitted tails are never silent.
 */
export function truncateUtf8(text: string, maxBytes: number, marker = TRUNCATION_MARKER): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  if (maxBytes <= 0) return "";
  const markerBytes = utf8ByteLength(marker);
  const useMarker = markerBytes <= maxBytes;
  const budget = useMarker ? maxBytes - markerBytes : maxBytes;
  let result = "";
  let used = 0;
  for (const char of text) {
    const charBytes = utf8ByteLength(char);
    if (used + charBytes > budget) break;
    result += char;
    used += charBytes;
  }
  const candidate = useMarker ? result + marker : result;
  return utf8ByteLength(candidate) <= maxBytes ? candidate : result;
}

function formatParams(params: SimulationParams): string {
  return [
    `n=${params.replicatesPerGroup}`,
    `d=${params.assumedEffectSize}`,
    `edge=${params.edgeEffectDriftPct}`,
    `pip=${params.pipettingVariancePct}`,
    `rand=${params.randomizedLayout ? 1 : 0}`,
    `batch=${params.blockedByBatch ? 1 : 0}`,
    `noEdge=${params.excludeEdgeWells ? 1 : 0}`,
    `alpha=${params.alphaThreshold}`,
    `mtc=${params.multipleTestingCorrection}`,
  ].join(",");
}

function collectStageText(protocolSteps: ProtocolStep[], stage: string): string {
  return protocolSteps
    .filter((step) => step.stage === stage)
    .map((step) => step.hardenedText.trim())
    .filter((text) => text.length > 0)
    .join(" | ");
}

/**
 * Compact causal-driver and protocol delta text. The UTF-8 byte length is
 * bounded to <= 800, which conservatively bounds input tokens at <= 800 even
 * for byte-level tokenizers. Each stage gets a share, then shorter stages lend
 * their unused space to stages that still have evidence. Truncation is marked.
 */
export function buildDecisionContextText(request: AuditRequest): string {
  const header = `preset=${request.presetId}`;
  const paramsLine = `params:${formatParams(request.params)}`;
  const fixedLines = [header, paramsLine];
  const labels = stages.map((stage) => `${stage}: `);

  let fixedBytes = 0;
  for (const line of fixedLines) fixedBytes += utf8ByteLength(line) + 1;
  for (const label of labels) fixedBytes += utf8ByteLength(label) + 1;

  const available = Math.max(0, MAX_AUDIT_INPUT_BYTES - fixedBytes);
  const perStageBudget = Math.floor(available / stages.length);
  const contents = stages.map((stage) => collectStageText(request.protocolSteps, stage) || "(none)");
  const lengths = contents.map(utf8ByteLength);
  const budgets = lengths.map((length) => Math.min(length, perStageBudget));
  let remaining = available - budgets.reduce((a, b) => a + b, 0);
  while (remaining > 0) {
    const incomplete = lengths.map((length, i) => i).filter((i) => lengths[i] > budgets[i]);
    if (!incomplete.length) break;
    const share = Math.max(1, Math.floor(remaining / incomplete.length));
    for (const i of incomplete) {
      const extra = Math.min(remaining, share, lengths[i] - budgets[i]);
      budgets[i] += extra;
      remaining -= extra;
    }
  }
  const stageLines = stages.map((stage, index) => {
    return `${labels[index]}${truncateUtf8(contents[index], budgets[index], TRUNCATION_MARKER)}`;
  });

  const text = [...fixedLines, ...stageLines].join("\n");
  if (utf8ByteLength(text) > MAX_AUDIT_INPUT_BYTES) {
    return truncateUtf8(text, MAX_AUDIT_INPUT_BYTES, TRUNCATION_MARKER);
  }
  return text;
}

interface DecisionAnswerLike {
  type?: unknown;
  noul?: unknown;
  score?: unknown;
  confidence?: unknown;
}

interface DecisionUsageLike {
  total_output_tokens?: unknown;
}

interface DecisionResponseLike {
  answers?: Record<string, DecisionAnswerLike> | undefined;
  usage?: DecisionUsageLike | undefined;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

/**
 * Maps only answer fields actually observed in the Decisions response. Missing,
 * mistyped, or out-of-range answers fail instead of inventing gate evidence.
 */
export function mapDecisionResponse(response: DecisionResponseLike): {
  result: AuditResult;
  outputTokens: number | null;
} {
  const answers = response.answers;
  if (!answers || typeof answers !== "object") {
    throw new ApiFailure(
      "invalid_response",
      "The integrity audit response did not include observed gate answers.",
      502,
    );
  }

  const gates: GateResult[] = [];
  for (const gate of integrityGates) {
    if (!Object.prototype.hasOwnProperty.call(answers, gate.id)) {
      throw new ApiFailure(
        "invalid_response",
        `The integrity audit response omitted gate ${gate.id}.`,
        502,
      );
    }
    const answer = answers[gate.id];
    if (!answer || typeof answer !== "object") {
      throw new ApiFailure(
        "invalid_response",
        `The integrity audit response for ${gate.id} was malformed.`,
        502,
      );
    }
    if (!isFiniteNumber(answer.confidence) || !inRange(answer.confidence, 0, 1)) {
      throw new ApiFailure(
        "invalid_response",
        `The integrity audit response for ${gate.id} had invalid confidence.`,
        502,
      );
    }
    if (gate.kind === "noul") {
      if (
        answer.type !== "noul" ||
        !isFiniteNumber(answer.noul) ||
        !inRange(answer.noul, 0, 1)
      ) {
        throw new ApiFailure(
          "invalid_response",
          `The integrity audit response for ${gate.id} was not a valid noul answer.`,
          502,
        );
      }
      gates.push({
        gateId: gate.id,
        passed: answer.noul >= 0.5,
        value: answer.noul,
        confidence: answer.confidence,
        evidence: null,
      });
    } else {
      if (
        answer.type !== "score" ||
        !isFiniteNumber(answer.score) ||
        !inRange(answer.score, 0, 3)
      ) {
        throw new ApiFailure(
          "invalid_response",
          `The integrity audit response for ${gate.id} was not a valid score answer.`,
          502,
        );
      }
      gates.push({
        gateId: gate.id,
        passed: answer.score >= 2,
        value: answer.score,
        confidence: answer.confidence,
        evidence: null,
      });
    }
  }

  const passed = gates.reduce((count, gate) => count + (gate.passed ? 1 : 0), 0);
  const result = auditResultSchema.parse({
    gates,
    passRate: passed / gates.length,
  });
  const usage = response.usage;
  const outputTokens = toOutputTokens(
    usage && typeof usage === "object" ? usage.total_output_tokens : undefined,
  );
  return { result, outputTokens };
}

export async function runDecisionAudit(
  request: AuditRequest,
  apiKey: string,
): Promise<{ result: AuditResult; outputTokens: number | null }> {
  const client = createGeminiClient(apiKey);
  const input = buildDecisionContextText(request);
  const questions = buildDecisionQuestions();
  let quotaRetries = 0;
  let caught: unknown;

  while (true) {
    const attempt = createSdkAttempt(DECISION_CALL_TIMEOUT_MS);
    let response: DecisionResponseLike | null = null;
    try {
      response = (await attempt.run(
        client.decisions.create(
          { model: DECISION_MODEL_ID, input, questions },
          attempt.options,
        ),
      )) as DecisionResponseLike;
    } catch (error) {
      caught = error;
    } finally {
      attempt.clear();
    }

    if (response !== null) {
      const mapped = mapDecisionResponse(response);
      return {
        result: reconcileAuditGates(mapped.result, request),
        outputTokens: mapped.outputTokens,
      };
    }

    if (isAuthError(caught)) {
      throw new ApiFailure(
        "unavailable",
        "Gemini API authentication failed. Check the server GEMINI_API_KEY configuration.",
        503,
      );
    }
    if (isRetryableOverload(caught)) {
      if (quotaRetries < MAX_OVERLOAD_RETRIES) {
        quotaRetries += 1;
        await sleep(jitteredBackoffMs(quotaRetries));
        continue;
      }
      throw new ApiFailure(
        "unavailable",
        "The integrity audit model is temporarily rate-limited or unavailable. Please wait briefly and retry.",
        503,
      );
    }
    if (isClearUnsupportedModelError(caught)) {
      throw new ApiFailure(
        "unavailable",
        "The integrity audit model is not available for this API key. Verify model access and retry.",
        503,
      );
    }
    const status = getErrorStatus(caught);
    const suffix = status === null ? "" : ` (HTTP ${status})`;
    throw new ApiFailure(
      "unavailable",
      `The integrity audit model could not be reached${suffix}. Please retry shortly.`,
      503,
    );
  }
}
