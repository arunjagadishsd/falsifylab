import { z } from "zod";

export const parameterBounds = {
  replicatesPerGroup: [2, 96],
  assumedEffectSize: [0.1, 3],
  edgeEffectDriftPct: [0, 60],
  pipettingVariancePct: [0, 50],
  alphaThreshold: [0.001, 0.1],
} as const;

function boundedNumber([min, max]: readonly [number, number]) {
  return z.number().transform((value) => Math.min(max, Math.max(min, value)));
}

export const simulationParamsSchema = z.strictObject({
  replicatesPerGroup: boundedNumber(parameterBounds.replicatesPerGroup).transform(Math.round),
  assumedEffectSize: boundedNumber(parameterBounds.assumedEffectSize),
  edgeEffectDriftPct: boundedNumber(parameterBounds.edgeEffectDriftPct),
  pipettingVariancePct: boundedNumber(parameterBounds.pipettingVariancePct),
  randomizedLayout: z.boolean(),
  blockedByBatch: z.boolean(),
  excludeEdgeWells: z.boolean(),
  alphaThreshold: boundedNumber(parameterBounds.alphaThreshold),
  multipleTestingCorrection: z.enum(["none", "bonferroni", "bh-fdr"]),
});

export type SimulationParams = z.infer<typeof simulationParamsSchema>;
export const presetIds = ["cell-viability", "pcr-amplification", "yeast-growth"] as const;
export const presetIdSchema = z.enum(presetIds);
export const experimentIdSchema = z.union([presetIdSchema, z.literal("custom")]);
export type PresetId = z.infer<typeof presetIdSchema>;
export type ExperimentId = z.infer<typeof experimentIdSchema>;

export const wellAssignmentSchema = z.enum(["control", "treatment", "positive_ctrl", "blank", "excluded_edge"]);
export type WellAssignment = z.infer<typeof wellAssignmentSchema>;
export interface Well {
  row: number;
  col: number;
  assignment: WellAssignment;
  driftPct: number;
  batch: number;
}

export interface SimulationResult {
  seed: number;
  trials: number;
  power: number;
  type1Error: number;
  powerStandardError: number;
  type1StandardError: number;
  wellMatrix: Well[][];
  plateCount: number;
}

export type SimulationRequest = { requestId: number; presetId: ExperimentId; params: SimulationParams };
export type SimulationReply = { requestId: number; result: SimulationResult } | { requestId: number; error: string };

export const stages = ["prep", "layout", "treatment", "readout", "analysis"] as const;
export const stageSchema = z.enum(stages);
export type Stage = z.infer<typeof stageSchema>;
export const gateIdGroups = {
  randomization: ["has_randomization", "plate_edge_randomized", "treatment_order_randomized", "operator_blinded", "analysis_blinded", "allocation_concealed", "blinding_rigor_score"],
  power: ["sample_size_stated", "power_calculation_present", "alpha_threshold_stated", "effect_size_justified", "replicates_type_distinguished", "attrition_margin_included", "statistical_power_adequacy"],
  controls: ["negative_control_present", "positive_control_present", "vehicle_control_matched", "reagent_catalog_listed", "reagent_lot_authenticated", "cell_or_strain_verified", "reagent_traceability_score"],
  confounders: ["edge_wells_mitigated", "batch_effect_blocked", "incubator_position_rotated", "pipetting_order_varied", "stopping_rule_prespecified", "outlier_criteria_prespecified", "confounder_isolation_score"],
  data: ["multiple_testing_corrected", "missing_data_rule_stated", "raw_data_plan_stated", "exclusion_logging_required", "units_normalized", "replicate_nesting_respected", "reproducibility_readiness_score"],
} as const;
export const gateIds = Object.values(gateIdGroups).flat();
export const gateIdSchema = z.enum(gateIds);
export type GateId = z.infer<typeof gateIdSchema>;
export type GateGroup = keyof typeof gateIdGroups;
export interface IntegrityGate {
  id: GateId;
  group: GateGroup;
  stage: Stage;
  label: string;
  instruction: string;
  kind: "noul" | "score";
}

export const protocolStepSchema = z.strictObject({
  stepId: z.string().min(1).max(64),
  stage: stageSchema,
  action: z.enum(["keep", "modify", "insert"]),
  originalText: z.string().min(1).max(1200).optional(),
  hardenedText: z.string().min(1).max(1200),
  mitigatesGateIds: z.array(gateIdSchema).max(35),
});
const protocolStepsSchema = z.array(protocolStepSchema).min(1).max(20)
  .refine((steps) => new Set(steps.map((step) => step.stepId)).size === steps.length, "Step IDs must be unique");
