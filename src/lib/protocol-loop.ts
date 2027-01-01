import type {
  AuditEnvelope, AuditRequest, AuditResult, HardenedProtocolResponse, HardenRequest, ProtocolEnvelope,
  SimulationResult, Telemetry,
} from "./contracts";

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

export async function runHardening(
  baseline: HardeningHistory["baseline"],
  dependencies: HardeningDependencies,
  signal: AbortSignal,
  onTurn: (turn: ProtocolTurn) => void,
): Promise<HardeningHistory> {
  const turns: ProtocolTurn[] = [];
  let request = baseline.request;
  let result = baseline.result;
  let audit = baseline.audit;
  let previous: Telemetry | null = null;

  for (let number = 1; number <= hardeningThresholds.maxTurns; number++) {
    signal.throwIfAborted();
    try {
      const repair = await dependencies.propose({
        ...request,
        metrics: { power: result.power, type1Error: result.type1Error },
        failingGateIds: audit?.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId) ?? [],
        ...(previous?.interactionId && {
          previousInteractionId: previous.interactionId,
          previousModel: previous.modelId,
        }),
      }, signal);
      if (!repair.ok) return { baseline, turns, status: "interrupted", message: repair.message };

      const proposed = repair.data.simulationSpec;
      const original = baseline.request.params;
      const effective = {
        ...proposed,
        assumedEffectSize: original.assumedEffectSize,
        edgeEffectDriftPct: original.edgeEffectDriftPct,
        pipettingVariancePct: original.pipettingVariancePct,
        alphaThreshold: Math.min(proposed.alphaThreshold, original.alphaThreshold),
      };
      const notes: string[] = [];
      if (effective.assumedEffectSize !== proposed.assumedEffectSize
        || effective.edgeEffectDriftPct !== proposed.edgeEffectDriftPct
        || effective.pipettingVariancePct !== proposed.pipettingVariancePct
        || effective.alphaThreshold !== proposed.alphaThreshold) {
        notes.push("The comparison holds baseline effect and noise assumptions fixed and caps alpha at the baseline value.");
      }
      if (repair.data.plateLayout) notes.push("The simulated plate is generated from the applied allocation controls.");
      const beforeById = new Map(request.protocolSteps.map((step) => [step.stepId, step.hardenedText]));
      const protocolSteps = repair.data.protocolSteps.map((step) => {
        const originalText = beforeById.get(step.stepId);
        const action = originalText === undefined ? "insert" : originalText === step.hardenedText ? "keep" : "modify";
        return { ...step, originalText, action } as const;
      });
      const proposal = { ...repair.data, simulationSpec: effective, protocolSteps };
      request = { presetId: request.presetId, params: effective, protocolSteps: proposal.protocolSteps };
      result = await dependencies.simulate(request, signal);
      let auditTelemetry: Telemetry | null = null;
      let auditError: string | null = null;
      audit = null;
      try {
        const assessment = await dependencies.audit(request, signal);
        if (assessment.ok) {
          audit = assessment.data;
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
      const turn = { number, proposal, request, result, audit, telemetry: repair.telemetry, auditTelemetry, notes };
      turns.push(turn);
      onTurn(turn);
      if (meetsThresholds(result, audit)) {
        return { baseline, turns, status: "verified", message: "This design meets all three modeled thresholds." };
      }
      if (auditError) return { baseline, turns, status: "interrupted", message: auditError };
      previous = repair.telemetry;
    } catch (error) {
      signal.throwIfAborted();
      return { baseline, turns, status: "interrupted", message: workbenchError(error, "The hardening request could not finish. Retry when the server is available.") };
    }
  }
  return { baseline, turns, status: "limit", message: "Three turns completed. At least one threshold remains unmet." };
}
