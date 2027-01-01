import type {
  AuditEnvelope,
  AuditResult,
  ExperimentId,
  GateId,
  HardenedProtocolResponse,
  IntegrityGate,
  PresetId,
  ProtocolStep,
  SimulationParams,
  SimulationResult,
  Stage,
  Telemetry,
} from "@/lib/contracts";

import { effectiveType1Ceiling } from "@/lib/protocol-loop";

/**
 * View-model contract between the FalsifyLab UI (src/components/**) and the
 * workbench controller (src/lib/workbench-runtime.ts).
 *
 * The UI never calls the network, reads API keys, or fabricates results.
 * Every number rendered comes from `simulation`, `audit.result`,
 * `hardening.turns[].after`, or an actually observed `Telemetry` record.
 * Anything not yet observed is rendered as an explicit empty/pending state.
 */

export const PRIMARY_AUDIT_MODEL = "gemini-decision-2";
export const PRIMARY_HARDEN_MODEL = "gemini-4-hydrogen";

export const HARDENING_MAX_TURNS = 3;

export const HARDENING_TARGETS = {
  power: 0.8,
  type1Error: 0.05,
  integrity: 0.9,
} as const;

export type ApiErrorCode = Extract<AuditEnvelope, { ok: false }>["code"];

export type RequestStatus = "idle" | "loading" | "success" | "error";

export type SimulationStatus = "idle" | "loading" | "ready" | "error";

/** Resolved description of the protocol currently loaded in the workbench. */
export interface ActiveExperimentView {
  id: ExperimentId;
  title: string;
  shortTitle: string;
  description: string;
  /** Planted/known failure modes for presets; may be empty for custom Methods. */
  flaws: readonly string[];
  /** Original protocol steps (preset steps or compiled steps) used as the diff baseline. */
  protocolSteps: readonly ProtocolStep[];
  /** Human label for the source, e.g. "Preset 01" or "mutant_p53_methods.txt". */
  sourceName: string | null;
}

export interface AuditView {
  status: RequestStatus;
  result: AuditResult | null;
  telemetry: Telemetry | null;
  error: string | null;
  errorCode: ApiErrorCode | null;
  lastRunAt: number | null;
  canRun: boolean;
  disabledReason: string | null;
}

export interface CompileView {
  status: RequestStatus;
  error: string | null;
  errorCode: ApiErrorCode | null;
  sourceName: string | null;
  sourceChars: number | null;
  summary: string | null;
  warnings: readonly string[];
  telemetry: Telemetry | null;
  lastRunAt: number | null;
}

export interface IntegritySnapshot {
  passRate: number;
  passedGates: number;
  failedGates: number;
  notApplicableGates: number;
  totalGates: number;
}

export function summarizeAuditGates(audit: AuditResult) {
  const applicableGates = audit.gates.filter((gate) => gate.applicable !== false);
  const notApplicableGates = audit.gates.length - applicableGates.length;
  const passedGates = applicableGates.filter((gate) => gate.passed).length;
  const failedGates = applicableGates.length - passedGates;
  const totalApplicable = applicableGates.length;
  const passRate = totalApplicable > 0 ? passedGates / totalApplicable : audit.passRate;
  return {
    applicableGates,
    passedGates,
    failedGates,
    notApplicableGates,
    totalApplicable,
    passRate,
  };
}

export interface HardeningSnapshot {
  power: number;
  type1Error: number;
  seed: number;
  trials: number;
  params: SimulationParams;
  /**
   * Decision 2 gate summary. `null` means the audit result was not available
   * for this snapshot; render as "Not audited" — never as 0%.
   */
  integrity: IntegritySnapshot | null;
}

export interface TurnConvergence {
  powerMet: boolean;
  type1Met: boolean;
  /** `null` when no Decision 2 audit result was available for the turn. */
  integrityMet: boolean | null;
  converged: boolean;
}

export type HardeningTurnStatus = "running" | "verified" | "failed" | "rejected" | "error";

export type HardeningStage = "auditing" | "repairing" | "simulating" | "verifying";

export interface HardeningProgressView {
  stage: HardeningStage;
  /** 1-based turn currently being processed. */
  turn: number;
}

