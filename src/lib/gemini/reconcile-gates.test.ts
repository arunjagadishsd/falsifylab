import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { gateIds, type AuditRequest, type AuditResult } from "../contracts";
import { presets } from "../presets";
import {
  isNonBiologicalProtocol,
  isNonPlateProtocol,
  NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS,
  PLATE_ONLY_GATE_IDS,
  reconcileAuditGates,
} from "./reconcile-gates";
import { gateHardeningBriefs } from "./protocol";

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
      expect(byId.get(bioGate)?.applicable).toBe(false);
      expect(byId.get(bioGate)?.source).toBe("not_applicable");
      expect(byId.get(bioGate)?.evidence).toContain("Not applicable to non-biological protocol");
    }
  });

  it("rejects bare imperative promise placeholders even when the model awards 99% confidence", () => {
    const modelPassAudit: AuditResult = {
      passRate: 1,
      gates: gateIds.map((gateId) => ({
        gateId,
        passed: true,
        value: 0.99,
        confidence: 0.99,
        evidence: null,
      })),
    };
    const promiseRequest: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 61,
        alphaThreshold: 0.01,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "s1",
          stage: "analysis",
          action: "modify",
          hardenedText:
            "Prespecify objective outlier criteria. State prespecified missing-data rule. Prespecify fixed readout stopping rule/timepoint.",
          mitigatesGateIds: [],
        },
      ],
    };

    const reconciled = reconcileAuditGates(modelPassAudit, promiseRequest);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("outlier_criteria_prespecified")?.passed).toBe(false);
    expect(byId.get("outlier_criteria_prespecified")?.evidence).toContain("Placeholder instruction only");
    expect(byId.get("missing_data_rule_stated")?.passed).toBe(false);
    expect(byId.get("missing_data_rule_stated")?.evidence).toContain("Placeholder instruction only");
    expect(byId.get("stopping_rule_prespecified")?.passed).toBe(false);
    expect(byId.get("stopping_rule_prespecified")?.evidence).toContain("Placeholder instruction only");
  });

  it("passes concrete operational rules with deterministic quoted evidence", () => {
    const concreteRequest: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 61,
        alphaThreshold: 0.01,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "s1",
          stage: "readout",
          action: "modify",
          hardenedText:
            "Stopping rule: fixed readout after all 61 replicates; no peeking. Outlier rule: retain all points unless pre-run QC/hardware fault.",
          mitigatesGateIds: [],
        },
        {
          stepId: "s2",
          stage: "analysis",
          action: "modify",
          hardenedText:
            "Missing-data rule: complete-case QC-flagged set; no outcome drops. Raw-data plan: archive immutable raw files and script with checksums.",
          mitigatesGateIds: [],
        },
      ],
    };

    const reconciled = reconcileAuditGates(emptyAudit(), concreteRequest);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("stopping_rule_prespecified")?.passed).toBe(true);
    expect(byId.get("stopping_rule_prespecified")?.source).toBe("deterministic");
    expect(byId.get("outlier_criteria_prespecified")?.passed).toBe(true);
    expect(byId.get("outlier_criteria_prespecified")?.source).toBe("deterministic");
    expect(byId.get("missing_data_rule_stated")?.passed).toBe(true);
    expect(byId.get("missing_data_rule_stated")?.source).toBe("deterministic");
    expect(byId.get("raw_data_plan_stated")?.passed).toBe(true);
    expect(byId.get("raw_data_plan_stated")?.source).toBe("deterministic");
  });

  it("preserves uncontradicted Decision 2 model judgments as model-sourced while rejecting explicit contradictions", () => {
    const modelPassAudit: AuditResult = {
      passRate: 1,
      gates: gateIds.map((gateId) => ({
        gateId,
        passed: true,
        value: 0.9,
        confidence: 0.9,
        evidence: null,
      })),
    };
    const novelQuartz: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 17,
        assumedEffectSize: 0.65,
        alphaThreshold: 0.01,
        randomizedLayout: false,
        blockedByBatch: false,
        excludeEdgeWells: false,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "q1",
          stage: "layout",
          action: "keep",
          hardenedText:
            "Measurements ceased once all 17 quartz standards finished. No stopping rule.",
          mitigatesGateIds: [],
        },
      ],
    };

    const result = reconcileAuditGates(modelPassAudit, novelQuartz);
    const byId = new Map(result.gates.map((gate) => [gate.gateId, gate]));
    // Uncontradicted novel phrasing passed by Decision 2 is preserved (no catch-all regex veto)
    expect(byId.get("raw_data_plan_stated")?.passed).toBe(true);
    expect(byId.get("raw_data_plan_stated")?.source).toBe("model");
    // Explicit contradiction is still deterministically rejected with confidence cleared
    expect(byId.get("stopping_rule_prespecified")?.passed).toBe(false);
    expect(byId.get("stopping_rule_prespecified")?.source).toBe("deterministic");
    expect(byId.get("stopping_rule_prespecified")?.confidence).toBeNull();
    expect(byId.get("stopping_rule_prespecified")?.evidence).toContain("Contradicted by protocol");
  });

  it("handles the non-biological LED experiment with lumens, pilot effect size, and dropout buffer", () => {
    const ledRequest: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 26,
        assumedEffectSize: 0.8,
        alphaThreshold: 0.05,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: false,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "led-1",
          stage: "layout",
          action: "keep",
          hardenedText:
            "Compare two LED brands with 26 independent units per group. Randomized positions and batch blocking. Two-unit dropout buffer within n=26.",
          mitigatesGateIds: [],
        },
        {
          stepId: "led-2",
          stage: "readout",
          action: "keep",
          hardenedText: "Brightness measured in lumens. Effect size d=0.8 derived from a pilot.",
          mitigatesGateIds: [],
        },
      ],
    };

    expect(isNonBiologicalProtocol(ledRequest)).toBe(true);
    const reconciled = reconcileAuditGates(emptyAudit(), ledRequest);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("effect_size_justified")?.passed).toBe(true);
    expect(byId.get("effect_size_justified")?.evidence).toContain("derived from a pilot");
    expect(byId.get("units_normalized")?.passed).toBe(true);
    expect(byId.get("units_normalized")?.evidence).toContain("Brightness measured in lumens");

    for (const bioGate of NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS) {
      expect(byId.get(bioGate)?.applicable).toBe(false);
      expect(byId.get(bioGate)?.source).toBe("not_applicable");
    }
  });

  it("keeps nonBiological: true sticky even if later text mentions reagent or buffer", () => {
    const lockedLed: AuditRequest = {
      presetId: "custom",
      nonBiological: true,
      params: presets[0].params,
      protocolSteps: [
        {
          stepId: "s1",
          stage: "prep",
          action: "modify",
          hardenedText: "Verify optical calibration reagent buffer checklist.",
          mitigatesGateIds: [],
        },
      ],
    };
    expect(isNonBiologicalProtocol(lockedLed)).toBe(true);
    const reconciled = reconcileAuditGates(emptyAudit(), lockedLed);
    for (const bioGate of NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS) {
      expect(reconciled.gates.find((g) => g.gateId === bioGate)?.applicable).toBe(false);
    }
  });

  it("self-consistency contract: every planned-safeguard prompt cue passes reconcileAuditGates", () => {
    const failures: string[] = [];
    for (const brief of Object.values(gateHardeningBriefs)) {
      if (brief.mode !== "planned-safeguard") continue;
      // Skip holistic score rubrics evaluated by the model rather than noul evidence rules
      if (brief.id.endsWith("_score")) continue;
      const req: AuditRequest = {
        presetId: "cell-viability",
        params: {
          ...presets[0].params,
          replicatesPerGroup: 24,
          randomizedLayout: true,
          blockedByBatch: true,
          excludeEdgeWells: true,
          alphaThreshold: 0.01,
          multipleTestingCorrection: "bh-fdr",
        },
        protocolSteps: [
          {
            stepId: "s1",
            stage: brief.stage,
            action: "modify",
            hardenedText: brief.cue,
            mitigatesGateIds: [brief.id],
          },
        ],
      };
      const reconciled = reconcileAuditGates(emptyAudit(), req);
      const gate = reconciled.gates.find((g) => g.gateId === brief.id);
      if (!gate?.passed) {
        failures.push(`${brief.id}: cue="${brief.cue}" -> evidence="${gate?.evidence}"`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("passes slash-joined order safeguards, single two-group comparisons, and credits corroborated model passes", () => {
    const modelPassAudit: AuditResult = {
      passRate: 1,
      gates: gateIds.map((gateId) => ({
        gateId,
        passed: true,
        value: 0.92,
        confidence: 0.9,
        evidence: null,
      })),
    };
    const glassReq: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 25,
        alphaThreshold: 0.01,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "g1",
          stage: "treatment",
          action: "modify",
          hardenedText:
            "Randomize treatment/processing order; Vary/randomize pipetting order across groups.",
          mitigatesGateIds: [],
        },
        {
          stepId: "g2",
          stage: "analysis",
          action: "modify",
          hardenedText: "One primary outcome and one two-group comparison at alpha 0.01.",
          mitigatesGateIds: [],
        },
      ],
    };

    const reconciled = reconcileAuditGates(modelPassAudit, glassReq);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));
    expect(byId.get("treatment_order_randomized")?.passed).toBe(true);
    expect(byId.get("treatment_order_randomized")?.source).toBe("model");
    expect(byId.get("pipetting_order_varied")?.passed).toBe(true);
    expect(byId.get("pipetting_order_varied")?.source).toBe("model");
    expect(byId.get("multiple_testing_corrected")?.passed).toBe(true);
    expect(byId.get("multiple_testing_corrected")?.source).toBe("model");
  });

  it("rejects bare negative/positive control imperatives while passing concrete reference definitions", () => {
    const bareControls: AuditRequest = {
      presetId: "custom",
      params: presets[0].params,
      protocolSteps: [
        {
          stepId: "c1",
          stage: "prep",
          action: "modify",
          hardenedText: "Include explicit negative control. Include explicit positive control condition.",
          mitigatesGateIds: [],
        },
      ],
    };
    const bareResult = reconcileAuditGates(emptyAudit(), bareControls);
    expect(bareResult.gates.find((g) => g.gateId === "negative_control_present")?.passed).toBe(false);
    expect(bareResult.gates.find((g) => g.gateId === "positive_control_present")?.passed).toBe(false);

    const concreteControls: AuditRequest = {
      presetId: "custom",
      params: presets[0].params,
      protocolSteps: [
        {
          stepId: "c1",
          stage: "prep",
          action: "modify",
          hardenedText:
            "Negative control: include untreated/blank reference baseline group. Positive control: include known-response reference standard group.",
          mitigatesGateIds: [],
        },
      ],
    };
    const concreteResult = reconcileAuditGates(emptyAudit(), concreteControls);
    expect(concreteResult.gates.find((g) => g.gateId === "negative_control_present")?.passed).toBe(true);
    expect(concreteResult.gates.find((g) => g.gateId === "positive_control_present")?.passed).toBe(true);
  });

  it("handles the ceramic-tile audit accurately: local negation, blinded assessor, single comparison, and non-plate N/A gates", () => {
    const modelWrongAudit: AuditResult = {
      passRate: 0.5,
      gates: gateIds.map((gateId) => ({
        gateId,
        passed: gateId === "plate_edge_randomized" || gateId === "power_calculation_present",
        value: gateId === "alpha_threshold_stated" ? 0.01 : 0.9,
        confidence: 1.0,
        evidence: null,
      })),
    };
    const ceramicReq: AuditRequest = {
      presetId: "custom",
      params: {
        ...presets[0].params,
        replicatesPerGroup: 17,
        assumedEffectSize: 0.65,
        alphaThreshold: 0.01,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: false,
        multipleTestingCorrection: "none",
      },
      protocolSteps: [
        {
          stepId: "t1",
          stage: "prep",
          action: "keep",
          hardenedText:
            "Compare two ceramic-tile coatings with 17 independent tiles per group. A blinded assessor measures reflectance.",
          mitigatesGateIds: [],
        },
        {
          stepId: "t2",
          stage: "analysis",
          action: "keep",
          hardenedText:
            "Single primary comparison, Cohen's d = 0.65, significance threshold of 0.01, never loosen alpha. No pilot data.",
          mitigatesGateIds: [],
        },
      ],
    };

    expect(isNonBiologicalProtocol(ceramicReq)).toBe(true);
    expect(isNonPlateProtocol(ceramicReq)).toBe(true);

    const reconciled = reconcileAuditGates(modelWrongAudit, ceramicReq);
    const byId = new Map(reconciled.gates.map((gate) => [gate.gateId, gate]));

    expect(byId.get("alpha_threshold_stated")?.passed).toBe(true);
    expect(byId.get("alpha_threshold_stated")?.confidence).toBeNull();
    expect(byId.get("operator_blinded")?.passed).toBe(true);
    expect(byId.get("multiple_testing_corrected")?.passed).toBe(true);

    for (const plateGate of PLATE_ONLY_GATE_IDS) {
      expect(byId.get(plateGate)?.applicable).toBe(false);
      expect(byId.get(plateGate)?.source).toBe("not_applicable");
    }
    for (const bioGate of NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS) {
      expect(byId.get(bioGate)?.applicable).toBe(false);
      expect(byId.get(bioGate)?.source).toBe("not_applicable");
    }
  });
});
