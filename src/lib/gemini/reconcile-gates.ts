import type { AuditRequest, AuditResult, GateId, GateResult } from "../contracts";
import { integrityGateById } from "../integrity-gates";

interface GateEvidenceRule {
  positive: RegExp;
  negative?: RegExp;
  contradiction?: RegExp;
  placeholder?: RegExp;
  topic?: RegExp;
  allowSafeNegation?: RegExp;
  paramCheck?: (request: AuditRequest) => string | null;
}

const MAX_EVIDENCE_CHARS = 140;

const GENERAL_NEGATION_RE =
  /\b(no|not|none|never|without|absent|missing|lack\w*|omitted|unblinded|unblocked|unadjusted|unmitigated|unverified|unjustified|cannot|does\s+not|do\s+not|did\s+not|fail\w*\s+to)\b/i;

const LOCAL_NEGATION_RE =
  /\b(no|not|none|never|without|absent|missing|lack\w*|omitted|cannot|does\s+not|do\s+not|did\s+not|fail\w*\s+to)\s+(?:(?:a|an|the|any|explicit|advance|prior)\s+|(?:[a-z0-9-]+\s+){1,3}(?:or|and|nor)\s+)?$/i;

const BIOLOGICAL_KEYWORD_RE =
  /\b(cell|cells|strain|yeast|bacteria|algae|mouse|mice|rat|tissue|culture|media|medium|serum|pcr|qpcr|rna|dna|protein|antibody|enzyme|viability|drug|compound|solvent|dmso|reagent|incubator|pbs|lysis\s+buffer|assay\s+buffer|tris\s+buffer|hepes\s+buffer|reaction\s+buffer|elution\s+buffer)\b/i;

const PLATE_KEYWORD_RE =
  /\b(plate|plates|96[- ]?well|well|wells|microplate|dish|tray)\b/i;

export const NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS: readonly GateId[] = [
  "cell_or_strain_verified",
  "reagent_catalog_listed",
  "reagent_lot_authenticated",
  "reagent_traceability_score",
  "vehicle_control_matched",
  "incubator_position_rotated",
] as const;

export const PLATE_ONLY_GATE_IDS: readonly GateId[] = [
  "plate_edge_randomized",
  "edge_wells_mitigated",
] as const;

const NON_BIOLOGICAL_INAPPLICABLE_SET = new Set<GateId>(
  NON_BIOLOGICAL_INAPPLICABLE_GATE_IDS,
);

const PLATE_ONLY_GATE_SET = new Set<GateId>(PLATE_ONLY_GATE_IDS);

/**
 * Built-in presets are biological. For custom Methods text, treat the protocol
 * as non-biological when it contains no biological/wet-lab keywords.
 */
export function isNonBiologicalProtocol(
  request: Pick<AuditRequest, "presetId" | "protocolSteps" | "nonBiological">,
): boolean {
  if (request.presetId !== "custom") return false;
  if (request.nonBiological === true) return true;
  const fullText = request.protocolSteps
    .map((step) => step.hardenedText)
    .filter((text) => text.trim().length > 0)
    .join(" ");
  return fullText.length > 0 && !BIOLOGICAL_KEYWORD_RE.test(fullText);
}

export function isNonPlateProtocol(
  request: Pick<AuditRequest, "presetId" | "protocolSteps" | "nonBiological">,
): boolean {
  if (request.presetId !== "custom") return false;
  if (!isNonBiologicalProtocol(request)) return false;
  const fullText = request.protocolSteps
    .map((step) => step.hardenedText)
    .filter((text) => text.trim().length > 0)
    .join(" ");
  return fullText.length > 0 && !PLATE_KEYWORD_RE.test(fullText);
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
    const match = positive.exec(clause);
    if (!match) continue;
    if (negative && negative.test(clause)) continue;
    const prefix = clause.slice(Math.max(0, match.index - 28), match.index);
    if (LOCAL_NEGATION_RE.test(prefix)) {
      if (!allowSafeNegation || !allowSafeNegation.test(clause)) continue;
    }
    return trimEvidence(clause);
  }
  return null;
}

function findMatchingClause(
  clauses: readonly string[],
  pattern?: RegExp,
): string | null {
  if (!pattern) return null;
  for (const clause of clauses) {
    if (pattern.test(clause)) {
      return trimEvidence(clause);
    }
  }
  return null;
}

function findContradiction(
  clauses: readonly string[],
  contradiction?: RegExp,
): string | null {
  return findMatchingClause(clauses, contradiction);
}

