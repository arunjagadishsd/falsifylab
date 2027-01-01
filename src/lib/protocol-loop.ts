import type {
  AuditEnvelope, AuditRequest, AuditResult, GateId, HardenedProtocolResponse, HardenRequest, ProtocolEnvelope,
  SimulationParams, SimulationResult, Telemetry,
} from "./contracts";
import { stages } from "./contracts";
import { isNonBiologicalProtocol } from "./gemini/reconcile-gates";
import { validateCrossStepConsistency } from "./protocol-consistency";

export const hardeningThresholds = { power: 0.8, maxType1Error: 0.05, integrity: 0.9, maxTurns: 3 } as const;

export function effectiveType1Ceiling(alphaThreshold?: number): number {
  if (alphaThreshold === undefined || alphaThreshold >= hardeningThresholds.maxType1Error) {
    return hardeningThresholds.maxType1Error;
  }
  return Math.min(
    hardeningThresholds.maxType1Error,
    Number((alphaThreshold + 0.003).toFixed(4)),
  );
}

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
  consistencyIssues?: string[];
}

export interface HardeningHistory {
  baseline: { request: AuditRequest; result: SimulationResult; audit: AuditResult | null };
  turns: ProtocolTurn[];
  status: "verified" | "infeasible" | "limit" | "interrupted" | "stopped";
  message: string;
}

interface HardeningDependencies {
  propose: (input: HardenRequest, signal: AbortSignal) => Promise<ProtocolEnvelope>;
  simulate: (input: AuditRequest, signal: AbortSignal) => Promise<SimulationResult>;
  plan?: (input: AuditRequest, signal: AbortSignal) => Promise<SimulationResult>;
  audit: (input: AuditRequest, signal: AbortSignal) => Promise<AuditEnvelope>;
}

export function meetsThresholds(
  result: SimulationResult,
  audit: AuditResult | null,
  params?: Pick<SimulationParams, "alphaThreshold">,
) {
  return result.power >= hardeningThresholds.power
    && result.type1Error <= effectiveType1Ceiling(params?.alphaThreshold)
    && audit !== null && audit.passRate >= hardeningThresholds.integrity;
}

export function workbenchError(error: unknown, fallback: string) {
  return error instanceof Error && error.name === "Error" ? error.message : fallback;
}

