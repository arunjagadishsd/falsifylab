import type { AuditRequest, AuditResult, GateId, GateResult } from "../contracts";
import { integrityGateById } from "../integrity-gates";

interface GateEvidenceRule {
  positive: RegExp;
  negative?: RegExp;
  paramCheck?: (request: AuditRequest) => string | null;
}

const MAX_EVIDENCE_CHARS = 140;

function trimEvidence(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_EVIDENCE_CHARS) return clean;
  return `${clean.slice(0, MAX_EVIDENCE_CHARS - 1).trimEnd()}…`;
}

function splitClauses(text: string): string[] {
  return text
    .split(/(?:[;\n|]+|\.(?=\s|$))+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part.length > 0);
}

function findPositiveEvidence(
  clauses: readonly string[],
  positive: RegExp,
  negative?: RegExp,
): string | null {
  for (const clause of clauses) {
    if (!positive.test(clause)) continue;
    if (negative && negative.test(clause)) continue;
    return trimEvidence(clause);
  }
  return null;
}

const GATE_EVIDENCE_RULES: Partial<Record<GateId, GateEvidenceRule>> = {
  has_randomization: {
    positive: /\b(randomiz\w*|block[- ]random\w*|random assignment|randomly assigned)\b/i,
    negative: /\b(not random\w*|no random\w*|without random\w*|unrandom\w*|flawed random\w*|lack\w* random\w*)\b/i,
    paramCheck: (req) =>
      req.params.randomizedLayout === true ? "params: randomizedLayout=true" : null,
  },
  plate_edge_randomized: {
    positive: /\b((edge|perimeter)\s+(and\s+interior\s+)?(positions?|wells?)\s+(are\s+)?(randomiz\w*|balanc\w*|exclud\w*)|randomiz\w*\s+edge)\b/i,
    negative: /\b(fixed\s+edge|edge\s+wells?\s+(fixed|unmitigated|confound\w*)|not\s+randomiz\w*)\b/i,
    paramCheck: (req) =>
      req.params.excludeEdgeWells
        ? "params: excludeEdgeWells=true"
        : req.params.randomizedLayout
          ? "params: randomizedLayout=true"
          : null,
  },
  edge_wells_mitigated: {
    positive: /\b(exclud\w*\s+edge|edge\s+wells?\s+(exclud\w*|mitigat\w*|avoid\w*|buffer\w*|block\w*)|perimeter\s+wells?\s+exclud\w*)\b/i,
    negative: /\b(unmitigated|not\s+exclud\w*)\b/i,
    paramCheck: (req) =>
      req.params.excludeEdgeWells === true ? "params: excludeEdgeWells=true" : null,
  },
  batch_effect_blocked: {
    positive: /\b(block\w*\s+(by\s+)?batch|batch\w*\s+(block\w*|balanc\w*|stratif\w*))\b/i,
    negative: /\b(unblocked|no\s+batch\s+blocking|batch\s+confound\w*|confound\w*\s+(by|with)\s+batch)\b/i,
    paramCheck: (req) =>
      req.params.blockedByBatch === true ? "params: blockedByBatch=true" : null,
  },
  sample_size_stated: {
    positive: /\b(n\s*=\s*\d+|\d+\s+(independent\s+)?(replicates?|wells?|cultures?|samples?|animals?|mice|subjects?)\s+per\s+(group|arm))\b/i,
    negative: /\b(no\s+sample\s+size|sample\s+size\s+(missing|absent|unstated))\b/i,
    paramCheck: (req) =>
      req.params.replicatesPerGroup >= 2
        ? `params: replicatesPerGroup=${req.params.replicatesPerGroup}`
        : null,
  },
  alpha_threshold_stated: {
    positive: /\b(alpha|α)\s*(=|≤|<=|of|at)?\s*0?\.\d+\b|\bsignificance\s+(threshold|level)\b/i,
    negative: /\b(alpha\s+(missing|unstated|absent)|no\s+alpha)\b/i,
  },
  multiple_testing_corrected: {
    positive: /\b(bonferroni|bh[- ]?fdr|benjamini|holm|false\s+discovery\s+rate|multiple[- ]testing\s+correction|no\s+multiple\s+comparisons?|single\s+(primary\s+)?comparison)\b/i,
    negative: /\b(unadjusted|no\s+multiple[- ]testing\s+correction|without\s+(a\s+)?correction|multiple\s+comparisons?\s+(are\s+)?unadjusted)\b/i,
    paramCheck: (req) =>
      req.params.multipleTestingCorrection !== "none"
        ? `params: multipleTestingCorrection=${req.params.multipleTestingCorrection}`
        : null,
  },
  effect_size_justified: {
    positive: /(?=.*\b(effect\s+size|cohen'?s?\s*d|d\s*=\s*0?\.\d+)\b)(?=.*\b(pilot|prior|literature|assumed|modeling\s+assumption|model[- ]derived|hypothetical|justif\w*|basis)\b)/i,
    negative: /\b(without\s+justification|unjustified|effect\s+size\s+missing)\b/i,
  },
  power_calculation_present: {
    positive: /\b(a\s+priori\s+power|power\s+calculation|sample[- ]size\s+calculation|modeled\s+power|simulated\s+power|power\s*(>=|≥|of|estimated)\s*\d+%?)\b/i,
    negative: /\b(no\s+power\s+calculation|without\s+(a\s+)?power\s+calculation|power\s+calculation\s+(missing|absent))\b/i,
  },
  replicates_type_distinguished: {
    positive: /\b(biological\s+and\s+technical|technical\s+(vs\.?|versus|and)\s+biological|biological\s+replicates?\b.*\btechnical\s+replicates?|independent\s+biological\s+replicates?)\b/i,
    negative: /\b(not\s+distinguished|conflat\w*\s+technical\s+and\s+biological)\b/i,
  },
  attrition_margin_included: {
    positive: /\b(attrition|dropout|exclusion\s+margin|buffer\s+for\s+loss)\b/i,
    negative: /\b(no\s+attrition|without\s+attrition|attrition\s+margin\s+(missing|absent))\b/i,
  },
  negative_control_present: {
    positive: /\bnegative\s+control\b/i,
    negative: /\b(no|missing|without|absent|lack\w*)\s+negative\s+control\b/i,
  },
  positive_control_present: {
    positive: /\bpositive\s+control\b/i,
    negative: /\b(no|missing|without|absent|lack\w*)\s+positive\s+control\b/i,
  },
  vehicle_control_matched: {
    positive: /\b(matched\s+vehicle|vehicle\s+control|solvent\s+control)\b/i,
    negative: /\b(no|missing|without|unmatched)\s+(matched\s+)?(vehicle|solvent)\b/i,
  },
  treatment_order_randomized: {
    positive: /\b((treatment|processing|dosing)\s+order\s+(is\s+)?random\w*|randomiz\w*\s+(treatment|processing|dosing)\s+order)\b/i,
    negative: /\b(fixed\s+(treatment|processing|dosing)\s+order|not\s+random\w*)\b/i,
  },
  operator_blinded: {
    positive: /\b(operator\s+blind\w*|blind\w*\s+(the\s+)?operator|masked\s+operator|blinded\s+to\s+group)\b/i,
    negative: /\b(unblinded|not\s+blinded|no\s+blinding|without\s+blinding)\b/i,
  },
  analysis_blinded: {
    positive: /\b(analy\w*\s+blind\w*|blind\w*\s+(the\s+)?analy\w*|conceal\w*\s+group\s+identity\s+during\s+(measurement|analysis))\b/i,
    negative: /\b(unblinded|not\s+blinded|no\s+blinding|without\s+blinding)\b/i,
  },
  allocation_concealed: {
    positive: /\b(allocation\s+conceal\w*|conceal\w*\s+allocation|sealed\s+opaque\s+envelopes?|central\s+allocation)\b/i,
    negative: /\b(not\s+conceal\w*|no\s+allocation\s+concealment|open\s+allocation)\b/i,
  },
  incubator_position_rotated: {
    positive: /\b((incubator|plate)\s+positions?\s+(are\s+)?(rotat\w*|random\w*)|rotat\w*\s+(incubator|plate)\s+positions?)\b/i,
    negative: /\b(fixed\s+(incubator|plate)\s+positions?|not\s+rotat\w*)\b/i,
  },
  pipetting_order_varied: {
    positive: /\b((pipetting|dispensing)\s+order\s+(is\s+)?(varied|random\w*|alternat\w*)|vary\w*\s+pipetting\s+order)\b/i,
    negative: /\b(fixed\s+pipetting\s+order|not\s+varied)\b/i,
  },
  stopping_rule_prespecified: {
    positive: /\b(stopping\s+rule|fixed\s+readout\s+timepoint|prespecif\w*\s+(readout|stopping|endpoint))\b/i,
    negative: /\b(no\s+stopping\s+rule|stopping\s+rule\s+(missing|absent)|subjective\s+stopping)\b/i,
  },
  outlier_criteria_prespecified: {
    positive: /\b(outlier\s+(criteria|handling|rule|identification))\b/i,
    negative: /\b(no\s+outlier|outlier\s+criteria\s+(missing|absent)|after\s+seeing\s+data)\b/i,
  },
  missing_data_rule_stated: {
    positive: /\b(missing[- ]data\s+rule|missing,?\s+failed|predefined\s+qc\s+flags?|prespecif\w*\s+rule\s+for\s+missing)\b/i,
    negative: /\b(no\s+missing[- ]data\s+rule|missing[- ]data\s+rule\s+(missing|absent))\b/i,
  },
  raw_data_plan_stated: {
    positive: /\b(raw[- ]data|archive\s+raw|retain\s+raw|audit\s+trail)\b/i,
    negative: /\b(no\s+raw[- ]data|without\s+archiving)\b/i,
  },
  exclusion_logging_required: {
    positive: /\b(log\w*\s+exclusions?|exclusion\s+reasons?\s+(logged|recorded))\b/i,
    negative: /\b(not\s+logged|exclusions?\s+(are\s+)?not\s+logged|no\s+exclusion\s+log)\b/i,
  },
  units_normalized: {
    positive: /\b(normaliz\w*\s+units?|units?\s+(are\s+)?normaliz\w*|explicitly\s+defined\s+units?)\b/i,
    negative: /\b(ambiguous\s+units?|not\s+normaliz\w*)\b/i,
  },
  replicate_nesting_respected: {
    positive: /\b(replicate\s+nesting|nested\s+(within|by|replicates?)|hierarchical\s+(structure|model)|mixed[- ]effects?)\b/i,
    negative: /\b(treated\s+as\s+independent|ignoring\s+nesting|pseudoreplicat\w*)\b/i,
  },
  reagent_catalog_listed: {
    positive: /\b(catalog\s+(id|number|identifier)s?)\b/i,
    negative: /\b(missing\s+catalog|no\s+catalog|catalog\s+(id|number|identifier)s?\s+(missing|absent))\b/i,
  },
  reagent_lot_authenticated: {
    positive: /\b(lot\s+number|lot\s+traceability|authenticat\w*\s+lot)\b/i,
    negative: /\b(missing\s+lot|no\s+lot|lot\s+numbers?\s+(missing|absent))\b/i,
  },
  cell_or_strain_verified: {
    positive: /\b((cell\s+line|strain)\s+identity|str\s+profil\w*|mycoplasma|authenticat\w*\s+(cell|strain))\b/i,
    negative: /\b(unverified|not\s+verified)\b/i,
  },
};

/**
 * Attaches concise quoted protocol evidence to Decision 2 gate results and
 * reconciles objectively checkable `noul` gates against explicit protocol
 * commitments and simulation parameters so preserved safeguards are not
 * falsely rejected by probabilistic truncation or model drift.
 */
export function reconcileAuditGates(
  result: AuditResult,
  request: AuditRequest,
): AuditResult {
  const fullText = request.protocolSteps
    .map((step) => step.hardenedText)
    .filter((text) => text.trim().length > 0)
    .join(" | ");
  const clauses = splitClauses(fullText);

  const gates: GateResult[] = result.gates.map((gate) => {
    const def = integrityGateById.get(gate.gateId);
    if (!def || def.kind !== "noul") return gate;

    const rule = GATE_EVIDENCE_RULES[gate.gateId];
    if (!rule) return gate;

    const textEvidence = findPositiveEvidence(clauses, rule.positive, rule.negative);
    const paramEvidence = rule.paramCheck ? rule.paramCheck(request) : null;
    const evidence = textEvidence ?? paramEvidence;
    if (!evidence) return gate;

    return {
      ...gate,
      passed: true,
      value: Math.max(gate.value, 0.85),
      evidence,
    };
  });

  const passedCount = gates.reduce((count, gate) => count + (gate.passed ? 1 : 0), 0);
  return {
    gates,
    passRate: gates.length > 0 ? passedCount / gates.length : result.passRate,
  };
}