export interface HardeningTurnView {
  /** 1-based turn index; the loop is hard-capped at HARDENING_MAX_TURNS (3). */
  turn: 1 | 2 | 3;
  status: HardeningTurnStatus;
  summary: string | null;
  turnRationale: string | null;
  /** Model that actually served this turn (helped detect fallback). */
  modelId: string | null;
  latencyMs: number | null;
  outputTokens: number | null;
  cacheStatus: Telemetry["cacheStatus"] | null;
  interactionId: string | null;
  /** Metrics immediately before this turn's proposal. */
  before: HardeningSnapshot;
  /** Fresh Monte Carlo + Decision 2 results for the proposed protocol; null until verified. */
  after: HardeningSnapshot | null;
  /** Full Decision 2 gate results for this turn's proposal; null when audit was unavailable. */
  gateAudit: AuditResult | null;
  /** Validated, clamped simulation spec proposed by the model; null if rejected. */
  params: SimulationParams | null;
  protocolSteps: readonly ProtocolStep[];
  residualRisks: readonly string[];
  convergence: TurnConvergence | null;
  /** Gate IDs that still failed in this turn's Decision 2 audit. */
  unresolvedGateIds: readonly GateId[];
  /** Previously passing gate IDs that failed in this turn's candidate. */
  regressedGateIds: readonly GateId[];
  /** Cross-step sample-size or alpha contradictions found in candidate steps. */
  consistencyIssues: readonly string[];
  /** Whether the loop accepted this candidate as the new working protocol. */
  applied: boolean;
  /** True when the proposal repeated a design that was already measured. */
  duplicate: boolean;
  /** Non-fatal loop notes (e.g. "Decision 2 audit unavailable; integrity not scored"). */
  notes: readonly string[];
  error: string | null;
}

export type HardeningStatus =
  | "idle"
  | "running"
  | "converged"
  | "infeasible"
  | "exhausted"
  | "stopped"
  | "error";

