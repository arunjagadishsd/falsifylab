import { effectiveType1Ceiling } from "@/lib/protocol-loop";
import type { HardeningSnapshot } from "./workbench-model";
import { HARDENING_TARGETS } from "./workbench-model";
import { formatPercent, formatSignedPercent, monteCarloInterval } from "./workbench-format";

export type RowTone = "ok" | "bad" | "idle";

export interface CompareRow {
  key: string;
  label: string;
  target: string;
  before: string;
  after: string;
  delta: string;
  tone: RowTone;
  note: string;
}

export function buildComparisonRows(
  before: HardeningSnapshot | null,
  after: HardeningSnapshot | null,
): CompareRow[] {
  const powerTone: RowTone = after ? (after.power >= HARDENING_TARGETS.power ? "ok" : "bad") : "idle";
  const type1Ceiling = after
    ? effectiveType1Ceiling(after.params.alphaThreshold)
    : before
      ? effectiveType1Ceiling(before.params.alphaThreshold)
      : HARDENING_TARGETS.type1Error;
  const type1Tone: RowTone = after
    ? after.type1Error <= type1Ceiling
      ? "ok"
      : "bad"
    : "idle";
  const integrityTone: RowTone = !after
    ? "idle"
    : after.integrity === null
      ? "idle"
      : after.integrity.passRate >= HARDENING_TARGETS.integrity
        ? "ok"
        : "bad";

  const beforeIntegrity = before
    ? before.integrity
      ? `${formatPercent(before.integrity.passRate, 1)} (${before.integrity.passedGates}/${before.integrity.totalGates}${before.integrity.notApplicableGates > 0 ? ` · ${before.integrity.notApplicableGates} N/A` : ""})`
      : "Not audited"
    : "—";
  const afterIntegrity = after
    ? after.integrity
      ? `${formatPercent(after.integrity.passRate, 1)} (${after.integrity.passedGates}/${after.integrity.totalGates}${after.integrity.notApplicableGates > 0 ? ` · ${after.integrity.notApplicableGates} N/A` : ""})`
      : "Not audited"
    : "—";

  const integrityDelta =
    before?.integrity && after?.integrity
      ? formatSignedPercent(after.integrity.passRate - before.integrity.passRate, 1)
      : "—";

  const sampleRatio =
    before && after
      ? after.params.replicatesPerGroup / Math.max(1, before.params.replicatesPerGroup)
      : null;
  const sampleDelta =
    before && after
      ? after.params.replicatesPerGroup - before.params.replicatesPerGroup
      : null;
  const sampleDeltaText =
    sampleDelta !== null && sampleRatio !== null
      ? `${sampleDelta >= 0 ? "+" : ""}${sampleDelta} (${sampleRatio.toFixed(2)}×)`
      : "—";

  const powerCi = after ? monteCarloInterval(after.power, after.trials) : null;
  const type1Ci = after ? monteCarloInterval(after.type1Error, after.trials) : null;
  const powerBorderline = Boolean(
    after && powerTone === "ok" && powerCi && powerCi[0] < HARDENING_TARGETS.power,
  );
  const type1Borderline = Boolean(
    after && type1Tone === "ok" && type1Ci && type1Ci[1] > type1Ceiling,
  );

  return [
    {
      key: "sample-size",
      label: "Sample size (n / group)",
      target: "≤ budget",
      before: before ? `${before.params.replicatesPerGroup}/group` : "—",
      after: after ? `${after.params.replicatesPerGroup}/group` : "—",
      delta: sampleDeltaText,
      tone: after ? (sampleRatio !== null && sampleRatio > 2 ? "idle" : "ok") : "idle",
      note: after
        ? sampleRatio !== null && sampleRatio > 1
          ? `Requires ${sampleRatio.toFixed(2)}× more samples per group`
          : "No sample increase"
        : "No hardened run yet",
    },
    {
      key: "power",
      label: "Statistical power",
      target: `≥ ${formatPercent(HARDENING_TARGETS.power, 0)}`,
      before: before ? formatPercent(before.power, 1) : "—",
      after: after ? formatPercent(after.power, 1) : "—",
      delta: before && after ? formatSignedPercent(after.power - before.power, 1) : "—",
      tone: powerTone,
      note: after
        ? powerTone === "ok"
          ? powerBorderline
            ? "Meets target (borderline 95% CI)"
            : "Meets target"
          : "Below target"
        : "No hardened run yet",
    },
    {
      key: "type1",
      label: "False-positive rate (Type I)",
      target: `≤ ${formatPercent(type1Ceiling, 2)}`,
      before: before ? formatPercent(before.type1Error, 2) : "—",
      after: after ? formatPercent(after.type1Error, 2) : "—",
      delta: before && after ? formatSignedPercent(after.type1Error - before.type1Error, 2) : "—",
      tone: type1Tone,
      note: after
        ? type1Tone === "ok"
          ? type1Borderline
            ? "Within ceiling (borderline 95% CI)"
            : "Within ceiling"
          : "Exceeds ceiling"
        : "No hardened run yet",
    },
    {
      key: "integrity",
      label: "Decision 2 integrity",
      target: `≥ ${formatPercent(HARDENING_TARGETS.integrity, 0)}`,
      before: beforeIntegrity,
      after: afterIntegrity,
      delta: integrityDelta,
      tone: integrityTone,
      note: !after
        ? "No hardened run yet"
        : after.integrity === null
          ? "Audit unavailable for this turn — not scored"
          : integrityTone === "ok"
            ? "Meets target"
            : "Below target",
    },
  ];
}
