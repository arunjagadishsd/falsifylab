import {
  compileRequestSchema,
  gateIds,
  hardenedProtocolResponseSchema,
  stages,
  type HardenRequest,
  type HardenedProtocolResponse,
  type SimulationParams,
} from "../contracts";
import type { z } from "zod";

export type CompileRequest = z.infer<typeof compileRequestSchema>;
import { integrityGateById } from "../integrity-gates";
import { truncateUtf8, utf8ByteLength } from "./audit";
import {
  MAX_GEMMA_PROMPT_BYTES,
  REASONING_SYSTEM_INSTRUCTION,
  TRUNCATION_MARKER,
} from "./config";

export type ReasoningJob =
  | { kind: "harden"; request: HardenRequest }
  | { kind: "compile"; request: CompileRequest };

type JsonSchema = Record<string, unknown>;

/**
 * Strict JSON Schema matching hardenedProtocolResponseSchema. Length limits
 * ignored by the API are still enforced by Zod after the response arrives.
 */
export const hardenedProtocolJsonSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "turnRationale", "simulationSpec", "protocolSteps", "residualRisks"],
  properties: {
    summary: { type: "string" },
    turnRationale: { type: "string" },
    simulationSpec: {
      type: "object",
      additionalProperties: false,
      required: [
        "replicatesPerGroup",
        "assumedEffectSize",
        "edgeEffectDriftPct",
        "pipettingVariancePct",
        "randomizedLayout",
        "blockedByBatch",
        "excludeEdgeWells",
        "alphaThreshold",
        "multipleTestingCorrection",
      ],
      properties: {
        replicatesPerGroup: { type: "integer", minimum: 2, maximum: 96 },
        assumedEffectSize: { type: "number", minimum: 0.1, maximum: 3 },
        edgeEffectDriftPct: { type: "number", minimum: 0, maximum: 60 },
        pipettingVariancePct: { type: "number", minimum: 0, maximum: 50 },
        randomizedLayout: { type: "boolean" },
        blockedByBatch: { type: "boolean" },
        excludeEdgeWells: { type: "boolean" },
        alphaThreshold: { type: "number", minimum: 0.001, maximum: 0.1 },
        multipleTestingCorrection: {
          type: "string",
          enum: ["none", "bonferroni", "bh-fdr"],
        },
      },
    },
    plateLayout: {
      type: "object",
      additionalProperties: false,
      required: ["rows", "cols", "assignments"],
      properties: {
        rows: { type: "integer", enum: [8] },
        cols: { type: "integer", enum: [12] },
        assignments: {
          type: "array",
          minItems: 96,
          maxItems: 96,
          items: {
            type: "string",
            enum: ["control", "treatment", "positive_ctrl", "blank", "excluded_edge"],
          },
        },
      },
    },
    protocolSteps: {
      type: "array",
      minItems: 1,
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["stepId", "stage", "action", "hardenedText", "mitigatesGateIds"],
        properties: {
          stepId: { type: "string" },
          stage: { type: "string", enum: [...stages] },
          action: { type: "string", enum: ["keep", "modify", "insert"] },
          originalText: { type: "string" },
          hardenedText: { type: "string" },
          mitigatesGateIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    residualRisks: {
      type: "array",
      maxItems: 12,
      items: { type: "string" },
    },
  },
};

function formatCompactParams(params: SimulationParams): string {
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

function collectStageTexts(
  protocolSteps: HardenRequest["protocolSteps"],
): string[] {
  return stages.map((stage) => {
    const text = protocolSteps
      .filter((step) => step.stage === stage)
      .map((step) => step.hardenedText.trim())
      .filter((value) => value.length > 0)
      .join(" | ");
    return text || "(none)";
  });
}

function gemmaInputBudgetBytes(): number {
  return Math.max(0, MAX_GEMMA_PROMPT_BYTES - utf8ByteLength(REASONING_SYSTEM_INSTRUCTION));
}

function buildStageBudgetedGemmaInput(
  fixedLines: string[],
  stageTexts: string[],
  budgetBytes: number,
): string {
  const labels = stages.map((stage) => `${stage}: `);
  let fixedBytes = 0;
  for (const line of fixedLines) fixedBytes += utf8ByteLength(line) + 1;
  for (const label of labels) fixedBytes += utf8ByteLength(label) + 1;

  const available = Math.max(0, budgetBytes - fixedBytes);
  const perStageBudget = Math.floor(available / stages.length);
  const stageLines = stageTexts.map(
    (text, index) => `${labels[index]}${truncateUtf8(text, perStageBudget, TRUNCATION_MARKER)}`,
  );
  const combined = [...fixedLines, ...stageLines].join("\n");
  if (utf8ByteLength(combined) <= budgetBytes) return combined;
  return truncateUtf8(combined, budgetBytes, TRUNCATION_MARKER);
}

function buildGemmaHardenInput(request: HardenRequest, validationError?: string): string {
  const budget = gemmaInputBudgetBytes();
  const fixedLines = [
    "task: Harden preclinical methodology; return schema JSON only.",
    `exp: ${request.presetId}`,
    "rules: keep effect and noise fixed; never loosen alpha; retain stable step IDs; put audit-relevant commitments first per stage; never invent reagent records or power justifications.",
    `metrics_user_context_only: power=${request.metrics.power}, type1=${request.metrics.type1Error}`,
    `params: ${formatCompactParams(request.params)}`,
    `failing: ${request.failingGateIds.length > 0 ? request.failingGateIds.join(",") : "(none)"}`,
  ];
  if (validationError) {
    const clipped = truncateUtf8(validationError, 220, "…");
    fixedLines.push(`correction: previous JSON invalid (${clipped}); return corrected JSON only.`);
  }
  return buildStageBudgetedGemmaInput(fixedLines, collectStageTexts(request.protocolSteps), budget);
}

function buildFullHardenInput(request: HardenRequest, validationError?: string): string {
  const failingGateDetails = request.failingGateIds.map((gateId) => {
    const gate = integrityGateById.get(gateId);
    return { id: gateId, group: gate?.group, label: gate?.label };
  });
  const payload: Record<string, unknown> = {
    task: "Harden this preclinical protocol methodology. Return one JSON object matching the schema.",
    experimentId: request.presetId,
    simulationParams: request.params,
    userEstimatedMetrics: {
      power: request.metrics.power,
      type1Error: request.metrics.type1Error,
      note: "User-supplied simulation estimates; context only, re-verified externally.",
    },
    constraints: [
      "Keep the scenario's assumed effect size, edge-effect drift, and pipetting noise fixed from simulationParams.",
      "Never loosen alpha; do not increase alphaThreshold.",
      "Retain stable stepId values for kept or modified steps.",
      "Put concise audit-relevant commitments first in each stage's hardenedText so the compact audit context has room for evidence.",
      "Do not invent reagent records or power justifications that are absent from the source; report them as missing or proposed in residualRisks.",
    ],
    failingGateIds: request.failingGateIds,
    failingGateDetails,
    allowedGateIds: [...gateIds],
    protocolSteps: request.protocolSteps,
  };
  if (validationError) {
    payload.validationFeedback = `Previous output was invalid: ${validationError}. Return only a corrected JSON object matching the schema.`;
  }
  return JSON.stringify(payload);
}

function buildGemmaCompileInput(request: CompileRequest, validationError?: string): string {
  const budget = gemmaInputBudgetBytes();
  const fixedLines = [
    "task: Compile preclinical Methods faithfully into schema JSON only.",
    "rules: describe only stated methods; do not credit absent controls; put missing details/defaults in residualRisks; leave repair to hardening.",
    `allowed_gate_ids: ${gateIds.join(",")}`,
  ];
  if (validationError) {
    const clipped = truncateUtf8(validationError, 220, "…");
    fixedLines.push(`correction: previous JSON invalid (${clipped}); return corrected JSON only.`);
  }
  const prefix = `${fixedLines.join("\n")}\nmethods: `;
  const methodsBudget = Math.max(0, budget - utf8ByteLength(prefix));
  const methods = truncateUtf8(request.methodsText.trim(), methodsBudget, TRUNCATION_MARKER);
  const combined = `${prefix}${methods}`;
  if (utf8ByteLength(combined) <= budget) return combined;
  return truncateUtf8(combined, budget, TRUNCATION_MARKER);
}

function buildFullCompileInput(request: CompileRequest, validationError?: string): string {
  const payload: Record<string, unknown> = {
    task: "Compile these preclinical Methods excerpts faithfully into one protocol proposal and simulationSpec. Describe only details stated in the source, do not credit controls or safeguards absent from the source, label missing details and defaults in residualRisks, and leave protocol repair to the hardening step. Return only JSON matching the schema.",
    compilationRules: [
      "Model and describe the submitted protocol faithfully.",
      "Do not credit controls, randomization, reagent records, or power justifications that are not present in the source.",
      "Label missing details and defaults in residualRisks.",
      "Do not repair the protocol here; hardening performs repairs.",
    ],
    allowedGateIds: [...gateIds],
    methodsText: request.methodsText,
  };
  if (validationError) {
    payload.validationFeedback = `Previous output was invalid: ${validationError}. Return only a corrected JSON object matching the schema.`;
  }
  return JSON.stringify(payload);
}

export function buildReasoningInput(
  job: ReasoningJob,
  hostedGemma: boolean,
  validationError?: string,
): string {
  if (job.kind === "harden") {
    return hostedGemma
      ? buildGemmaHardenInput(job.request, validationError)
      : buildFullHardenInput(job.request, validationError);
  }
  return hostedGemma
    ? buildGemmaCompileInput(job.request, validationError)
    : buildFullCompileInput(job.request, validationError);
}

export function promptByteLength(
  systemInstruction: string,
  input: string,
): number {
  return utf8ByteLength(systemInstruction) + utf8ByteLength(input);
}

export type ProtocolValidation =
  | { ok: true; data: HardenedProtocolResponse }
  | { ok: false; error: string };

export function extractValidatedProtocol(outputText: unknown): ProtocolValidation {
  if (typeof outputText !== "string" || outputText.trim().length === 0) {
    return { ok: false, error: "Model response omitted output_text JSON." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText.trim()) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : "parse error";
    return { ok: false, error: `Invalid JSON: ${message}`.slice(0, 400) };
  }
  const validation = hardenedProtocolResponseSchema.safeParse(parsed);
  if (!validation.success) {
    const summary = validation.error.issues
      .slice(0, 3)
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `${path}: ${issue.message}`;
      })
      .join("; ");
    return { ok: false, error: `Schema validation failed: ${summary}`.slice(0, 400) };
  }
  return { ok: true, data: validation.data };
}
