import type { AuditRequest, AuditResult, GateId, GateResult } from "../contracts";
import { integrityGateById } from "../integrity-gates";

interface GateEvidenceRule {
  positive: RegExp;
  negative?: RegExp;
  contradiction?: RegExp;
  allowSafeNegation?: RegExp;
  paramCheck?: (request: AuditRequest) => string | null;
}

const MAX_EVIDENCE_CHARS = 140;

const GENERAL_NEGATION_RE =
  /\b(no|not|none|never|without|absent|missing|lack\w*|omitted|unblinded|unblocked|unadjusted|unmitigated|unverified|unjustified|cannot|does\s+not|do\s+not|did\s+not|fail\w*\s+to)\b/i;

const BIOLOGICAL_KEYWORD_RE =
  /\b(cell|cells|strain|yeast|bacteria|algae|mouse|mice|rat|tissue|culture|media|medium|serum|pcr|qpcr|rna|dna|protein|antibody|enzyme|viability|drug|compound|solvent|dmso|buffer|reagent|incubator)\b/i;

export const NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS: readonly GateId[] = [
  "cell_or_strain_verified",
  "reagent_catalog_listed",
  "reagent_lot_authenticated",
  "reagent_traceability_score",
  "vehicle_control_matched",
  "incubator_position_rotated",
] as const;

const NON_BIOLOGICAL_INAPPLICABLE_SET = new Set<GateId>(
  NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS,
);

/**
 * Built-in presets are biological. For custom Methods text, treat the protocol
 * as non-biological when it contains no biological/wet-lab keywords.
 */
export function isNonBiologicalProtocol(
  request: Pick<AuditRequest, "presetId" | "protocolSteps">,
): boolean {
  if (request.presetId !== "custom") return false;
  const fullText = request.protocolSteps
    .map((step) => step.hardenedText)
    .filter((text) => text.trim().length > 0)
    .join(" ");
  return fullText.length > 0 && !BIOLOGICAL_KEYWORD_RE.test(fullText);
}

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
  allowSafeNegation?: RegExp,
): string | null {
  for (const clause of clauses) {
    if (!positive.test(clause)) continue;
    if (negative && negative.test(clause)) continue;
    if (GENERAL_NEGATION_RE.test(clause)) {
      if (!allowSafeNegation || !allowSafeNegation.test(clause)) continue;
    }
    return trimEvidence(clause);
  }
  return null;
}

function findContradiction(
  clauses: readonly string[],
  contradiction?: RegExp,
): string | null {
  if (!contradiction) return null;
  for (const clause of clauses) {
    if (contradiction.test(clause)) {
      return trimEvidence(clause);
    }
  }
  return null;
}

