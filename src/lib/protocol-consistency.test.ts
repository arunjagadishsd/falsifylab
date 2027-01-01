import { describe, expect, it } from "vitest";
import { presets } from "./presets";
import { validateCrossStepConsistency } from "./protocol-consistency";

describe("validateCrossStepConsistency", () => {
  it("flags the exact Quartz-17 prep vs layout/analysis sample-size contradiction", () => {
    const params = { ...presets[0].params, replicatesPerGroup: 61, alphaThreshold: 0.01 };
    const issues = validateCrossStepConsistency(params, [
      {
        stepId: "prep",
        stage: "prep",
        action: "keep",
        hardenedText: "Prepare 17 independent standards per group.",
        mitigatesGateIds: [],
      },
      {
        stepId: "layout",
        stage: "layout",
        action: "modify",
        hardenedText: "Allocate 61 per group across randomized blocked plates.",
        mitigatesGateIds: [],
      },
      {
        stepId: "analysis",
        stage: "analysis",
        action: "modify",
        hardenedText: "Analyze 61 per group at alpha 0.01.",
        mitigatesGateIds: [],
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('Stage "prep"');
    expect(issues[0]).toContain("17 per group");
    expect(issues[0]).toContain("replicatesPerGroup=61");
  });

  it("ignores explicit historical/baseline comparison clauses", () => {
    const params = { ...presets[0].params, replicatesPerGroup: 61, alphaThreshold: 0.01 };
    const issues = validateCrossStepConsistency(params, [
      {
        stepId: "layout",
        stage: "layout",
        action: "modify",
        hardenedText:
          "Increased from 17 to 61 independent standards per group. Analyze n=61 at alpha 0.01.",
        mitigatesGateIds: [],
      },
    ]);

    expect(issues).toEqual([]);
  });

  it("returns no issues when all stages match replicatesPerGroup and alphaThreshold", () => {
    const params = { ...presets[0].params, replicatesPerGroup: 61, alphaThreshold: 0.01 };
    const issues = validateCrossStepConsistency(params, [
      {
        stepId: "prep",
        stage: "prep",
        action: "modify",
        hardenedText: "Prepare 61 independent standards per group.",
        mitigatesGateIds: [],
      },
      {
        stepId: "analysis",
        stage: "analysis",
        action: "modify",
        hardenedText: "Run two-sided Welch test with n=61 per group at alpha = 0.01.",
        mitigatesGateIds: [],
      },
    ]);

    expect(issues).toEqual([]);
  });

  it("flags an alpha mismatch between protocol text and simulationSpec", () => {
    const params = { ...presets[0].params, replicatesPerGroup: 61, alphaThreshold: 0.01 };
    const issues = validateCrossStepConsistency(params, [
      {
        stepId: "analysis",
        stage: "analysis",
        action: "modify",
        hardenedText: "Run Welch test with n=61 per group at alpha 0.05.",
        mitigatesGateIds: [],
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("alpha=0.05");
    expect(issues[0]).toContain("alphaThreshold=0.01");
  });

  it("flags BH-FDR and exclude-edge prose contradicting simulationSpec metadata", () => {
    const params = {
      ...presets[0].params,
      replicatesPerGroup: 26,
      alphaThreshold: 0.05,
      excludeEdgeWells: false,
      multipleTestingCorrection: "none" as const,
    };
    const issues = validateCrossStepConsistency(params, [
      {
        stepId: "layout",
        stage: "layout",
        action: "modify",
        hardenedText: "Exclude plate edge wells. Allocate 26 per group.",
        mitigatesGateIds: [],
      },
      {
        stepId: "analysis",
        stage: "analysis",
        action: "modify",
        hardenedText: "Apply BH-FDR correction at alpha 0.05 for n=26.",
        mitigatesGateIds: [],
      },
    ]);

    expect(issues).toHaveLength(2);
    expect(issues.some((m) => m.includes("excludeEdgeWells=false"))).toBe(true);
    expect(issues.some((m) => m.includes("multipleTestingCorrection=none"))).toBe(true);

    const alignedIssues = validateCrossStepConsistency(
      { ...params, excludeEdgeWells: true, multipleTestingCorrection: "bh-fdr" },
      [
        {
          stepId: "layout",
          stage: "layout",
          action: "modify",
          hardenedText: "Exclude plate edge wells. Allocate 26 per group.",
          mitigatesGateIds: [],
        },
        {
          stepId: "analysis",
          stage: "analysis",
          action: "modify",
          hardenedText: "Apply BH-FDR correction at alpha 0.05 for n=26.",
          mitigatesGateIds: [],
        },
      ],
    );
    expect(alignedIssues).toEqual([]);
  });
});
