import type { GateId, ProtocolStep, Stage } from "@/lib/contracts";

export type StepDiffKind = "inserted" | "changed" | "unchanged" | "removed";

export interface StepDiffRow {
  kind: StepDiffKind;
  stepId: string;
  stage: Stage;
  /** Actual original wording from experiment.protocolSteps (baseline); null for inserted steps. */
  baselineText: string | null;
  /** Final wording from the final hardened turn; null for removed steps. */
  finalText: string | null;
  mitigatesGateIds: readonly GateId[];
}

export const STEP_DIFF_LABELS: Record<StepDiffKind, string> = {
  inserted: "Inserted",
  changed: "Changed",
  unchanged: "Unchanged",
  removed: "Removed",
};

function normalizeStepText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Baseline-to-final protocol comparison matched by stable stepId.
 *
 * Deliberately ignores each final step's own `originalText`/`action`: those are
 * relative to the immediately preceding turn, so on turn 2+ they can miss
 * differences from the original protocol. Final rows are emitted in final
 * order; removed baseline steps are placed before the next surviving baseline
 * step (or at the end) using baseline wording.
 */
export function buildBaselineToFinalDiff(
  baselineSteps: readonly ProtocolStep[],
  finalSteps: readonly ProtocolStep[],
): StepDiffRow[] {
  const baselineIndexById = new Map<string, number>();
  baselineSteps.forEach((step, index) => {
    if (!baselineIndexById.has(step.stepId)) baselineIndexById.set(step.stepId, index);
  });
  const finalById = new Map<string, ProtocolStep>();
  for (const step of finalSteps) {
    if (!finalById.has(step.stepId)) finalById.set(step.stepId, step);
  }

  const rows: StepDiffRow[] = [];
  const emittedRemoved = new Set<string>();
  let cursor = -1;

  const emitRemovedUntil = (limitExclusive: number) => {
    for (let i = cursor + 1; i < limitExclusive; i += 1) {
      const base = baselineSteps[i];
      if (!base || finalById.has(base.stepId) || emittedRemoved.has(base.stepId)) continue;
      emittedRemoved.add(base.stepId);
      rows.push({
        kind: "removed",
        stepId: base.stepId,
        stage: base.stage,
        baselineText: base.hardenedText,
        finalText: null,
        mitigatesGateIds: [],
      });
    }
  };

  for (const finalStep of finalSteps) {
    const baseIndex = baselineIndexById.get(finalStep.stepId);
    if (baseIndex === undefined) {
      rows.push({
        kind: "inserted",
        stepId: finalStep.stepId,
        stage: finalStep.stage,
        baselineText: null,
        finalText: finalStep.hardenedText,
        mitigatesGateIds: finalStep.mitigatesGateIds,
      });
      continue;
    }

    if (baseIndex > cursor) emitRemovedUntil(baseIndex);
    const base = baselineSteps[baseIndex];
    const changed =
      normalizeStepText(base.hardenedText) !== normalizeStepText(finalStep.hardenedText);
    rows.push({
      kind: changed ? "changed" : "unchanged",
      stepId: finalStep.stepId,
      stage: finalStep.stage,
      baselineText: base.hardenedText,
      finalText: finalStep.hardenedText,
      mitigatesGateIds: finalStep.mitigatesGateIds,
    });
    cursor = Math.max(cursor, baseIndex);
  }

  emitRemovedUntil(baselineSteps.length);
  return rows;
}
