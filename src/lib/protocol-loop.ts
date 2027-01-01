import type {
  AuditEnvelope, AuditRequest, AuditResult, GateId, HardenedProtocolResponse, HardenRequest, ProtocolEnvelope,
  SimulationResult, Telemetry,
} from "./contracts";
import { stages } from "./contracts";

export const hardeningThresholds = { power: 0.8, maxType1Error: 0.05, integrity: 0.9, maxTurns: 3 } as const;

export interface ProtocolTurn {
  number: number;
  proposal: HardenedProtocolResponse;
  request: AuditRequest;
  result: SimulationResult;
  audit: AuditResult | null;
  telemetry: Telemetry;
  auditTelemetry: Telemetry | null;
  notes: string[];
  elapsedMs?: number;
  applied?: boolean;
  duplicate?: boolean;
  unresolvedGateIds?: GateId[];
  regressedGateIds?: GateId[];
}

export interface HardeningHistory {
  baseline: { request: AuditRequest; result: SimulationResult; audit: AuditResult | null };
  turns: ProtocolTurn[];
  status: "verified" | "limit" | "interrupted" | "stopped";
  message: string;
}

interface HardeningDependencies {
  propose: (input: HardenRequest, signal: AbortSignal) => Promise<ProtocolEnvelope>;
  simulate: (input: AuditRequest, signal: AbortSignal) => Promise<SimulationResult>;
  plan?: (input: AuditRequest, signal: AbortSignal) => Promise<SimulationResult>;
  audit: (input: AuditRequest, signal: AbortSignal) => Promise<AuditEnvelope>;
}

export function meetsThresholds(result: SimulationResult, audit: AuditResult | null) {
  return result.power >= hardeningThresholds.power
    && result.type1Error <= hardeningThresholds.maxType1Error
    && audit !== null && audit.passRate >= hardeningThresholds.integrity;
}

export function workbenchError(error: unknown, fallback: string) {
  return error instanceof Error && error.name === "Error" ? error.message : fallback;
}

function meetsStatisticalThresholds(result: SimulationResult) {
  return result.power >= hardeningThresholds.power && result.type1Error <= hardeningThresholds.maxType1Error;
}

function designSignature(request: AuditRequest) {
  const params = Object.entries(request.params).sort(([a], [b]) => a.localeCompare(b));
  const steps = request.protocolSteps.map(({ stage, hardenedText }) => [stage, hardenedText.trim().replace(/\s+/g, " ")]);
  return JSON.stringify([params, steps]);
}

export type HardeningProgress = { stage: "repairing" | "simulating" | "verifying"; turn: number };

