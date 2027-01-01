import { expect, it, vi } from "vitest";
import { makeCertificate } from "./certificate";
import { gateIds, type AuditEnvelope, type AuditRequest, type AuditResult, type HardenRequest, type ProtocolEnvelope } from "./contracts";
import { simulate } from "./monte-carlo";
import { presets } from "./presets";
import {
  effectiveType1Ceiling,
  meetsThresholds,
  runHardening,
  type HardeningHistory,
} from "./protocol-loop";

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

it("retains verified statistical settings and rejects changes that lose a passing gate", async () => {
  const params = { ...preset.params, replicatesPerGroup: 48, excludeEdgeWells: true, randomizedLayout: true, blockedByBatch: true };
  const verified = simulate(preset.id, params);
  const protectedId = gateIds[0];
  const initial: AuditResult = { ...auditOf(false), passRate: 1 / 35 };
  initial.gates[0] = { ...initial.gates[0], passed: true };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => {
    const response = proposal({ ...params, replicatesPerGroup: 2 });
    if (!response.ok) throw new Error("Missing test proposal");
    response.data.protocolSteps = preset.protocolSteps.map((step, i) => i ? step : { ...step, hardenedText: "Candidate revision." });
    return response;
  });
  const audit = vi.fn(async () => ({ ok: true as const, data: auditOf(false), telemetry }));
  const run = await runHardening({ request: { ...request, params }, result: verified, audit: initial }, {
    propose, audit, simulate: async (input) => simulate(input.presetId, input.params),
  }, new AbortController().signal, () => {});
  expect(run.turns[0]).toMatchObject({ applied: false, regressedGateIds: [protectedId] });
  expect(run.turns[0].request.params).toEqual(params);
  expect(propose.mock.calls[1][0].repairFeedback).toContain(protectedId);
  expect(propose.mock.calls[1][0].protectedGateIds).toEqual([protectedId]);
  expect(propose.mock.calls[1][0].protocolSteps).toEqual(request.protocolSteps);
  expect(run.turns[1]).toMatchObject({ applied: false, duplicate: true });
  expect(propose.mock.calls[2][0].repairFeedback).toContain("repeated a measured design");
  expect(audit).toHaveBeenCalledTimes(1);
});

it("avoids evaluating exact duplicates and reports remaining failures", async () => {
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => proposal());
  const audit = vi.fn();
  const simulateAgain = vi.fn();
  const run = await runHardening({ ...baseline, audit: auditOf(false) }, {
    propose, audit, simulate: simulateAgain,
  }, new AbortController().signal, () => {});
  expect(run.status).toBe("limit");
  expect(run.turns.every((turn) => turn.duplicate && !turn.applied)).toBe(true);
  expect(run.turns[2].unresolvedGateIds).toEqual(gateIds);
  expect(audit).not.toHaveBeenCalled();
  expect(simulateAgain).not.toHaveBeenCalled();
});

it("uses measured prospective power in the initial repair feedback", async () => {
  const plan = vi.fn(async (input: HardeningHistory["baseline"]["request"]) => simulate(input.presetId, input.params));
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => ({
    ok: false as const, code: "unavailable" as const, message: "Test stop",
  }));
  await runHardening(baseline, { plan, propose, simulate: vi.fn(), audit: vi.fn() }, new AbortController().signal, () => {});
  expect(plan.mock.calls.length).toBeGreaterThanOrEqual(2);
  const feedback = propose.mock.calls[0][0].repairFeedback ?? "";
  expect(feedback).toMatch(/replicatesPerGroup=\d+/);
  expect(feedback).toMatch(/% power/);
  expect(feedback).toContain("randomizedLayout, blockedByBatch, and excludeEdgeWells true");
});