export interface HardeningView {
  status: HardeningStatus;
  maxTurns: typeof HARDENING_MAX_TURNS;
  maxSampleBudget: number;
  turns: readonly HardeningTurnView[];
  baseline: HardeningSnapshot | null;
  /** Latest observed loop phase for the running turn; null when idle or finished. */
  progress: HardeningProgressView | null;
  error: string | null;
  stopReason: string | null;
  canStart: boolean;
  disabledReason: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface ExportView {
  status: "idle" | "exporting" | "success" | "error";
  canExport: boolean;
  disabledReason: string | null;
  lastFilename: string | null;
  lastExportedAt: number | null;
  error: string | null;
}

export interface ServiceStatusView {
  state: "unknown" | "checking" | "ready" | "degraded" | "unconfigured" | "offline";
  message: string | null;
  checkedAt: number | null;
}

export interface TelemetryView {
  /** Latest actually observed Decision 2 audit call. */
  audit: Telemetry | null;
  /** Latest actually observed Helium hardening call. */
  harden: Telemetry | null;
  /** Latest actually observed compile call. */
  compile: Telemetry | null;
}

export interface CompileMethodsInput {
  methodsText: string;
  sourceName: string | null;
}

export interface WorkbenchActions {
  /** Switch to one of the three curated presets (loads its params and steps). */
  selectPreset: (presetId: PresetId) => void;
  /** Change a single simulation parameter; runtime clamps and re-simulates. */
  setParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  /** Restore the active experiment's starting parameters. */
  resetParams: () => void;
  /** Cap the maximum replicates per group allowed during auto-hardening. */
  setMaxSampleBudget: (maxN: number) => void;
  /** Trigger (or retry) the 35-gate Decision 2 audit for current protocol + params. */
  runAudit: () => void | Promise<void>;
  /** Start the closed loop (max 3 turns). No-op while already running. */
  startHardening: () => void | Promise<void>;
  /** Abort an in-flight hardening loop; keeps completed turns. */
  stopHardening: () => void;
  /** Compile pasted/uploaded Methods prose into a clamped simulation spec. */
  compileMethods: (input: CompileMethodsInput) => void | Promise<void>;
  /** Re-check service/model availability for the telemetry pill. */
  refreshStatus: () => void | Promise<void>;
  /** Download the verification certificate JSON (lead owns generation). */
  exportCertificate: () => void | Promise<void>;
  /** Print the verification record / hardened protocol diff (lead owns window.print). */
  printCertificate: () => void;
}

export interface WorkbenchModel {
  /** "preset" while a curated preset is loaded; "custom" after Methods compilation. */
  mode: "preset" | "custom";
  activeExperimentId: ExperimentId;
  experiment: ActiveExperimentView;
  /** Live, editable simulation parameters (already clamped to contract bounds). */
  params: SimulationParams;
  /** Current protocol steps used by audit + DAG (baseline or compiled/hardened). */
  protocolSteps: readonly ProtocolStep[];
  /** All 35 gate definitions from src/lib/integrity-gates.ts, in group order. */
  gates: readonly IntegrityGate[];
  /**
   * True while the runtime is applying a hardening proposal to the live
   * design (params/protocol). All design-editing controls must be disabled so
   * a stale UI edit cannot overwrite the proposal mid-application.
   */
  designLocked: boolean;
  designLockReason: string | null;
  simulation: SimulationResult | null;
  simulationStatus: SimulationStatus;
  simulationError: string | null;
  audit: AuditView;
  hardening: HardeningView;
  compile: CompileView;
  telemetry: TelemetryView;
  exportState: ExportView;
  serviceStatus: ServiceStatusView;
  actions: WorkbenchActions;
}

/**
 * Narrowed helper for consumers that want the final hardened proposal
 * (latest turn with validated steps and verified metrics).
 */
export type VerifiedHardeningTurn = HardeningTurnView & {
  after: HardeningSnapshot;
  params: SimulationParams;
  convergence: TurnConvergence;
};

export function getVerifiedHardeningTurns(
  hardening: HardeningView,
): VerifiedHardeningTurn[] {
  return hardening.turns.filter(
    (turn): turn is VerifiedHardeningTurn =>
      (turn.status === "verified" || turn.status === "failed") &&
      turn.after !== null &&
      turn.params !== null &&
      turn.convergence !== null,
  );
}

export function getFinalHardenedTurn(
  hardening: HardeningView,
): VerifiedHardeningTurn | null {
  const turns = getVerifiedHardeningTurns(hardening);
  return turns.length > 0 ? turns[turns.length - 1] : null;
}

/**
 * Adapter helper for protocol-loop.ts: build a hardening snapshot from a
 * deterministic SimulationResult and an optional Decision 2 AuditResult.
 * A missing audit is preserved as `integrity: null`.
 */
export function makeHardeningSnapshot(
  params: SimulationParams,
  result: SimulationResult,
  audit: AuditResult | null,
): HardeningSnapshot {
  const summary = audit ? summarizeAuditGates(audit) : null;
  return {
    power: result.power,
    type1Error: result.type1Error,
    seed: result.seed,
    trials: result.trials,
    params,
    integrity: summary
      ? {
          passRate: summary.passRate,
          passedGates: summary.passedGates,
          failedGates: summary.failedGates,
          notApplicableGates: summary.notApplicableGates,
          totalGates: summary.totalApplicable,
        }
      : null,
  };
}

/** Target check used by the runtime and mirrored in the UI copy. */
export function evaluateConvergence(snapshot: HardeningSnapshot): TurnConvergence {
  const powerMet = snapshot.power >= HARDENING_TARGETS.power;
  const type1Met = snapshot.type1Error <= effectiveType1Ceiling(snapshot.params.alphaThreshold);
  const integrityMet =
    snapshot.integrity === null
      ? null
      : snapshot.integrity.passRate >= HARDENING_TARGETS.integrity;
  return {
    powerMet,
    type1Met,
    integrityMet,
    converged: powerMet && type1Met && integrityMet === true,
  };
}

/** Type guard helper for compiling the structured hardened response in the runtime. */
export type HardeningProposal = HardenedProtocolResponse;

/** Convenience alias used by the DAG/gates panels. */
export type StageGateMap = Partial<Record<Stage, readonly GateId[]>>;