export async function runHardening(
  baseline: HardeningHistory["baseline"],
  dependencies: HardeningDependencies,
  signal: AbortSignal,
  onTurn: (turn: ProtocolTurn) => void,
  onProgress?: (progress: HardeningProgress) => void,
): Promise<HardeningHistory> {
  const turns: ProtocolTurn[] = [];
  let request = baseline.request;
  let result = baseline.result;
  let audit = baseline.audit;
  let previous: Telemetry | null = null;
  let repairFeedback: string | undefined;
  const measured = new Map([[designSignature(request), { result, audit }]]);

  for (let number = 1; number <= hardeningThresholds.maxTurns; number++) {
    signal.throwIfAborted();
    const turnStarted = performance.now();
    try {
      if (number === 1 && dependencies.plan && request.presetId === "cell-viability" &&
        request.params.replicatesPerGroup === 4 && !meetsStatisticalThresholds(result)) {
        const params = { ...request.params, replicatesPerGroup: 48, randomizedLayout: true, blockedByBatch: true, excludeEdgeWells: true };
        const plan = await dependencies.plan({ ...request, params }, signal);
        repairFeedback = `A prospective calculation using ${plan.trials} simulated trials at the same effect, noise, and alpha estimated ${(plan.power * 100).toFixed(2)}% power and ${(plan.type1Error * 100).toFixed(2)}% Type-I error for 48 independent replicates per group with randomized blocked assignment and excluded edges. ${meetsStatisticalThresholds(plan) ? "Set simulationSpec.replicatesPerGroup=48 with randomizedLayout, blockedByBatch, and excludeEdgeWells true, document the a priori power calculation matching n=48, and label it as a model-derived assumption rather than observed or external evidence." : "This candidate misses a statistical target. Do not treat it as adequate. Increase replicatesPerGroup within 2-96 with randomization, batch blocking, and edge exclusion enabled."}`;
      }
      onProgress?.({ stage: "repairing", turn: number });
      const failingGateIds = audit?.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId) ?? [];
      const protectedGateIds = audit?.gates.filter((gate) => gate.passed).map((gate) => gate.gateId) ?? [];
      const absentStages = stages.filter((stage) => !request.protocolSteps.some((step) => step.stage === stage && step.hardenedText.trim()));
      const feedback = [repairFeedback, absentStages.length ? `The protocol has no text for these stages: ${absentStages.join(", ")}.` : undefined]
        .filter(Boolean).join(" ").slice(0, 600);
      const repair = await dependencies.propose({
        ...request,
        metrics: { power: result.power, type1Error: result.type1Error },
        failingGateIds,
        protectedGateIds,
        ...(number > 1 && { stepPatch: true }),
        ...(feedback && { repairFeedback: feedback }),
        ...(previous?.interactionId && {
          previousInteractionId: previous.interactionId,
          previousModel: previous.modelId,
        }),
      }, signal);
      if (!repair.ok) return { baseline, turns, status: "interrupted", message: repair.message };

      const proposed = repair.data.simulationSpec;
      const original = baseline.request.params;
      const statisticalTargetsMet = meetsStatisticalThresholds(result);
      const effective = statisticalTargetsMet ? request.params : {
        ...proposed,
        assumedEffectSize: original.assumedEffectSize,
        edgeEffectDriftPct: original.edgeEffectDriftPct,
        pipettingVariancePct: original.pipettingVariancePct,
        alphaThreshold: Math.min(proposed.alphaThreshold, original.alphaThreshold),
      };
      const notes: string[] = [];
      if (statisticalTargetsMet && Object.keys(effective).some((key) => {
        const field = key as keyof typeof effective;
        return proposed[field] !== effective[field];
      })) {
        notes.push("The verified statistical settings were preserved. This turn revises the written protocol.");
      } else if (effective.assumedEffectSize !== proposed.assumedEffectSize
        || effective.edgeEffectDriftPct !== proposed.edgeEffectDriftPct
        || effective.pipettingVariancePct !== proposed.pipettingVariancePct
        || effective.alphaThreshold !== proposed.alphaThreshold) {
        notes.push("The comparison holds baseline effect and noise assumptions fixed and caps alpha at the baseline value.");
      }
      if (repair.data.plateLayout) notes.push("The simulated plate is generated from the applied allocation controls.");
      const beforeById = new Map(request.protocolSteps.map((step) => [step.stepId, step.hardenedText]));
      const revisedById = new Map(repair.data.protocolSteps.map((step) => [step.stepId, step]));
      const revised = number === 1 ? repair.data.protocolSteps : [
        ...request.protocolSteps.map((step) => revisedById.get(step.stepId) ?? step),
        ...repair.data.protocolSteps.filter((step) => !beforeById.has(step.stepId)),
      ];
      if (revised.length > 20) throw new Error("The repair would exceed the protocol step limit.");
      const protocolSteps = revised.map((step) => {
        const originalText = beforeById.get(step.stepId);
        const action = originalText === undefined ? "insert" : originalText === step.hardenedText ? "keep" : "modify";
        return { ...step, originalText, action } as const;
      });
      const proposal = { ...repair.data, simulationSpec: effective, protocolSteps };
      const candidate = { presetId: request.presetId, params: effective, protocolSteps: proposal.protocolSteps };
      const signature = designSignature(candidate);
      const existing = measured.get(signature);
      previous = repair.telemetry;
      if (existing?.audit) {
        repairFeedback = "This proposal repeated a measured design. Preserve passing safeguards and make concrete text changes for the unresolved gate IDs.";
        const turn: ProtocolTurn = {
          number, proposal, request: candidate, result: existing.result, audit: existing.audit,
          telemetry: repair.telemetry, auditTelemetry: null, notes: [...notes, repairFeedback],
          elapsedMs: Math.round(performance.now() - turnStarted),
          duplicate: true, applied: false, unresolvedGateIds: failingGateIds,
        };
        turns.push(turn);
        onTurn(turn);
        continue;
      }
      onProgress?.({ stage: "simulating", turn: number });
      const candidateResult = await dependencies.simulate(candidate, signal);
      let auditTelemetry: Telemetry | null = null;
      let auditError: string | null = null;
      let candidateAudit: AuditResult | null = null;
      try {
        onProgress?.({ stage: "verifying", turn: number });
        const assessment = await dependencies.audit(candidate, signal);
        if (assessment.ok) {
          candidateAudit = assessment.data;
          auditTelemetry = assessment.telemetry;
        } else {
          auditError = assessment.message;
        }
      } catch (error) {
        signal.throwIfAborted();
        auditError = workbenchError(error, "Integrity audit could not reach the server.");
      }
      signal.throwIfAborted();
      if (auditError) notes.push(auditError);
      if (candidateAudit) measured.set(signature, { result: candidateResult, audit: candidateAudit });
      const unresolvedGateIds = candidateAudit?.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId);
      const regressedGateIds = unresolvedGateIds?.filter((id) => protectedGateIds.includes(id)) ?? [];
      const applied = candidateAudit !== null && regressedGateIds.length === 0;
      repairFeedback = undefined;
      if (regressedGateIds.length) {
        repairFeedback = `The last candidate lost passing gates: ${regressedGateIds.join(", ")}. Repair the accepted protocol included here and retain its safeguards.`.slice(0, 600);
        notes.push(repairFeedback);
      }
      if (applied) {
        request = candidate;
        result = candidateResult;
        audit = candidateAudit;
      }
      const turn = { number, proposal, request: candidate, result: candidateResult, audit: candidateAudit,
        telemetry: repair.telemetry, auditTelemetry, notes, elapsedMs: Math.round(performance.now() - turnStarted),
        applied, unresolvedGateIds, regressedGateIds };
      turns.push(turn);
      onTurn(turn);
      if (meetsThresholds(result, audit)) {
        return { baseline, turns, status: "verified", message: "This design meets all three modeled thresholds." };
      }
      if (auditError) return { baseline, turns, status: "interrupted", message: auditError };
    } catch (error) {
      signal.throwIfAborted();
      return { baseline, turns, status: "interrupted", message: workbenchError(error, "The hardening request could not finish. Retry when the server is available.") };
    }
  }
  return { baseline, turns, status: "limit", message: "Three turns completed. At least one threshold remains unmet." };
}