it("reports observed stage progress and stops honestly when a later proposal fails", async () => {
  const progress: Array<{ stage: string; turn: number }> = [];
  const propose = vi.fn()
    .mockResolvedValueOnce(proposal({ ...preset.params, replicatesPerGroup: 5 }))
    .mockResolvedValueOnce({ ok: false as const, code: "unavailable" as const, message: "Model timed out." });
  const simulateOnce = vi.fn(async (input: AuditRequest) =>
    simulate(input.presetId, input.params));
  const auditOnce = vi.fn(async () => ({ ok: true as const, data: auditOf(false), telemetry }));
  const run = await runHardening(baseline, {
    propose, audit: auditOnce, simulate: simulateOnce,
  }, new AbortController().signal, () => {}, (stage) => progress.push(stage));

  expect(run.status).toBe("interrupted");
  expect(run.message).toBe("Model timed out.");
  expect(run.turns).toHaveLength(1);
  expect(run.turns[0].unresolvedGateIds).toEqual(gateIds);
  expect(progress.map((entry) => entry.stage)).toEqual(["repairing", "simulating", "verifying", "repairing"]);
  expect(propose.mock.calls[1][0]).toMatchObject({ failingGateIds: gateIds, stepPatch: true });
  expect(simulateOnce).toHaveBeenCalledTimes(1);
  expect(auditOnce).toHaveBeenCalledTimes(1);
});

it("requires at least 32 of 35 passing gates at the statistical threshold boundaries", () => {
  const result = { ...baseline.result, power: 0.8, type1Error: 0.05 };
  const assessment = (passing: number): AuditResult => ({
    passRate: passing / 35,
    gates: auditOf(false).gates.map((gate, index) => ({ ...gate, passed: index < passing })),
  });
  expect(meetsThresholds(result, assessment(31))).toBe(false);
  expect(meetsThresholds(result, assessment(32))).toBe(true);
  expect(meetsThresholds({ ...result, type1Error: 0.0501 }, assessment(35))).toBe(false);
});

it("merges a validated follow-up patch and preserves omitted steps", async () => {
  const params = { ...preset.params, replicatesPerGroup: 48, randomizedLayout: true, blockedByBatch: true, excludeEdgeWells: true };
  const changed = { ...request.protocolSteps.at(-1)!, hardenedText: "Archive the raw data and apply the prespecified missing-data rule." };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>()
    .mockResolvedValueOnce(proposal(params))
    .mockResolvedValueOnce({ ok: true, telemetry, data: {
      summary: "Target record keeping", turnRationale: "Specify data handling",
      simulationSpec: params, protocolSteps: [changed], residualRisks: [],
    } });
  const audit = vi.fn()
    .mockResolvedValueOnce({ ok: true, data: auditOf(false), telemetry })
    .mockResolvedValueOnce({ ok: true, data: auditOf(true), telemetry });
  const run = await runHardening(baseline, {
    propose, audit, simulate: async (input) => simulate(input.presetId, input.params),
  }, new AbortController().signal, () => {});
  expect(run.status).toBe("verified");
  expect(propose.mock.calls[1][0].stepPatch).toBe(true);
  expect(run.turns[1].request.protocolSteps.map((step) => step.hardenedText))
    .toEqual([...request.protocolSteps.slice(0, -1).map((step) => step.hardenedText), changed.hardenedText]);
});

it("tightens the Type-I ceiling when alpha is stricter than 0.05", () => {
  expect(effectiveType1Ceiling(0.05)).toBe(0.05);
  expect(effectiveType1Ceiling(0.01)).toBe(0.013);
  const result = { ...baseline.result, power: 0.85, type1Error: 0.0486 };
  expect(meetsThresholds(result, auditOf(true), { alphaThreshold: 0.05 })).toBe(true);
  expect(meetsThresholds(result, auditOf(true), { alphaThreshold: 0.01 })).toBe(false);
});