export type ProtocolStep = z.infer<typeof protocolStepSchema>;

export const hardenedProtocolResponseSchema = z.strictObject({
  summary: z.string().min(1).max(700),
  turnRationale: z.string().min(1).max(1000),
  simulationSpec: simulationParamsSchema,
  plateLayout: z.strictObject({
    rows: z.literal(8),
    cols: z.literal(12),
    assignments: z.array(wellAssignmentSchema).length(96),
  }).optional(),
  protocolSteps: protocolStepsSchema,
  residualRisks: z.array(z.string().min(1).max(500)).max(12),
});
export type HardenedProtocolResponse = z.infer<typeof hardenedProtocolResponseSchema>;

export interface Preset {
  id: PresetId;
  title: string;
  shortTitle: string;
  description: string;
  flaws: string[];
  params: SimulationParams;
  protocolSteps: ProtocolStep[];
}

export const auditRequestSchema = z.strictObject({
  presetId: experimentIdSchema,
  params: simulationParamsSchema,
  protocolSteps: protocolStepsSchema,
  nonBiological: z.boolean().optional(),
});
export type AuditRequest = z.infer<typeof auditRequestSchema>;
export const hardenRequestSchema = auditRequestSchema.extend({
  metrics: z.strictObject({ power: z.number().min(0).max(1), type1Error: z.number().min(0).max(1) }),
  failingGateIds: z.array(gateIdSchema).max(35),
  protectedGateIds: z.array(gateIdSchema).max(35).optional(),
  repairFeedback: z.string().max(600).optional(),
  stepPatch: z.boolean().optional(),
  previousInteractionId: z.string().min(1).max(512).optional(),
  previousModel: z.string().min(1).max(100).optional(),
});
export type HardenRequest = z.infer<typeof hardenRequestSchema>;
export const compileRequestSchema = z.strictObject({ methodsText: z.string().trim().min(20).max(12000) });
export const gateResultSchema = z.strictObject({
  gateId: gateIdSchema,
  passed: z.boolean(),
  value: z.number().min(0).max(3),
  confidence: z.number().min(0).max(1).nullable(),
  evidence: z.string().max(400).nullable(),
  applicable: z.boolean().optional(),
  source: z.enum(["deterministic", "model", "not_applicable"]).optional(),
});
export type GateResult = z.infer<typeof gateResultSchema>;
export const auditResultSchema = z.strictObject({
  gates: z.array(gateResultSchema).length(35)
    .refine((gates) => new Set(gates.map((gate) => gate.gateId)).size === 35, "Each gate must occur once"),
  passRate: z.number().min(0).max(1),
});
export type AuditResult = z.infer<typeof auditResultSchema>;
export const telemetrySchema = z.strictObject({
  modelId: z.string(),
  latencyMs: z.number().nonnegative(),
  cacheStatus: z.enum(["miss", "hit", "shared", "bypass"]),
  outputTokens: z.number().int().nonnegative().nullable(),
  interactionId: z.string().nullable(),
  thoughtTokens: z.number().int().nonnegative().nullable().optional(),
  attempts: z.array(z.strictObject({
    modelId: z.string(),
    latencyMs: z.number().nonnegative(),
    outcome: z.enum(["success", "timeout", "overload", "invalid", "error"]),
    status: z.number().int().optional(),
  })).max(25).optional(),
});
export type Telemetry = z.infer<typeof telemetrySchema>;
export const apiErrorSchema = z.strictObject({
  ok: z.literal(false),
  code: z.enum(["invalid_request", "unconfigured", "unavailable", "invalid_response", "unsupported_input"]),
  message: z.string(),
});
const apiSuccess = <T extends z.ZodType>(data: T) => z.strictObject({ ok: z.literal(true), data, telemetry: telemetrySchema });
export const auditEnvelopeSchema = z.discriminatedUnion("ok", [apiSuccess(auditResultSchema), apiErrorSchema]);
export const protocolEnvelopeSchema = z.discriminatedUnion("ok", [apiSuccess(hardenedProtocolResponseSchema), apiErrorSchema]);
export type AuditEnvelope = z.infer<typeof auditEnvelopeSchema>;
export type ProtocolEnvelope = z.infer<typeof protocolEnvelopeSchema>;