const GATE_EVIDENCE_RULES: Partial<Record<GateId, GateEvidenceRule>> = {
  has_randomization: {
    positive: /\b(randomiz\w*|block[- ]random\w*|random assignment|randomly assigned|random allocation)\b/i,
    negative: /\b(not random\w*|no random\w*|without random\w*|unrandom\w*|flawed random\w*|lack\w* random\w*)\b/i,
    contradiction: /\b(no|without|not|lack\w*)\b[^.;|]{0,30}\b(random\w*|random allocation)\b/i,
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
    negative: /\b(unmitigated|not\s+exclud\w*|edge\s+wells?\s+included)\b/i,
    paramCheck: (req) =>
      req.params.excludeEdgeWells === true ? "params: excludeEdgeWells=true" : null,
  },
  batch_effect_blocked: {
    positive: /\b(block\w*\s+(by\s+)?batch|batch\w*\s+(block\w*|balanc\w*|stratif\w*)|balanced\s+by\s+batch)\b/i,
    negative: /\b(unblocked|no\s+batch\s+blocking|batch\s+confound\w*|confound\w*\s+(by|with)\s+batch)\b/i,
    contradiction: /\b(unblocked\s+batch\w*|no\s+batch\s+blocking)\b/i,
    paramCheck: (req) =>
      req.params.blockedByBatch === true ? "params: blockedByBatch=true" : null,
  },
  sample_size_stated: {
    positive: /\b(n\s*=\s*\d+|\d+\s+(independent\s+)?(replicates?|wells?|cultures?|specimens?|samples?|animals?|mice|subjects?)\s+per\s+(group|arm))\b/i,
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
    positive: /\b(bonferroni|bh[- ]?fdr|benjamini|holm|false\s+discovery\s+rate|multiple[- ]testing\s+correction|no\s+multiple\s+comparisons?|single\s+(primary\s+)?(comparison|endpoint))\b/i,
    negative: /\b(unadjusted|no\s+multiple[- ]testing\s+correction|without\s+(a\s+)?correction|multiple\s+comparisons?\s+(are\s+)?unadjusted)\b/i,
    allowSafeNegation: /\b(no\s+multiple\s+comparisons?|single\s+primary\s+(comparison|endpoint))\b/i,
    paramCheck: (req) =>
      req.params.multipleTestingCorrection !== "none"
        ? `params: multipleTestingCorrection=${req.params.multipleTestingCorrection}`
        : null,
  },
  effect_size_justified: {
    positive:
      /(?=.*\b(effect\s+size|cohen'?s?\s*d|d\s*=\s*0?\.\d+)\b)(?=.*\b(pilot\s+data|prior\s+data|published|literature|prospective\s+(calculation|simulation)|model[- ]derived\s+assumption|modeled\s+power)\b)/i,
    negative: /\b(without\s+justification|unjustified|effect\s+size\s+missing|no\s+pilot|no\s+prior)\b/i,
    contradiction:
      /\b(no|without|absent|missing|lack\w*)\b[^.;|]{0,40}\b(pilot|prior\s+data|justification|effect[- ]size\s+basis)\b/i,
  },
  power_calculation_present: {
    positive:
      /\b(a\s+priori\s+power|power\s+calculation|sample[- ]size\s+calculation|modeled\s+power|simulated\s+power|power\s*(>=|≥|of|estimated)\s*\d+%?)\b/i,
    negative: /\b(no\s+(advance\s+|a\s+priori\s+)?power\s+calculation|without\s+(a\s+)?power\s+calculation|power\s+calculation\s+(missing|absent))\b/i,
    contradiction:
      /\b(no|without|absent|missing|lack\w*)\b[^.;|]{0,40}\b(power\s+calculation|sample[- ]size\s+calculation)\b/i,
  },
  replicates_type_distinguished: {
    positive: /\b(biological\s+and\s+technical|technical\s+(vs\.?|versus|and)\s+biological|biological\s+replicates?\b.*\btechnical\s+replicates?|independent\s+biological\s+replicates?|independent\s+specimens?)\b/i,
    negative: /\b(not\s+distinguished|conflat\w*\s+technical\s+and\s+biological)\b/i,
  },
  attrition_margin_included: {
    positive: /\b(attrition|dropout|exclusion\s+margin|buffer\s+for\s+loss)\b/i,
    negative: /\b(no\s+attrition|without\s+attrition|attrition\s+margin\s+(missing|absent))\b/i,
    contradiction: /\b(no|without|absent|missing)\b[^.;|]{0,25}\b(attrition|dropout)\b/i,
  },
  negative_control_present: {
    positive: /\bnegative\s+control\b/i,
    negative: /\b(no|missing|without|absent|lack\w*)\s+(positive\s+or\s+)?negative\s+control\b/i,
    contradiction: /\b(no|missing|without|absent|lack\w*)\b[^.;|]{0,25}\bnegative\s+controls?\b/i,
  },
  positive_control_present: {
    positive: /\bpositive\s+control\b/i,
    negative: /\b(no|missing|without|absent|lack\w*)\s+positive\s+(or\s+negative\s+)?control\b/i,
    contradiction: /\b(no|missing|without|absent|lack\w*)\b[^.;|]{0,25}\bpositive\s+controls?\b/i,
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
    contradiction: /\b(no\s+blinding|unblinded|not\s+blinded|without\s+blinding)\b/i,
  },
  analysis_blinded: {
    positive: /\b(analy\w*\s+blind\w*|blind\w*\s+(the\s+)?analy\w*|conceal\w*\s+group\s+identity\s+during\s+(measurement|analysis))\b/i,
    negative: /\b(unblinded|not\s+blinded|no\s+blinding|without\s+blinding)\b/i,
    contradiction: /\b(no\s+blinding|unblinded|not\s+blinded|without\s+blinding)\b/i,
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
    contradiction: /\b(no|without|absent|missing)\b[^.;|]{0,25}\bstopping\s+rule\b/i,
  },
  outlier_criteria_prespecified: {
    positive: /\b(outlier\s+(criteria|handling|rule|identification))\b/i,
    negative: /\b(no\s+outlier|outlier\s+criteria\s+(missing|absent)|after\s+seeing\s+data)\b/i,
    contradiction: /\b(no|without|absent|missing)\b[^.;|]{0,25}\boutlier\s+(criteria|rule)\b/i,
  },
  missing_data_rule_stated: {
    positive: /\b(missing[- ]data\s+rule|missing,?\s+failed|predefined\s+qc\s+flags?|prespecif\w*\s+rule\s+for\s+missing)\b/i,
    negative: /\b(no\s+missing[- ]data\s+rule|missing[- ]data\s+rule\s+(missing|absent))\b/i,
    allowSafeNegation: /\b(without\s+outcome[- ]dependent\s+exclusion|missing[- ]data\s+rule)\b/i,
  },
  raw_data_plan_stated: {
    positive: /\b(raw[- ]data|archive\s+raw|retain\s+raw|audit\s+trail)\b/i,
    negative: /\b(no\s+raw[- ]data|without\s+archiving)\b/i,
  },
  exclusion_logging_required: {
    positive: /\b(log\w*\s+exclusions?|exclusion\s+reasons?\s+(logged|recorded))\b/i,
    negative: /\b(not\s+logged|exclusions?\s+(are\s+)?not\s+logged|no\s+exclusion\s+log)\b/i,
    contradiction: /\bno\s+exclusions?\b|\bexclusions?\s+(are\s+)?not\s+logged\b/i,
  },
  units_normalized: {
    positive: /\b(normaliz\w*\s+units?|units?\s+(are\s+)?normaliz\w*|explicitly\s+defined\s+units?)\b/i,
    negative: /\b(ambiguous\s+units?|not\s+normaliz\w*)\b/i,
  },
  replicate_nesting_respected: {
    positive: /\b(replicate\s+nesting|nested\s+(within|by|replicates?)|hierarchical\s+(structure|model)|mixed[- ]effects?)\b/i,
    negative: /\b(treated\s+as\s+independent|ignoring\s+nesting|pseudoreplicat\w*)\b/i,
    allowSafeNegation: /\b(rather\s+than\s+treating\s+all\s+observations\s+as\s+independent|not\s+treated\s+as\s+independent)\b/i,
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
 * Attaches concise quoted protocol evidence to Decision 2 gate results,
 * rejects explicit contradictions even when the model mistakenly passes a gate,
 * and excludes biological gates from scoring on non-biological protocols.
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
  const nonBio = isNonBiologicalProtocol(request);

  const gates: GateResult[] = result.gates.map((gate) => {
    if (nonBio && NON_BIOLOGICAL_INAPPLICABLE_SET.has(gate.gateId)) {
      return {
        ...gate,
        passed: false,
        value: 0,
        evidence:
          "Not applicable to non-biological protocol (excluded from integrity pass rate)",
      };
    }

    const def = integrityGateById.get(gate.gateId);
    if (!def || def.kind !== "noul") return gate;

    const rule = GATE_EVIDENCE_RULES[gate.gateId];
    if (!rule) return gate;

    const textEvidence = findPositiveEvidence(
      clauses,
      rule.positive,
      rule.negative,
      rule.allowSafeNegation,
    );
    const paramEvidence = rule.paramCheck ? rule.paramCheck(request) : null;
    const positiveEvidence = textEvidence ?? paramEvidence;
    if (positiveEvidence) {
      return {
        ...gate,
        passed: true,
        value: Math.max(gate.value, 0.85),
        evidence: positiveEvidence,
      };
    }

    const contradiction = findContradiction(clauses, rule.contradiction);
    if (contradiction) {
      return {
        ...gate,
        passed: false,
        value: Math.min(gate.value, 0.15),
        evidence: `Contradicted by protocol: ${contradiction}`,
      };
    }

    return gate;
  });

  const applicableGates = nonBio
    ? gates.filter((gate) => !NON_BIOLOGICAL_INAPPLICABLE_SET.has(gate.gateId))
    : gates;
  const passedCount = applicableGates.reduce(
    (count, gate) => count + (gate.passed ? 1 : 0),
    0,
  );
  return {
    gates,
    passRate:
      applicableGates.length > 0
        ? passedCount / applicableGates.length
        : result.passRate,
  };
}