it("runs the universal prospective planner for custom protocols and stops early on infeasible ceilings", async () => {
  const customParams = {
    ...preset.params,
    replicatesPerGroup: 12,
    assumedEffectSize: 0.35,
    edgeEffectDriftPct: 10,
    pipettingVariancePct: 12,
    alphaThreshold: 0.01,
    randomizedLayout: true,
    blockedByBatch: true,
    excludeEdgeWells: true,
  };
  const customReq: AuditRequest = {
    presetId: "custom",
    params: customParams,
    protocolSteps: preset.protocolSteps.map((step) => ({
      ...step,
      hardenedText: step.hardenedText
        .replace(/four/gi, "96")
        .replace(/alpha 0\.05/gi, "alpha 0.01"),
    })),
  };
  const customBaseline = {
    request: customReq,
    result: simulate("custom", customParams),
    audit: auditOf(false),
  };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => ({
    ok: true,
    telemetry,
    data: {
      summary: "Raise to maximum sample budget",
      turnRationale: "Reach ceiling under fixed alpha",
      simulationSpec: {
        ...customParams,
        replicatesPerGroup: 96,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
      },
      protocolSteps: customReq.protocolSteps,
      residualRisks: ["Modeled power ceiling below 80% at n=96"],
    },
  }));
  const run = await runHardening(
    customBaseline,
    {
      propose,
      plan: async (input) => simulate(input.presetId, input.params),
      simulate: async (input) => simulate(input.presetId, input.params),
      audit: async () => ({ ok: true as const, data: auditOf(true), telemetry }),
    },
    new AbortController().signal,
    () => {},
  );

  expect(propose).toHaveBeenCalledTimes(1);
  expect(propose.mock.calls[0][0].repairFeedback).toContain("n=96");
  expect(run.status).toBe("infeasible");
  expect(run.message).toContain("Best achievable design reached");
});

it("exports canonical alpha-aware maxType1Error in the certificate JSON", () => {
  const customReq: AuditRequest = {
    ...request,
    presetId: "custom",
    params: { ...request.params, alphaThreshold: 0.01 },
  };
  const cert = makeCertificate({
    request: customReq,
    result: { ...baseline.result, power: 0.85, type1Error: 0.0102 },
    audit: auditOf(true),
    auditTelemetry: null,
    compileTelemetry: null,
    history: null,
  });
  expect(cert.criteria.maxType1Error).toBe(0.013);
  expect(cert.criteria.alphaThreshold).toBe(0.01);
});

it("rejects proposals with cross-step sample-size contradictions and feeds them back for repair", async () => {
  const targetParams = {
    ...preset.params,
    replicatesPerGroup: 61,
    randomizedLayout: true,
    blockedByBatch: true,
    excludeEdgeWells: true,
  };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>()
    .mockResolvedValueOnce({
      ok: true,
      telemetry,
      data: {
        summary: "Updated layout only",
        turnRationale: "Raised n to 61",
        simulationSpec: targetParams,
        protocolSteps: [
          { stepId: "prep", stage: "prep", action: "keep", hardenedText: "Prepare 17 standards per group.", mitigatesGateIds: [] },
          { stepId: "layout", stage: "layout", action: "modify", hardenedText: "Allocate 61 per group.", mitigatesGateIds: [] },
          { stepId: "analysis", stage: "analysis", action: "modify", hardenedText: "Analyze 61 per group at alpha 0.05.", mitigatesGateIds: [] },
        ],
        residualRisks: [],
      },
    })
    .mockResolvedValueOnce({
      ok: true,
      telemetry,
      data: {
        summary: "Updated prep to match n=61",
        turnRationale: "Fixed contradiction",
        simulationSpec: targetParams,
        protocolSteps: [
          { stepId: "prep", stage: "prep", action: "modify", hardenedText: "Prepare 61 standards per group.", mitigatesGateIds: [] },
        ],
        residualRisks: [],
      },
    });
  const audit = vi.fn<(input: AuditRequest) => Promise<AuditEnvelope>>(async () => ({ ok: true as const, data: auditOf(true), telemetry }));
  const run = await runHardening(
    baseline,
    { propose, audit, simulate: async (input) => simulate(input.presetId, input.params) },
    new AbortController().signal,
    () => {},
  );

  expect(run.turns[0].applied).toBe(false);
  expect(run.turns[0].consistencyIssues?.[0]).toContain("17 per group");
  expect(propose.mock.calls[1][0].repairFeedback).toContain("Cross-step consistency check failed");
  expect(run.status).toBe("verified");
  expect(run.turns).toHaveLength(2);
});