function findPlaceholder(
  clauses: readonly string[],
  placeholder?: RegExp,
): string | null {
  return findMatchingClause(clauses, placeholder);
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
    positive: /\b((?:alpha|α)\s*(?:=|≤|<=|of|at)?\s*0?\.\d+|(?:alpha|significance)\s+(?:threshold|level)(?:\s+(?:of|at|=|≤|<=)\s*0?\.\d+)?|p\s*<\s*0?\.\d+)\b/i,
    negative: /\b(alpha\s+(missing|unstated|absent)|no\s+alpha)\b/i,
    topic: /\b(alpha|α|significance\s+(?:threshold|level))\b/i,
  },
  multiple_testing_corrected: {
    positive: /\b(bonferroni|bh[- ]?fdr|benjamini|holm|false\s+discovery\s+rate|multiple[- ]testing\s+correction|no\s+multiple\s+comparisons?|(?:single|one)\s+(?:primary\s+)?(?:comparison|endpoint|outcome|hypothesis|test)|two[- ]group\s+comparison(?:\s+only)?|only\s+(?:one|a\s+single)\s+(?:primary\s+)?(?:comparison|endpoint|outcome))\b/i,
    negative: /\b(unadjusted|no\s+multiple[- ]testing\s+correction|without\s+(a\s+)?correction|multiple\s+comparisons?\s+(are\s+)?unadjusted)\b/i,
    allowSafeNegation: /\b(no\s+multiple\s+comparisons?|(?:single|one)\s+(?:primary\s+)?(?:comparison|endpoint|outcome|hypothesis|test)|two[- ]group\s+comparison(?:\s+only)?|only\s+(?:one|a\s+single)\s+(?:primary\s+)?(?:comparison|endpoint|outcome))\b/i,
    topic: /\b(multiple[- ]testing|multiple\s+comparisons?|bonferroni|bh[- ]?fdr|benjamini|single\s+primary|one\s+primary|two[- ]group\s+comparison)\b/i,
    paramCheck: (req) =>
      req.params.multipleTestingCorrection !== "none"
        ? `params: multipleTestingCorrection=${req.params.multipleTestingCorrection}`
        : null,
  },
  effect_size_justified: {
    positive:
      /(?=.*\b(effect\s+size|cohen'?s?\s*d|d\s*=\s*0?\.\d+)\b)(?=.*\b(pilot(?:\s+(?:data|study|run|test|experiment|measurements?|estimate))?|prior(?:\s+(?:data|study|work|literature|experiment|measurements?|estimate))?|published|literature|historical\s+data|prospective\s+(?:calculation|simulation)|model[- ]derived\s+assumption|modeled\s+power)\b)/i,
    negative: /\b(without\s+justification|unjustified|effect\s+size\s+missing|no\s+pilot|no\s+prior)\b/i,
    contradiction:
      /\b(no|without|absent|missing|lack\w*)\b[^.;|]{0,40}\b(pilot|prior\s+data|justification|effect[- ]size\s+basis)\b/i,
    topic: /\b(effect\s+size|cohen'?s?\s*d|d\s*=\s*0?\.\d+|pilot)\b/i,
  },
  power_calculation_present: {
    positive:
      /\b(a\s+priori\s+power|power\s+calculation|sample[- ]size\s+calculation|modeled\s+power|simulated\s+power|power\s*(>=|≥|of|estimated)\s*\d+%?)\b/i,
    negative: /\b(no\s+(advance\s+|a\s+priori\s+)?power\s+calculation|without\s+(a\s+)?power\s+calculation|power\s+calculation\s+(missing|absent))\b/i,
    contradiction:
      /\b(no|without|absent|missing|lack\w*)\b[^.;|]{0,40}\b(power\s+calculation|sample[- ]size\s+calculation)\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\bpower\s+calculation\b/i,
    topic: /\b(power\s+calculation|sample[- ]size\s+calculation|statistical\s+power)\b/i,
  },
  replicates_type_distinguished: {
    positive: /\b(biological\s+and\s+technical|technical\s+(?:vs\.?|versus|and)\s+biological|biological\s+replicates?\b.*\btechnical\s+replicates?|independent\s+biological\s+replicates?|independent\s+specimens?|technical\s+sub[- ]?reads?)\b/i,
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
    placeholder: /^(?:include|add|specify|use)\s+(?:an?\s+)?(?:explicit\s+)?negative\s+control\s*$/i,
  },
  positive_control_present: {
    positive: /\bpositive\s+control\b/i,
    negative: /\b(no|missing|without|absent|lack\w*)\s+positive\s+(or\s+negative\s+)?control\b/i,
    contradiction: /\b(no|missing|without|absent|lack\w*)\b[^.;|]{0,25}\bpositive\s+controls?\b/i,
    placeholder: /^(?:include|add|specify|use)\s+(?:an?\s+)?(?:explicit\s+)?positive\s+control(?:\s+condition)?\s*$/i,
  },
  vehicle_control_matched: {
    positive: /\b(matched\s+vehicle|vehicle\s+control|solvent\s+control)\b/i,
    negative: /\b(no|missing|without|unmatched)\s+(matched\s+)?(vehicle|solvent)\b/i,
  },
  treatment_order_randomized: {
    positive: /\b((?:treatment|processing|dosing|measurement)(?:[/& -]+(?:treatment|processing|dosing|measurement))*\s+order\b[^.;|]{0,40}\b(?:random\w*|run\s+sequence)|(?:random\w*)(?:[/& -]+(?:vary\w*|alternat\w*))*\s+(?:treatment|processing|dosing|measurement)(?:[/& -]+(?:treatment|processing|dosing|measurement))*\s+order|processing\s+order\s*:[^.;|]{0,50}random\w*)/i,
    negative: /\b(fixed\s+(treatment|processing|dosing|measurement)\s+order|not\s+random\w*)\b/i,
    topic: /\b(?:treatment|processing|dosing|measurement)(?:[/& -]+(?:treatment|processing|dosing|measurement))*\s+order\b/i,
  },
  operator_blinded: {
    positive: /\b((?:operator|assessor|evaluator|observer|investigator|technician|measurer|researcher)\s+(?:is\s+|was\s+|will\s+be\s+)?blind\w*|blind\w*\s+(?:the\s+)?(?:operator|assessor|evaluator|observer|investigator|technician|measurer|researcher)|masked\s+(?:operator|assessor|evaluator)|(?:single|double)[- ]blind\w*|blinded\s+to\s+(?:group|condition|treatment|allocation))\b/i,
    negative: /\b(unblinded|not\s+blinded|no\s+blinding|without\s+blinding)\b/i,
    contradiction: /\b(no\s+blinding|unblinded|not\s+blinded|without\s+blinding)\b/i,
    topic: /\b(blind\w*|mask\w*)\b/i,
  },
  analysis_blinded: {
    positive: /\b((?:analy\w*|assessor|evaluator|statistician)\s+(?:is\s+|was\s+|will\s+be\s+)?blind\w*|blind\w*\s+(?:the\s+)?(?:analy\w*|assessor|evaluator|statistician)|double[- ]blind\w*|conceal\w*\s+group\s+identity\s+during\s+(?:measurement|analysis))\b/i,
    negative: /\b(unblinded|not\s+blinded|no\s+blinding|without\s+blinding)\b/i,
    contradiction: /\b(no\s+blinding|unblinded|not\s+blinded|without\s+blinding)\b/i,
    topic: /\b(blind\w*|conceal\w*\s+group)\b/i,
  },
  allocation_concealed: {
    positive: /\b(allocation\s+conceal\w*|conceal\w*\s+allocation|sealed\s+opaque\s+envelopes?|central\s+allocation)\b/i,
    negative: /\b(not\s+conceal\w*|no\s+allocation\s+concealment|open\s+allocation)\b/i,
  },
  incubator_position_rotated: {
    positive: /\b((?:incubator|plate)(?:\s+and\s+(?:incubator|plate))?\s+positions?\s+(?:are\s+)?(?:rotat\w*|random\w*)|(?:rotat\w*|random\w*)(?:[/& -]+(?:rotat\w*|random\w*))*\s+(?:incubator|plate)(?:\s+and\s+(?:incubator|plate))?\s+positions?)\b/i,
    negative: /\b(fixed\s+(incubator|plate)\s+positions?|not\s+rotat\w*)\b/i,
  },
  pipetting_order_varied: {
    positive: /\b((?:pipetting|dispensing|handling|processing|measurement)(?:[/& -]+(?:pipetting|dispensing|handling|processing|measurement))*\s+order\b[^.;|]{0,40}\b(?:varied|random\w*|alternat\w*)|(?:vary\w*|random\w*|alternat\w*)(?:[/& -]+(?:vary\w*|random\w*|alternat\w*))*\s+(?:pipetting|dispensing|handling|processing|measurement)(?:[/& -]+(?:pipetting|dispensing|handling|processing|measurement))*\s+order)/i,
    negative: /\b(fixed\s+(pipetting|dispensing|handling|processing|measurement)\s+order|not\s+varied)\b/i,
    topic: /\b(?:pipetting|dispensing|handling|processing|measurement)(?:[/& -]+(?:pipetting|dispensing|handling|processing|measurement))*\s+order\b/i,
  },
  stopping_rule_prespecified: {
    positive: /\b(fixed\s+(single\s+)?readout\s+(?:after|at)\s+(?:all\s+)?(?:planned\s+)?(?:n|\d+)|after\s+all\s+(?:planned\s+)?(?:n|\d+)|no\s+(?:interim\s+)?peeking|no\s+early\s+stopping|fixed\s+endpoint\s+(?:at|after)|fixed\s+timepoint\s+(?:of|at)\s+\d+|stop\s+once\s+all|single\s+readout\s+after)\b/i,
    negative: /\b(no\s+stopping\s+rule|stopping\s+rule\s+(missing|absent)|subjective\s+stopping)\b/i,
    contradiction: /\b(no|without|absent|missing)\b[^.;|]{0,25}\bstopping\s+rule\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\bstopping\s+rule\b/i,
    topic: /\b(stopping\s+rule|readout\s+timepoint)\b/i,
    allowSafeNegation: /\b(no\s+(?:interim\s+)?peeking|no\s+early\s+stopping)\b/i,
  },
  outlier_criteria_prespecified: {
    positive: /\b(iqr|mad|z[- ]?score|grubbs|rout|±?\s*3\s*sd|standard\s+deviations?|pre[- ]?run\s+(?:qc|instrument|hardware)\s+fault|instrument\s+fault|hardware\s+fault|calibration\s+failure|retain\s+all\s+(?:points|readings|observations)|sensitivity\s+analysis|logged\s+qc\s+fault)\b/i,
    negative: /\b(no\s+outlier|outlier\s+criteria\s+(missing|absent)|after\s+seeing\s+data)\b/i,
    contradiction: /\b(no|without|absent|missing)\b[^.;|]{0,25}\boutlier\s+(criteria|rule)\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\boutlier\s+(criteria|rule)\b/i,
    topic: /\boutlier\b/i,
  },
  missing_data_rule_stated: {
    positive: /\b(complete[- ]?case|no\s+imputation|multiple\s+imputation|imput\w+|intention[- ]?to[- ]?treat|without\s+outcome[- ]?dependent\s+exclusion|no\s+outcome\s+drops?|qc[- ]?flagged|pre[- ]?analysis\s+qc|listwise|mixed[- ]?effects|sensitivity\s+analysis)\b/i,
    negative: /\b(no\s+missing[- ]data\s+rule|missing[- ]data\s+rule\s+(missing|absent))\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\bmissing[- ]data\s+rule\b/i,
    topic: /\bmissing[- ]data\b/i,
    allowSafeNegation: /\b(without\s+outcome[- ]dependent\s+exclusion|no\s+outcome\s+drops?|no\s+imputation)\b/i,
  },
  raw_data_plan_stated: {
    positive: /\b(immutable|checksum|timestamp|audit\s+trail|archive\s+(?:immutable\s+)?raw|retain\s+raw|raw\s+(?:instrument\s+)?files|repository)\b/i,
    negative: /\b(no\s+raw[- ]data|without\s+archiving)\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\braw[- ]data\b/i,
  },
  exclusion_logging_required: {
    positive: /\b(timestamp|before\s+unblinding|pre[- ]unblinding|qc\s+reason|audit\s+log|record\s+id|logged\s+with\s+(?:timestamp|reason|id)|log\w*\s+exclusions?\s+with\s+reasons?)\b/i,
    negative: /\b(not\s+logged|exclusions?\s+(are\s+)?not\s+logged|no\s+exclusion\s+log)\b/i,
    contradiction: /\bno\s+exclusions?\b|\bexclusions?\s+(are\s+)?not\s+logged\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\bexclusion\s+log\w*\b/i,
  },
  units_normalized: {
    positive: /\b(?:measured|reported|recorded|expressed|calibrated|scaled|normalized)\s+(?:in|to)\s+[a-z0-9%°µμ/ -]{2,32}\b|\b(lumens?|lm|lux|lx|candela|watts?|volts?|amperes?|ohms?|hz|khz|mhz|db|nm|mm|cm|mg|ug|µg|ml|ul|µl|mol|mmol|°c|kelvin|seconds?|ms|percent|transmission|optical\s+density|od\d*|absorbance|rfu|ct|fold[- ]?change|normalized\s+to|reference[- ]?scaled|reference\s+standard|standardized\s+units?|explicit\s+units?|normalized\s+(?:endpoint\s+)?units?)\b/i,
    negative: /\b(ambiguous\s+units?|not\s+normaliz\w*)\b/i,
    placeholder:
      /^(prespecify|state|define|specify|establish)\b[^.;|]{0,60}\bnormalized\s+units?\b/i,
    topic: /\b(units?|measured\s+in|brightness|luminance)\b/i,
  },
  replicate_nesting_respected: {
    positive: /\b(replicate\s+nesting|nested\s+(within|by|replicates?)|hierarchical\s+(structure|model)|mixed[- ]effects?|nesting\s*:[^.;|]{0,50}(?:block|random|independent|plate|batch))\b/i,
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
  const nonPlate = isNonPlateProtocol(request);

  const gates: GateResult[] = result.gates.map((gate) => {
    if (nonBio && NON_BIOLOGICAL_INAPPLICABLE_SET.has(gate.gateId)) {
      return {
        ...gate,
        passed: false,
        value: 0,
        confidence: null,
        applicable: false,
        source: "not_applicable" as const,
        evidence:
          "Not applicable to non-biological protocol (excluded from integrity pass rate)",
      };
    }

    if (nonPlate && PLATE_ONLY_GATE_SET.has(gate.gateId)) {
      return {
        ...gate,
        passed: false,
        value: 0,
        confidence: null,
        applicable: false,
        source: "not_applicable" as const,
        evidence:
          "Not applicable to non-plate protocol (excluded from integrity pass rate)",
      };
    }

    const def = integrityGateById.get(gate.gateId);
    if (!def || def.kind !== "noul") {
      return {
        ...gate,
        applicable: true,
        source: "model" as const,
      };
    }

    const rule = GATE_EVIDENCE_RULES[gate.gateId];
    if (!rule) {
      return {
        ...gate,
        applicable: true,
        source: "model" as const,
      };
    }

    const textEvidence = findPositiveEvidence(
      clauses,
      rule.positive,
      rule.negative,
      rule.allowSafeNegation,
    );
    const paramEvidence = rule.paramCheck ? rule.paramCheck(request) : null;
    const isPlaceholderText = Boolean(textEvidence && rule.placeholder?.test(textEvidence));
    const matchedTextEvidence =
      textEvidence && !isPlaceholderText ? textEvidence : null;
    const effectivePositive = matchedTextEvidence ?? paramEvidence;
    if (effectivePositive) {
      const fromTextAndModelAgreed = Boolean(matchedTextEvidence && gate.passed);
      return {
        ...gate,
        passed: true,
        value: Math.max(gate.value, 0.85),
        confidence: gate.passed ? gate.confidence : null,
        applicable: true,
        source: fromTextAndModelAgreed ? ("model" as const) : ("deterministic" as const),
        evidence: effectivePositive,
      };
    }

    const contradiction = findContradiction(clauses, rule.contradiction);
    if (contradiction) {
      return {
        ...gate,
        passed: false,
        value: Math.min(gate.value, 0.15),
        confidence: gate.passed ? null : gate.confidence,
        applicable: true,
        source: "deterministic" as const,
        evidence: `Contradicted by protocol: ${contradiction}`,
      };
    }

    const placeholder = findPlaceholder(clauses, rule.placeholder);
    if (placeholder) {
      return {
        ...gate,
        passed: false,
        value: Math.min(gate.value, 0.2),
        confidence: gate.passed ? null : gate.confidence,
        applicable: true,
        source: "deterministic" as const,
        evidence: `Placeholder instruction only (no concrete rule specified): ${placeholder}`,
      };
    }

    const topicClause = findMatchingClause(clauses, rule.topic);
    return {
      ...gate,
      applicable: true,
      source: "model" as const,
      evidence:
        topicClause && !GENERAL_NEGATION_RE.test(topicClause)
          ? topicClause
          : gate.evidence ?? null,
    };
  });

  const applicableGates = gates.filter((gate) => gate.applicable !== false);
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
