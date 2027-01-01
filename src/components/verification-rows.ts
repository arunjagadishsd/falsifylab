import { effectiveType1Ceiling } from "@/lib/protocol-loop";
import type { HardeningSnapshot } from "./workbench-model";
import { HARDENING_TARGETS } from "./workbench-model";
import { formatPercent, formatSignedPercent } from "./workbench-format";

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
      ? `${formatPercent(before.integrity.passRate, 0)} (${before.integrity.passedGates}/${before.integrity.totalGates})`
      : "Not audited"
    : "—";
  const afterIntegrity = after
    ? after.integrity
      ? `${formatPercent(after.integrity.passRate, 0)} (${after.integrity.passedGates}/${after.integrity.totalGates})`
      : "Not audited"
    : "—";

  const integrityDelta =
    before?.integrity && after?.integrity
      ? formatSignedPercent(after.integrity.passRate - before.integrity.passRate, 0)
      : "—";

  return [
    {
      key: "power",
      label: "Statistical power",
      target: `≥ ${formatPercent(HARDENING_TARGETS.power, 0)}`,
      before: before ? formatPercent(before.power, 1) : "—",
      after: after ? formatPercent(after.power, 1) : "—",
      delta: before && after ? formatSignedPercent(after.power - before.power, 1) : "—",
      tone: powerTone,
      note: after ? (powerTone === "ok" ? "Meets target" : "Below target") : "No hardened run yet",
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
          ? "Within ceiling"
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