function meetsStatisticalThresholds(
  result: SimulationResult,
  params?: Pick<SimulationParams, "alphaThreshold">,
) {
  return result.power >= hardeningThresholds.power
    && result.type1Error <= effectiveType1Ceiling(params?.alphaThreshold);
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
  options?: { maxReplicatesPerGroup?: number },
): Promise<HardeningHistory> {
  const maxN = Math.min(96, Math.max(2, Math.round(options?.maxReplicatesPerGroup ?? 96)));
  const lockedNonBiological = isNonBiologicalProtocol(baseline.request);
  const turns: ProtocolTurn[] = [];
  let request: AuditRequest = lockedNonBiological
    ? { ...baseline.request, nonBiological: true }
    : baseline.request;
  let result = baseline.result;
  let audit = baseline.audit;
  let previous: Telemetry | null = null;
  let repairFeedback: string | undefined;
  let infeasiblePowerCeiling: number | null = null;
  const measured = new Map([[designSignature(request), { result, audit }]]);

  for (let number = 1; number <= hardeningThresholds.maxTurns; number++) {
    signal.throwIfAborted();
    const turnStarted = performance.now();
    try {
      if (number === 1 && dependencies.plan && !meetsStatisticalThresholds(result, request.params)) {
        const ceiling = effectiveType1Ceiling(request.params.alphaThreshold);
        const maxParams = {
          ...request.params,
          replicatesPerGroup: maxN,
          randomizedLayout: true,
          blockedByBatch: true,
          excludeEdgeWells: true,
        };
        const maxPlan = await dependencies.plan({ ...request, params: maxParams }, signal);
        if (maxPlan.power < hardeningThresholds.power) {
          infeasiblePowerCeiling = maxPlan.power;
          repairFeedback = `At max sample budget n=${maxN} under fixed effect, noise, and alpha=${request.params.alphaThreshold}, modeled power caps at ${(maxPlan.power * 100).toFixed(1)}% (<80% target) with ${(maxPlan.type1Error * 100).toFixed(2)}% Type-I error. Set simulationSpec.replicatesPerGroup=${maxN} with randomizedLayout, blockedByBatch, and excludeEdgeWells true, document this power ceiling in residualRisks as a model-derived limit, and repair all failing integrity gates.`;
        } else {
          let low = Math.min(maxN, Math.max(2, request.params.replicatesPerGroup));
          let high = maxN;
          let bestN = maxN;
          let bestPlan = maxPlan;
          for (let step = 0; step < 5 && low <= high; step++) {
            const mid = Math.floor((low + high) / 2);
            const probeParams = {
              ...request.params,
              replicatesPerGroup: mid,
              randomizedLayout: true,
              blockedByBatch: true,
              excludeEdgeWells: true,
            };
            const probe = await dependencies.plan({ ...request, params: probeParams }, signal);
            if (probe.power >= 0.83 && probe.type1Error <= ceiling) {
              bestN = mid;
              bestPlan = probe;
              high = mid - 1;
            } else {
              low = mid + 1;
            }
          }
          repairFeedback = `A prospective calculation using ${bestPlan.trials} simulated trials at the same effect, noise, and alpha=${request.params.alphaThreshold} estimated ${(bestPlan.power * 100).toFixed(2)}% power and ${(bestPlan.type1Error * 100).toFixed(2)}% Type-I error for n=${bestN} independent replicates per group with randomized blocked assignment and excluded edges. Set simulationSpec.replicatesPerGroup=${bestN} with randomizedLayout, blockedByBatch, and excludeEdgeWells true, update ALL protocol steps mentioning sample size to match n=${bestN}, and label it as a model-derived assumption.`;
        }
      }
      onProgress?.({ stage: "repairing", turn: number });
      const failingGateIds = audit?.gates.filter((gate) => gate.applicable !== false && !gate.passed).map((gate) => gate.gateId) ?? [];
      const protectedGateIds = audit?.gates.filter((gate) => gate.applicable !== false && gate.passed).map((gate) => gate.gateId) ?? [];
      const absentStages = stages.filter((stage) => !request.protocolSteps.some((step) => step.stage === stage && step.hardenedText.trim()));
      const budgetNote =
        infeasiblePowerCeiling !== null
          ? `HARD BUDGET CAP: simulationSpec.replicatesPerGroup MUST NOT exceed ${maxN}; never propose n > ${maxN}.`
          : undefined;
      const feedback = [
        repairFeedback,
        budgetNote,
        absentStages.length ? `The protocol has no text for these stages: ${absentStages.join(", ")}.` : undefined,
      ]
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
      const statisticalTargetsMet = meetsStatisticalThresholds(result, request.params);
      const effectiveUnclamped = statisticalTargetsMet
        ? {
            ...request.params,
            randomizedLayout: request.params.randomizedLayout || proposed.randomizedLayout,
            blockedByBatch: request.params.blockedByBatch || proposed.blockedByBatch,
            excludeEdgeWells: request.params.excludeEdgeWells || proposed.excludeEdgeWells,
            multipleTestingCorrection: proposed.multipleTestingCorrection,
          }
        : {
            ...proposed,
            assumedEffectSize: original.assumedEffectSize,
            edgeEffectDriftPct: original.edgeEffectDriftPct,
            pipettingVariancePct: original.pipettingVariancePct,
            alphaThreshold: Math.min(proposed.alphaThreshold, original.alphaThreshold),
          };
      const effective = {
        ...effectiveUnclamped,
        replicatesPerGroup: Math.min(effectiveUnclamped.replicatesPerGroup, maxN),
      };
      const notes: string[] = [];
      if (effective.replicatesPerGroup < effectiveUnclamped.replicatesPerGroup) {
        notes.push(`Sample size was capped at the configured max budget (n=${maxN}/group).`);
      }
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
      const candidate: AuditRequest = {
        presetId: request.presetId,
        params: effective,
        protocolSteps: proposal.protocolSteps,
        ...(lockedNonBiological ? { nonBiological: true } : {}),
      };
      const signature = designSignature(candidate);
      const existing = measured.get(signature);
      previous = repair.telemetry;
      if (existing?.audit) {
        const unresolvedList = failingGateIds.length > 0 ? ` Unresolved applicable gates: ${failingGateIds.join(", ")}.` : "";
        repairFeedback = `This proposal repeated a measured design.${unresolvedList} Preserve passing safeguards and make concrete text changes for the unresolved gate IDs.`.slice(0, 600);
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
      const unresolvedGateIds = candidateAudit?.gates
        .filter((gate) => gate.applicable !== false && !gate.passed)
        .map((gate) => gate.gateId);
      const regressedGateIds = unresolvedGateIds?.filter((id) => protectedGateIds.includes(id)) ?? [];
      const consistencyIssues = validateCrossStepConsistency(candidate.params, candidate.protocolSteps);
      const applied = candidateAudit !== null && regressedGateIds.length === 0 && consistencyIssues.length === 0;
      repairFeedback = undefined;
      if (consistencyIssues.length) {
        notes.push(...consistencyIssues);
        repairFeedback = `Cross-step consistency check failed: ${consistencyIssues.join(" ")} Update all stages so every step matches replicatesPerGroup=${candidate.params.replicatesPerGroup} and alphaThreshold=${candidate.params.alphaThreshold}.`.slice(0, 600);
      } else if (regressedGateIds.length) {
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
        applied, unresolvedGateIds, regressedGateIds, consistencyIssues };
      turns.push(turn);
      onTurn(turn);
      if (applied && consistencyIssues.length === 0 && meetsThresholds(result, audit, request.params)) {
        return { baseline, turns, status: "verified", message: "This design meets all three modeled thresholds." };
      }
      if (
        infeasiblePowerCeiling !== null &&
        applied &&
        request.params.replicatesPerGroup === maxN &&
        result.type1Error <= effectiveType1Ceiling(request.params.alphaThreshold) &&
        audit !== null &&
        audit.passRate >= hardeningThresholds.integrity
      ) {
        return {
          baseline,
          turns,
          status: "infeasible",
          message: `Best achievable design reached: at n=${maxN} under fixed effect, noise, and alpha, modeled power caps at ${(result.power * 100).toFixed(1)}% (<80% target). Type-I error and protocol integrity meet targets.`,
        };
      }
      if (auditError) return { baseline, turns, status: "interrupted", message: auditError };
    } catch (error) {
      signal.throwIfAborted();
      return { baseline, turns, status: "interrupted", message: workbenchError(error, "The hardening request could not finish. Retry when the server is available.") };
    }
  }
  return { baseline, turns, status: "limit", message: "Three turns completed. At least one threshold remains unmet." };
}
