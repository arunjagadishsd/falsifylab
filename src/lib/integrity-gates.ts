import type { GateId, GateGroup, IntegrityGate, Stage } from "./contracts";

interface NoulGateDefinition extends IntegrityGate {
  kind: "noul";
  trueDescription: string;
  falseDescription: string;
}

interface ScoreGateDefinition extends IntegrityGate {
  kind: "score";
  scoreCriteria: readonly [string, string, string, string];
}

export type IntegrityGateDefinition = NoulGateDefinition | ScoreGateDefinition;

function noul(
  id: GateId,
  group: GateGroup,
  stage: Stage,
  label: string,
  instruction: string,
  trueDescription: string,
  falseDescription: string,
): NoulGateDefinition {
  return { id, group, stage, label, instruction, kind: "noul", trueDescription, falseDescription };
}

function score(
  id: GateId,
  group: GateGroup,
  stage: Stage,
  label: string,
  instruction: string,
  scoreCriteria: readonly [string, string, string, string],
): ScoreGateDefinition {
  return { id, group, stage, label, instruction, kind: "score", scoreCriteria };
}

/**
 * All 35 atomic preclinical methodological integrity gates, grouped exactly as
 * defined in the shared contract. Evaluation is strictly methodological.
 */
export const integrityGates: readonly IntegrityGateDefinition[] = [
  // Randomization & Blinding (7)
  noul(
    "has_randomization",
    "randomization",
    "layout",
    "Randomized assignment",
    "Does the preclinical protocol explicitly randomize sample or well positions across groups?",
    "Explicit random or block-random assignment is described.",
    "Positions are fixed, sequential, or randomization is unmentioned.",
  ),
  noul(
    "plate_edge_randomized",
    "randomization",
    "layout",
    "Edge positions randomized",
    "Are plate edge and interior positions randomized or balanced across groups?",
    "Edge and interior positions are randomized or balanced between groups.",
    "Edge positions are fixed to one group or assignment is unmentioned.",
  ),
  noul(
    "treatment_order_randomized",
    "randomization",
    "treatment",
    "Treatment order randomized",
    "Is the order of treatment or sample processing randomized?",
    "Processing order is explicitly randomized across groups.",
    "Processing order is fixed, grouped, or unmentioned.",
  ),
  noul(
    "operator_blinded",
    "randomization",
    "treatment",
    "Operator blinded",
    "Is the operator blinded to group allocation during treatment or measurement?",
    "Operator blinding to group identity is explicitly described.",
    "Operator blinding is absent or unmentioned.",
  ),
  noul(
    "analysis_blinded",
    "randomization",
    "analysis",
    "Analysis blinded",
    "Is group identity concealed during outcome measurement or analysis?",
    "Group identity is concealed during measurement or analysis.",
    "Analysis is unblinded or blinding is unmentioned.",
  ),
  noul(
    "allocation_concealed",
    "randomization",
    "layout",
    "Allocation concealed",
    "Is group allocation concealed until assignment to prevent selection bias?",
    "Allocation is concealed until assignment is fixed.",
    "Allocation is open, predictable, or unmentioned.",
  ),
  score(
    "blinding_rigor_score",
    "randomization",
    "analysis",
    "Blinding rigor",
    "Rate blinding rigor across treatment, measurement, and analysis.",
    [
      "0: No blinding described",
      "1: Blinding mentioned without defining who is blinded",
      "2: Operator or analyst blinding specified for one stage",
      "3: Operator, measurement, and analyst blinding all specified",
    ],
  ),

  // Sample Size & Power (7)
  noul(
    "sample_size_stated",
    "power",
    "layout",
    "Sample size stated",
    "Does the protocol state the number of replicates or sample size per group?",
    "A numeric sample size or replicate count per group is stated.",
    "Sample size or replicate count is absent.",
  ),
  noul(
    "power_calculation_present",
    "power",
    "analysis",
    "Power calculation present",
    "Does the protocol report an a priori power or sample-size calculation?",
    "An a priori power or sample-size calculation is described.",
    "No power or sample-size calculation is described.",
  ),
  noul(
    "alpha_threshold_stated",
    "power",
    "analysis",
    "Alpha threshold stated",
    "Is the significance threshold alpha explicitly stated?",
    "An explicit alpha threshold is stated.",
    "The significance threshold is unstated or ambiguous.",
  ),
  noul(
    "effect_size_justified",
    "power",
    "analysis",
    "Effect size justified",
    "Is the assumed effect size justified from prior data or pilot work?",
    "The assumed effect size has a stated prior-data or pilot justification.",
    "The effect size is assumed without justification.",
  ),
  noul(
    "replicates_type_distinguished",
    "power",
    "analysis",
    "Replicate types distinguished",
    "Are technical and biological replicates distinguished?",
    "Technical and biological replicates are explicitly distinguished.",
    "Replicate types are not distinguished.",
  ),
  noul(
    "attrition_margin_included",
    "power",
    "layout",
    "Attrition margin included",
    "Does the sample size include an allowance for attrition or excluded samples?",
    "A sample-size margin for attrition or exclusions is specified.",
    "No attrition or exclusion margin is included.",
  ),
  score(
    "statistical_power_adequacy",
    "power",
    "analysis",
    "Statistical power adequacy",
    "Rate the statistical power adequacy of the planned design.",
    [
      "0: No power estimate or severely underpowered design",
      "1: Stated sample size with unclear or weak power basis",
      "2: Power calculation present but assumptions or margin incomplete",
      "3: Explicit power calculation with justified effect size and adequate N",
    ],
  ),

  // Controls & Reagents (7)
  noul(
    "negative_control_present",
    "controls",
    "layout",
    "Negative control present",
    "Does the protocol include a negative control?",
    "A negative control condition is explicitly included.",
    "A negative control is absent or omitted.",
  ),
  noul(
    "positive_control_present",
    "controls",
    "layout",
    "Positive control present",
    "Does the protocol include a positive control?",
    "A positive control condition is explicitly included.",
    "A positive control is absent or omitted.",
  ),
  noul(
    "vehicle_control_matched",
    "controls",
    "layout",
    "Vehicle control matched",
    "Is the vehicle or solvent control matched to the treatment formulation?",
    "A matched vehicle or solvent control is described.",
    "Vehicle control is unmatched, absent, or unmentioned.",
  ),
  noul(
    "reagent_catalog_listed",
    "controls",
    "prep",
    "Reagent catalog listed",
    "Are reagent catalog identifiers listed?",
    "Catalog identifiers are recorded for reagents.",
    "Reagent catalog identifiers are missing.",
  ),
  noul(
    "reagent_lot_authenticated",
    "controls",
    "prep",
    "Reagent lot authenticated",
    "Are reagent lot numbers authenticated or recorded for traceability?",
    "Reagent lot numbers are authenticated or recorded.",
    "Reagent lot traceability is missing or unmentioned.",
  ),
  noul(
    "cell_or_strain_verified",
    "controls",
    "prep",
    "Cell or strain verified",
    "Is the cell line or strain identity verified or recorded?",
    "Cell line or strain identity verification is described.",
    "Cell line or strain identity is unverified or unmentioned.",
  ),
  score(
    "reagent_traceability_score",
    "controls",
    "prep",
    "Reagent traceability",
    "Rate reagent and material traceability.",
    [
      "0: No reagent identity or source details",
      "1: Reagent names listed without catalog or lot traceability",
      "2: Catalog or lot records present for some reagents",
      "3: Catalog, lot, and identity verification complete for all reagents",
    ],
  ),

  // Confounders & Stopping Rules (7)
  noul(
    "edge_wells_mitigated",
    "confounders",
    "layout",
    "Edge wells mitigated",
    "Are plate edge-effect confounders avoided, blocked, or mitigated?",
    "Edge effects are excluded, blocked, or otherwise mitigated.",
    "Edge effects are unmitigated or unmentioned.",
  ),
  noul(
    "batch_effect_blocked",
    "confounders",
    "layout",
    "Batch effect blocked",
    "Are batch and processing-day effects blocked or balanced across groups?",
    "Batch or processing-day effects are blocked or balanced across groups.",
    "Groups are confounded with batch or blocking is unmentioned.",
  ),
  noul(
    "incubator_position_rotated",
    "confounders",
    "treatment",
    "Incubator position rotated",
    "Is incubator or plate position rotated or randomized to mitigate positional drift?",
    "Incubator or plate positions are rotated or randomized.",
    "Positions are fixed or rotation is unmentioned.",
  ),
  noul(
    "pipetting_order_varied",
    "confounders",
    "treatment",
    "Pipetting order varied",
    "Is pipetting or processing order varied or randomized across groups?",
    "Pipetting or processing order is varied or randomized.",
    "Order is fixed, grouped, or unmentioned.",
  ),
  noul(
    "stopping_rule_prespecified",
    "confounders",
    "readout",
    "Stopping rule prespecified",
    "Is a data-collection or measurement stopping rule prespecified?",
    "A stopping rule for measurement or data collection is prespecified.",
    "No stopping rule is stated or measurement ends subjectively.",
  ),
  noul(
    "outlier_criteria_prespecified",
    "confounders",
    "analysis",
    "Outlier criteria prespecified",
    "Are outlier handling and exclusion criteria prespecified?",
    "Outlier identification and exclusion criteria are prespecified.",
    "Outlier criteria are absent or chosen after seeing data.",
  ),
  score(
    "confounder_isolation_score",
    "confounders",
    "layout",
    "Confounder isolation",
    "Rate how well the protocol isolates batch, edge, order, and operator confounders.",
    [
      "0: Major unmitigated confounders",
      "1: Partial awareness without mitigation steps",
      "2: Mitigation present for some confounders",
      "3: Blocking, randomization, and blinding address all listed confounders",
    ],
  ),

  // Data & Bias Hygiene (7)
  noul(
    "multiple_testing_corrected",
    "data",
    "analysis",
    "Multiple testing corrected",
    "Is a multiple-testing correction planned when multiple comparisons are made?",
    "A multiple-testing correction is planned for multiple comparisons.",
    "Multiple comparisons are unadjusted or correction is unmentioned.",
  ),
  noul(
    "missing_data_rule_stated",
    "data",
    "analysis",
    "Missing data rule stated",
    "Is a rule for missing data or excluded observations stated?",
    "A rule for missing data or excluded observations is stated.",
    "Missing or excluded observations are handled without a stated rule.",
  ),
  noul(
    "raw_data_plan_stated",
    "data",
    "readout",
    "Raw data plan stated",
    "Is a plan to retain or archive raw data stated?",
    "A raw-data retention or archiving plan is stated.",
    "Raw-data retention or archiving is unmentioned.",
  ),
  noul(
    "exclusion_logging_required",
    "data",
    "analysis",
    "Exclusion logging required",
    "Does the protocol require logging exclusions with reasons?",
    "Exclusions must be logged with reasons.",
    "Exclusions are not logged or reasons are unmentioned.",
  ),
  noul(
    "units_normalized",
    "data",
    "readout",
    "Units normalized",
    "Are measurement units normalized or explicitly defined?",
    "Measurement units are normalized or explicitly defined.",
    "Units are ambiguous or not normalized.",
  ),
  noul(
    "replicate_nesting_respected",
    "data",
    "analysis",
    "Replicate nesting respected",
    "Are replicate nesting or hierarchical structure respected in analysis?",
    "Analysis respects replicate nesting or hierarchical structure.",
    "Replicates are treated as independent or nesting is unmentioned.",
  ),
  score(
    "reproducibility_readiness_score",
    "data",
    "analysis",
    "Reproducibility readiness",
    "Rate overall data and bias-hygiene readiness for reproduction.",
    [
      "0: No data hygiene or bias controls",
      "1: Isolated hygiene practices mentioned",
      "2: Most data and bias-hygiene practices present",
      "3: Raw data, exclusions, corrections, and nesting fully specified",
    ],
  ),
];

export const integrityGateById: ReadonlyMap<GateId, IntegrityGateDefinition> = new Map(
  integrityGates.map((gate) => [gate.id, gate]),
);

export type DecisionQuestion =
  | {
      type: "noul";
      instructions: string;
      criteria: { true_description: string; false_description: string };
    }
  | {
      type: "score";
      instructions: string;
      criteria: string[];
    };

export type DecisionQuestions = Record<string, DecisionQuestion>;

export function buildDecisionQuestions(): DecisionQuestions {
  const questions: DecisionQuestions = {};
  for (const gate of integrityGates) {
    if (gate.kind === "noul") {
      questions[gate.id] = {
        type: "noul",
        instructions: gate.instruction,
        criteria: {
          true_description: gate.trueDescription,
          false_description: gate.falseDescription,
        },
      };
    } else {
      questions[gate.id] = {
        type: "score",
        instructions: gate.instruction,
        criteria: [...gate.scoreCriteria],
      };
    }
  }
  return questions;
}
