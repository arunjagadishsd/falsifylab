import { expect, it, vi } from "vitest";
import { makeCertificate } from "./certificate";
import { gateIds, type AuditResult, type HardenRequest, type ProtocolEnvelope } from "./contracts";
import { simulate } from "./monte-carlo";
import { presets } from "./presets";
import { runHardening, type HardeningHistory } from "./protocol-loop";

const preset = presets[0];
const request = { presetId: preset.id, params: preset.params, protocolSteps: preset.protocolSteps };
const baseline: HardeningHistory["baseline"] = { request, result: simulate(preset.id, preset.params), audit: null };
const telemetry = {
  modelId: "gemini-helium",
  latencyMs: 10,
  cacheStatus: "bypass",
  outputTokens: 21,
  interactionId: "test-interaction",
} as const;
const auditOf = (passed: boolean): AuditResult => ({
  passRate: passed ? 1 : 0,
  gates: gateIds.map((gateId) => ({ gateId, value: passed ? 1 : 0, confidence: null, evidence: null, passed })),
});
const proposal = (params = preset.params): ProtocolEnvelope => ({
  ok: true,
  data: {
    summary: "Arrange matched batches",
    turnRationale: "Use the same exposure assumption for the comparison",
    simulationSpec: params,
    protocolSteps: preset.protocolSteps,
    residualRisks: ["Reagent provenance still requires evidence"],
  },
  telemetry,
});

it("re-simulates under comparable assumptions and stops on all three verified thresholds", async () => {
  const assessment = auditOf(true);
  const propose = vi.fn(async () => proposal({
    ...preset.params,
    replicatesPerGroup: 48,
    excludeEdgeWells: true,
    randomizedLayout: true,
    blockedByBatch: true,
    assumedEffectSize: 2,
    pipettingVariancePct: 0,
  }));
  const audit = vi.fn(async () => ({ ok: true as const, data: assessment, telemetry }));
  const onTurn = vi.fn();
  const outcome = await runHardening(baseline, {
    propose, audit, simulate: async (input) => simulate(input.presetId, input.params),
  }, new AbortController().signal, onTurn);
  expect(outcome.status).toBe("verified");
  expect(propose).toHaveBeenCalledTimes(1);
  expect(audit).toHaveBeenCalledTimes(1);
  expect(onTurn).toHaveBeenCalledTimes(1);
  const [turn] = outcome.turns;
  expect(turn.request.params.assumedEffectSize).toBe(preset.params.assumedEffectSize);
  expect(turn.request.params.pipettingVariancePct).toBe(preset.params.pipettingVariancePct);
  expect(turn.result.seed).not.toBe(baseline.result.seed);
  expect(turn.result.power).toBeGreaterThanOrEqual(0.8);
  expect(turn.result.type1Error).toBeLessThanOrEqual(0.05);
  expect(turn.notes).toHaveLength(1);
});

it("passes the previous interaction and measured evidence and stops at the third proposal", async () => {
  const propose = vi.fn(async (input: HardenRequest) => proposal({
    ...input.params, replicatesPerGroup: input.params.replicatesPerGroup + 1,
  }));
  const audit = vi.fn(async () => ({ ok: true as const, data: auditOf(false), telemetry }));
  const outcome = await runHardening(baseline, {
    propose, audit, simulate: async (input) => simulate(input.presetId, input.params),
  }, new AbortController().signal, () => {});
  expect(outcome.status).toBe("limit");
  expect(outcome.turns).toHaveLength(3);
  expect(propose).toHaveBeenCalledTimes(3);
  expect(audit).toHaveBeenCalledTimes(3);
  const [subsequent] = propose.mock.calls[1];
  expect(subsequent.previousModel).toBe(telemetry.modelId);
  expect(subsequent.previousInteractionId).toBe(telemetry.interactionId);
  expect(subsequent.metrics.power).toBe(outcome.turns[0].result.power);
  expect(subsequent.failingGateIds).toEqual(gateIds);
});

it("retains completed simulation evidence when integrity is unavailable", async () => {
  const outcome = await runHardening(baseline, {
    propose: async () => proposal(),
    simulate: async (input) => simulate(input.presetId, input.params),
    audit: async () => ({ ok: false, code: "unavailable", message: "Audit unavailable" }),
  }, new AbortController().signal, () => {});
  expect(outcome.status).toBe("interrupted");
  expect(outcome.turns).toHaveLength(1);
  expect(outcome.turns[0].audit).toBeNull();
  const certificate = makeCertificate({
    ...baseline, auditTelemetry: null, compileTelemetry: null, history: outcome,
  });
  expect(certificate.outcome).toBe("simulation-only");
  expect(certificate.history?.turns[0].notes).toContain("Audit unavailable");
});
