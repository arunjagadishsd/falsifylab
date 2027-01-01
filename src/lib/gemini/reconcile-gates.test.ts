import { describe, expect, it } from "vitest";
import { gateIds, type AuditRequest, type AuditResult } from "../contracts";
import { presets } from "../presets";
import {
  isNonBiologicalProtocol,
  NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS,
  reconcileAuditGates,
} from "./reconcile-gates";

function emptyAudit(): AuditResult {
  return {
    passRate: 0,
    gates: gateIds.map((gateId) => ({
      gateId,
      passed: false,
      value: 0.1,
      confidence: 0.8,
      evidence: null,
    })),
  };
}

describe("reconcileAuditGates", () => {
  it("reconciles explicit positive protocol safeguards and attaches quoted evidence", () => {
    const request: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 24,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
        alphaThreshold: 0.01,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "s1",
          stage: "layout",
          action: "keep",
          hardenedText:
            "Include positive control and negative control; exclude edge wells; n=24 independent cell cultures per group.",
          mitigatesGateIds: [],
        },
        {
          stepId: "s2",
          stage: "analysis",
          action: "keep",
          hardenedText:
            "Effect size d=0.65 is justified from pilot data. No multiple comparisons are performed.",
          mitigatesGateIds: [],
        },
      ],
    };

    const reconciled = reconcileAuditGates(emptyAudit(), request);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("effect_size_justified")?.passed).toBe(true);
    expect(byId.get("effect_size_justified")?.evidence).toContain("d=0.65");
    expect(byId.get("multiple_testing_corrected")?.passed).toBe(true);
    expect(byId.get("multiple_testing_corrected")?.evidence).toContain(
      "No multiple comparisons",
    );
    expect(byId.get("positive_control_present")?.passed).toBe(true);
    expect(byId.get("negative_control_present")?.passed).toBe(true);
    expect(byId.get("has_randomization")?.passed).toBe(true);
    expect(byId.get("batch_effect_blocked")?.passed).toBe(true);
    expect(reconciled.passRate).toBeGreaterThan(0);
  });

  it("never credits negated safeguards such as no positive control or unblinded", () => {
    const request: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        randomizedLayout: false,
        blockedByBatch: false,
        excludeEdgeWells: false,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "s1",
          stage: "layout",
          action: "keep",
          hardenedText:
            "No positive control is included; no negative control; operator is unblinded and layout is not randomized; no stopping rule.",
          mitigatesGateIds: [],
        },
      ],
    };

    const reconciled = reconcileAuditGates(emptyAudit(), request);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("positive_control_present")?.passed).toBe(false);
    expect(byId.get("negative_control_present")?.passed).toBe(false);
    expect(byId.get("operator_blinded")?.passed).toBe(false);
    expect(byId.get("has_randomization")?.passed).toBe(false);
    expect(byId.get("stopping_rule_prespecified")?.passed).toBe(false);
  });

  it("overrides mistaken model passes on explicit negations like 'No pilot data or power calculation'", () => {
    const noisyModelAudit: AuditResult = {
      passRate: 1,
      gates: gateIds.map((gateId) => ({
        gateId,
        passed: true,
        value: 0.92,
        confidence: 0.9,
        evidence: null,
      })),
    };
    const coatingsRequest: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 12,
        assumedEffectSize: 0.45,
        alphaThreshold: 0.01,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: false,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "c1",
          stage: "layout",
          action: "keep",
          hardenedText:
            "We compared two coatings on a 96-well plate using 12 independent specimens per group. Random allocation across wells, balanced by batch. No blinding.",
          mitigatesGateIds: [],
        },
        {
          stepId: "c2",
          stage: "analysis",
          action: "keep",
          hardenedText:
            "Two-sided Welch test, alpha 0.01, assumed Cohen d = 0.45. No pilot data or power calculation. No exclusions.",
          mitigatesGateIds: [],
        },
      ],
    };

    expect(isNonBiologicalProtocol(coatingsRequest)).toBe(true);
    expect(isNonBiologicalProtocol({ presetId: "cell-viability", protocolSteps: presets[0].protocolSteps })).toBe(false);

    const reconciled = reconcileAuditGates(noisyModelAudit, coatingsRequest);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("power_calculation_present")?.passed).toBe(false);
    expect(byId.get("power_calculation_present")?.evidence).toContain("Contradicted by protocol");
    expect(byId.get("effect_size_justified")?.passed).toBe(false);
    expect(byId.get("effect_size_justified")?.evidence).toContain("Contradicted by protocol");
    expect(byId.get("operator_blinded")?.passed).toBe(false);
    expect(byId.get("analysis_blinded")?.passed).toBe(false);
    expect(byId.get("exclusion_logging_required")?.passed).toBe(false);

    for (const bioGate of NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS) {
      expect(byId.get(bioGate)?.passed).toBe(false);
      expect(byId.get(bioGate)?.evidence).toContain("Not applicable to non-biological protocol");
    }
  });
});
