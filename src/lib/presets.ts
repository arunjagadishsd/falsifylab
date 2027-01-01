import type { GateId, Preset, ProtocolStep, Stage } from "./contracts";

function step(stage: Stage, text: string, mitigatesGateIds: GateId[]): ProtocolStep {
  return { stepId: stage, stage, action: "keep", hardenedText: text, mitigatesGateIds };
}

export const presets: readonly Preset[] = [
  {
    id: "cell-viability",
    title: "96-well cell-viability assay",
    shortTitle: "Cell viability",
    description: "A fixed plate layout puts the treatment group on drift-prone edge wells.",
    flaws: ["Fixed edge layout", "Four replicates per group", "Reagent lot unverified"],
    params: {
      replicatesPerGroup: 4,
      assumedEffectSize: 0.8,
      edgeEffectDriftPct: 18,
      pipettingVariancePct: 10,
      randomizedLayout: false,
      blockedByBatch: false,
      excludeEdgeWells: false,
      alphaThreshold: 0.05,
      multipleTestingCorrection: "none",
    },
    protocolSteps: [
      step("prep", "Prepare assay material. Reagent catalog and lot are not recorded.", ["reagent_catalog_listed", "reagent_lot_authenticated", "cell_or_strain_verified"]),
      step("layout", "Place four controls in interior wells and four treatment replicates in edge wells. Use the same fixed positions on each plate.", ["has_randomization", "edge_wells_mitigated", "sample_size_stated", "batch_effect_blocked"]),
      step("treatment", "Run the control group first and label plates by group.", ["treatment_order_randomized", "operator_blinded", "vehicle_control_matched"]),
      step("readout", "Record the endpoint response. No positive-control readout is specified.", ["positive_control_present", "raw_data_plan_stated"]),
      step("analysis", "Compare groups using a two-sided Welch test at alpha 0.05. No advance power calculation.", ["alpha_threshold_stated", "power_calculation_present", "statistical_power_adequacy", "analysis_blinded"]),
    ],
  },
  {
    id: "pcr-amplification",
    title: "PCR amplification protocol",
    shortTitle: "PCR amplification",
    description: "Different processing batches carry the control and treatment groups.",
    flaws: ["Batch confounding", "Negative control missing", "Unblinded readout"],
    params: {
      replicatesPerGroup: 8,
      assumedEffectSize: 0.9,
      edgeEffectDriftPct: 5,
      pipettingVariancePct: 12,
      randomizedLayout: false,
      blockedByBatch: false,
      excludeEdgeWells: false,
      alphaThreshold: 0.05,
      multipleTestingCorrection: "none",
    },
    protocolSteps: [
      step("prep", "Use a reference positive control. A negative control is not specified.", ["negative_control_present", "positive_control_present"]),
      step("layout", "Allocate eight per group. Put all controls in one processing batch and all treatments in another.", ["batch_effect_blocked", "allocation_concealed", "sample_size_stated"]),
      step("treatment", "Prepare groups sequentially in visibly labeled batches.", ["operator_blinded", "pipetting_order_varied"]),
      step("readout", "Record normalized endpoint units with treatment labels visible.", ["units_normalized", "analysis_blinded"]),
      step("analysis", "Compare group endpoints at alpha 0.05. Archive the group summaries.", ["alpha_threshold_stated", "raw_data_plan_stated", "replicate_nesting_respected"]),
    ],
  },
  {
    id: "yeast-growth",
    title: "Yeast growth-curve dose response",
    shortTitle: "Yeast growth curve",
    description: "Surviving observations dominate the endpoint comparison.",
    flaws: ["Survivorship bias", "Uneven replicates", "No stopping rule"],
    params: {
      replicatesPerGroup: 6,
      assumedEffectSize: 1,
      edgeEffectDriftPct: 12,
      pipettingVariancePct: 8,
      randomizedLayout: true,
      blockedByBatch: false,
      excludeEdgeWells: false,
      alphaThreshold: 0.05,
      multipleTestingCorrection: "none",
    },
    protocolSteps: [
      step("prep", "Record the strain ID and match vehicle across measured groups.", ["cell_or_strain_verified", "vehicle_control_matched"]),
      step("layout", "Randomize positions. Plan six controls and ten treatment observations across dose groups.", ["has_randomization", "sample_size_stated", "attrition_margin_included"]),
      step("treatment", "Retain responses from wells with visible growth. Discard other wells without logging reasons.", ["missing_data_rule_stated", "exclusion_logging_required"]),
      step("readout", "Continue measurement until the curves appear to plateau. No stopping rule is specified.", ["stopping_rule_prespecified", "units_normalized"]),
      step("analysis", "Compare surviving endpoint observations. Treat dose comparisons as independent unadjusted tests.", ["outlier_criteria_prespecified", "multiple_testing_corrected", "replicate_nesting_respected"]),
    ],
  },
];
