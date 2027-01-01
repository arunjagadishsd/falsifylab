import type { ProtocolStep, SimulationParams } from "./contracts";

const BASELINE_REFERENCE_RE =
  /\b(baseline|original(?:ly)?|prior|previous(?:ly)?|initial(?:ly)?|increased\s+from|raised\s+from|up\s+from)\b/i;

const SAMPLE_SIZE_PATTERNS: readonly RegExp[] = [
  /\bn\s*=\s*(\d+)\b(?:\s*(?:independent\s+)?(?:biological\s+)?(?:replicates?|wells?|cultures?|specimens?|samples?|standards?|animals?|mice|subjects?|units?))?(?:\s+per\s+(?:group|arm|condition))?/gi,
  /\b(\d+)\s+(?:independent\s+)?(?:biological\s+)?(?:replicates?|wells?|cultures?|specimens?|samples?|standards?|animals?|mice|subjects?|units?)\s+per\s+(?:group|arm|condition)\b/gi,
  /\b(\d+)\s+per\s+(?:group|arm|condition)\b/gi,
];

const ALPHA_PATTERN = /\b(?:alpha|α)\s*(?:=|≤|<=|of|at)?\s*(0?\.\d+)\b/gi;
const EDGE_EXCLUDED_RE =
  /\b(exclud\w*\s+(?:plate\s+)?edge\s+wells?|edge\s+wells?\s+(?:are\s+)?exclud\w*|omit\w*\s+edge\s+wells?)\b/i;
const EDGE_NEGATED_RE =
  /\b(not\s+exclud\w*|no\s+edge\s+exclusion|without\s+excluding)\b/i;
const BHFDR_RE = /\b(bh[- ]?fdr|benjamini[- ]?hochberg)\b/i;
const BONFERRONI_RE = /\bbonferroni\b/i;
const CORRECTION_NEGATED_RE =
  /\b(no\s+(?:bh[- ]?fdr|benjamini[- ]?hochberg|bonferroni)|without\s+(?:bh[- ]?fdr|benjamini[- ]?hochberg|bonferroni))\b/i;

function splitClauses(text: string): string[] {
  return text
    .split(/(?:[;\n|]+|\.(?=\s|$))+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part.length > 0);
}

/**
 * Checks that no protocol step states a per-group sample size, alpha threshold,
 * edge-well exclusion, or multiple-testing correction contradicting the applied
 * simulationSpec. Clauses that explicitly refer to a historical/baseline value
 * are ignored.
 */
export function validateCrossStepConsistency(
  params: SimulationParams,
  protocolSteps: readonly ProtocolStep[],
): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();

  for (const step of protocolSteps) {
    const clauses = splitClauses(step.hardenedText);
    for (const clause of clauses) {
      if (BASELINE_REFERENCE_RE.test(clause)) continue;

      for (const pattern of SAMPLE_SIZE_PATTERNS) {
        pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(clause)) !== null) {
          const parsed = Number.parseInt(match[1], 10);
          if (
            Number.isInteger(parsed) &&
            parsed >= 2 &&
            parsed <= 999 &&
            parsed !== params.replicatesPerGroup
          ) {
            const msg = `Stage "${step.stage}" (${step.stepId}) states ${parsed} per group, contradicting simulationSpec replicatesPerGroup=${params.replicatesPerGroup}.`;
            if (!seen.has(msg)) {
              seen.add(msg);
              issues.push(msg);
            }
          }
        }
      }

      ALPHA_PATTERN.lastIndex = 0;
      let alphaMatch: RegExpExecArray | null;
      while ((alphaMatch = ALPHA_PATTERN.exec(clause)) !== null) {
        const parsedAlpha = Number.parseFloat(alphaMatch[1]);
        if (
          Number.isFinite(parsedAlpha) &&
          parsedAlpha > 0 &&
          parsedAlpha < 1 &&
          Math.abs(parsedAlpha - params.alphaThreshold) > 0.0005
        ) {
          const msg = `Stage "${step.stage}" (${step.stepId}) states alpha=${parsedAlpha}, contradicting simulationSpec alphaThreshold=${params.alphaThreshold}.`;
          if (!seen.has(msg)) {
            seen.add(msg);
            issues.push(msg);
          }
        }
      }

      if (
        !params.excludeEdgeWells &&
        EDGE_EXCLUDED_RE.test(clause) &&
        !EDGE_NEGATED_RE.test(clause)
      ) {
        const msg = `Stage "${step.stage}" (${step.stepId}) states edge wells are excluded, contradicting simulationSpec excludeEdgeWells=false.`;
        if (!seen.has(msg)) {
          seen.add(msg);
          issues.push(msg);
        }
      }

      if (!CORRECTION_NEGATED_RE.test(clause)) {
        if (BHFDR_RE.test(clause) && params.multipleTestingCorrection !== "bh-fdr") {
          const msg = `Stage "${step.stage}" (${step.stepId}) specifies BH-FDR correction, contradicting simulationSpec multipleTestingCorrection=${params.multipleTestingCorrection}.`;
          if (!seen.has(msg)) {
            seen.add(msg);
            issues.push(msg);
          }
        }
        if (BONFERRONI_RE.test(clause) && params.multipleTestingCorrection !== "bonferroni") {
          const msg = `Stage "${step.stage}" (${step.stepId}) specifies Bonferroni correction, contradicting simulationSpec multipleTestingCorrection=${params.multipleTestingCorrection}.`;
          if (!seen.has(msg)) {
            seen.add(msg);
            issues.push(msg);
          }
        }
      }
    }
  }

  return issues;
}
