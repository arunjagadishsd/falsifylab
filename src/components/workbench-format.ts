import { stages } from "@/lib/contracts";
import type {
  GateGroup,
  GateId,
  IntegrityGate,
  ProtocolStep,
  Stage,
  WellAssignment,
} from "@/lib/contracts";

export function formatPercent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatSignedPercent(value: number, digits = 1): string {
  const pct = value * 100;
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "±";
  return `${sign}${Math.abs(pct).toFixed(digits)} pp`;
}

export function formatStandardError(value: number): string {
  return `${(value * 100).toFixed(2)} pp`;
}

export type MonteCarloInterval = readonly [low: number, high: number];

/** Wilson score interval for the rejection proportion from a fixed scenario. */
export function monteCarloInterval(estimate: number, trials: number): MonteCarloInterval {
  const z = 1.96;
  const adjustment = z ** 2 / trials;
  const center = (estimate + adjustment / 2) / (1 + adjustment);
  const half = z * Math.sqrt((estimate * (1 - estimate) + adjustment / 4) / trials) / (1 + adjustment);
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function formatMonteCarloCi([low, high]: MonteCarloInterval): string {
  return `${(low * 100).toFixed(2)}–${(high * 100).toFixed(2)}%`;
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

/** Deterministic UTC formatting (safe for SSR and hydration). */
export function formatTimestamp(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return "Not recorded";
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())} UTC`;
}

export function formatGateId(gateId: GateId | string): string {
  const spaced = gateId.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export const STAGE_ORDER: readonly Stage[] = stages;

export const STAGE_META: Record<Stage, { label: string; index: string; short: string }> = {
  prep: { label: "Prep", index: "01", short: "Reagents, controls & identity" },
  layout: { label: "Layout", index: "02", short: "Assignment, blocking & edge wells" },
  treatment: { label: "Treatment", index: "03", short: "Order, blinding & pipetting" },
  readout: { label: "Readout", index: "04", short: "Endpoint, units & raw data" },
  analysis: { label: "Analysis", index: "05", short: "Power, alpha, exclusions & tests" },
};

export const GATE_GROUP_ORDER: readonly GateGroup[] = [
  "randomization",
  "power",
  "controls",
  "confounders",
  "data",
];

export const GATE_GROUP_META: Record<GateGroup, { label: string; short: string }> = {
  randomization: { label: "Randomization & blinding", short: "RAND" },
  power: { label: "Sample size & power", short: "PWR" },
  controls: { label: "Controls & reagents", short: "CTRL" },
  confounders: { label: "Confounders & stopping rules", short: "CONF" },
  data: { label: "Data & bias hygiene", short: "DATA" },
};

export const ASSIGNMENT_ORDER: readonly WellAssignment[] = [
  "treatment",
  "control",
  "positive_ctrl",
  "blank",
  "excluded_edge",
];

export const ASSIGNMENT_META: Record<
  WellAssignment,
  { label: string; short: string; rgb: string }
> = {
  control: { label: "Control", short: "CTL", rgb: "28, 78, 216" },
  treatment: { label: "Treatment", short: "TRT", rgb: "176, 110, 18" },
  positive_ctrl: { label: "Positive control", short: "POS", rgb: "37, 110, 92" },
  blank: { label: "Blank", short: "BLK", rgb: "141, 131, 114" },
  excluded_edge: { label: "Excluded edge", short: "EXC", rgb: "86, 80, 72" },
};

export const HAZARD_META = {
  drift: {
    label: "Edge & batch drift",
    short: "DRIFT",
    gateIds: [
      "edge_wells_mitigated",
      "batch_effect_blocked",
      "plate_edge_randomized",
      "incubator_position_rotated",
    ] as readonly GateId[],
  },
  operator: {
    label: "Operator & order bias",
    short: "BIAS",
    gateIds: [
      "treatment_order_randomized",
      "pipetting_order_varied",
      "operator_blinded",
      "analysis_blinded",
    ] as readonly GateId[],
  },
  selection: {
    label: "Attrition & selection",
    short: "LOSS",
    gateIds: [
      "stopping_rule_prespecified",
      "outlier_criteria_prespecified",
      "missing_data_rule_stated",
      "exclusion_logging_required",
    ] as readonly GateId[],
  },
} as const;

export type HazardKey = keyof typeof HAZARD_META;

export function getStageProtocolStep(
  stage: Stage,
  protocolSteps: readonly ProtocolStep[],
): ProtocolStep | null {
  return protocolSteps.find((step) => step.stage === stage) ?? null;
}

/** Gate IDs linked to a stage from either gate definitions or mitigation tags. */
export function getStageGateIds(
  stage: Stage,
  gates: readonly IntegrityGate[],
  protocolSteps: readonly ProtocolStep[],
): GateId[] {
  const ids: GateId[] = [];
  const seen = new Set<GateId>();
  const push = (id: GateId) => {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const gate of gates) {
    if (gate.stage === stage) push(gate.id);
  }
  const step = getStageProtocolStep(stage, protocolSteps);
  if (step) {
    for (const id of step.mitigatesGateIds) push(id);
  }
  return ids;
}

export function formatModelRole(
  modelId: string | null,
  primaryModel: string,
): { label: string; isFallback: boolean } | null {
  if (!modelId) return null;
  if (modelId === primaryModel) return { label: "Primary model", isFallback: false };
  return { label: `Fallback · ${modelId}`, isFallback: true };
}

export const ACTION_LABELS: Record<ProtocolStep["action"], string> = {
  keep: "Keep",
  modify: "Modify",
  insert: "Insert",
};

export const CACHE_LABELS: Record<string, string> = {
  miss: "cache miss",
  hit: "cache hit",
  shared: "in-flight shared",
  bypass: "cache bypass",
};