it("caps replicatesPerGroup at maxReplicatesPerGroup and reports infeasible at the budget", async () => {
  const customParams = {
    ...preset.params,
    replicatesPerGroup: 10,
    assumedEffectSize: 0.45,
    alphaThreshold: 0.01,
    randomizedLayout: true,
    blockedByBatch: true,
    excludeEdgeWells: true,
  };
  const customReq: AuditRequest = {
    presetId: "custom",
    params: customParams,
    protocolSteps: [
      { stepId: "layout", stage: "layout", action: "keep", hardenedText: "Allocate 24 per group.", mitigatesGateIds: [] },
    ],
  };
  const customBaseline = {
    request: customReq,
    result: simulate("custom", customParams),
    audit: auditOf(false),
  };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => ({
    ok: true,
    telemetry,
    data: {
      summary: "Attempted n=60",
      turnRationale: "Wanted higher power",
      simulationSpec: { ...customParams, replicatesPerGroup: 60 },
      protocolSteps: [
        { stepId: "layout", stage: "layout", action: "modify", hardenedText: "Allocate 24 per group.", mitigatesGateIds: [] },
      ],
      residualRisks: [],
    },
  }));
  const run = await runHardening(
    customBaseline,
    {
      propose,
      plan: async (input) => simulate(input.presetId, input.params),
      simulate: async (input) => simulate(input.presetId, input.params),
      audit: async () => ({ ok: true as const, data: auditOf(true), telemetry }),
    },
    new AbortController().signal,
    () => {},
    undefined,
    { maxReplicatesPerGroup: 24 },
  );

  expect(run.status).toBe("infeasible");
  expect(run.turns[0].request.params.replicatesPerGroup).toBe(24);
  expect(run.message).toContain("n=24");
});

it("locks nonBiological across turns and syncs hygiene toggles when statistical targets are already met", async () => {
  const ledParams = {
    ...preset.params,
    replicatesPerGroup: 48,
    assumedEffectSize: 0.8,
    edgeEffectDriftPct: 0,
    pipettingVariancePct: 0,
    alphaThreshold: 0.04,
    randomizedLayout: true,
    blockedByBatch: true,
    excludeEdgeWells: false,
    multipleTestingCorrection: "none" as const,
  };
  const ledRequest: AuditRequest = {
    presetId: "custom",
    params: ledParams,
    protocolSteps: [
      {
        stepId: "led-1",
        stage: "layout",
        action: "keep",
        hardenedText: "Compare two LED brands with 48 independent units per group. Randomized and blocked.",
        mitigatesGateIds: [],
      },
    ],
  };
  const ledBaseline = {
    request: ledRequest,
    result: simulate("custom", ledParams),
    audit: auditOf(false),
  };
  const propose = vi.fn<(input: HardenRequest) => Promise<ProtocolEnvelope>>(async () => ({
    ok: true,
    telemetry,
    data: {
      summary: "Sync BH-FDR and edge exclusion",
      turnRationale: "Align config with hygiene prose",
      simulationSpec: {
        ...ledParams,
        excludeEdgeWells: true,
        multipleTestingCorrection: "bh-fdr",
      },
      protocolSteps: [
        {
          stepId: "led-1",
          stage: "layout",
          action: "modify",
          hardenedText: "Compare two LED brands with 48 independent units per group. Exclude plate edge wells. Apply BH-FDR.",
          mitigatesGateIds: [],
        },
      ],
      residualRisks: [],
    },
  }));
  const audit = vi.fn<(input: AuditRequest) => Promise<AuditEnvelope>>(async () => ({ ok: true as const, data: auditOf(true), telemetry }));
  const run = await runHardening(
    ledBaseline,
    { propose, audit, simulate: async (input) => simulate(input.presetId, input.params) },
    new AbortController().signal,
    () => {},
  );

  expect(run.status).toBe("verified");
  expect(run.turns[0].request.nonBiological).toBe(true);
  expect(run.turns[0].request.params.excludeEdgeWells).toBe(true);
  expect(run.turns[0].request.params.multipleTestingCorrection).toBe("bh-fdr");
  expect(audit.mock.calls[0][0].nonBiological).toBe(true);
});
