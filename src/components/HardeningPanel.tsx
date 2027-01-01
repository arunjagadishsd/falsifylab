import {
  ArrowRight,
  Check,
  CircleDashed,
  LoaderCircle,
  Minus,
  ShieldCheck,
  Sparkles,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import type { IntegrityGate, ProtocolStep } from "@/lib/contracts";
import { effectiveType1Ceiling } from "@/lib/protocol-loop";
import type {
  HardeningProgressView,
  HardeningSnapshot,
  HardeningStage,
  HardeningTurnView,
  TurnConvergence,
  WorkbenchModel,
} from "./workbench-model";
import {
  HARDENING_MAX_TURNS,
  HARDENING_TARGETS,
  PRIMARY_HARDEN_MODEL,
  evaluateConvergence,
} from "./workbench-model";
import {
  ACTION_LABELS,
  CACHE_LABELS,
  STAGE_META,
  formatGateId,
  formatModelRole,
  formatPercent,
  formatSignedPercent,
  monteCarloInterval,
} from "./workbench-format";

type Tone = "ok" | "bad" | "idle" | "pending";

const TONE_ICON: Record<Tone, typeof Check> = {
  ok: Check,
  bad: X,
  idle: Minus,
  pending: CircleDashed,
};

const HARDENING_STAGES: readonly { id: HardeningStage; label: string; detail: string }[] = [
  { id: "auditing", label: "Auditing", detail: "35-gate Decision 2 audit" },
  { id: "repairing", label: "Repairing", detail: "Model protocol proposal" },
  { id: "simulating", label: "Simulating", detail: "10,000-trial re-run" },
  { id: "verifying", label: "Verifying", detail: "Gate re-audit & targets" },
];

type StageState = "done" | "active" | "pending" | "unavailable";

const STAGE_STATE_LABEL: Record<StageState, string> = {
  done: "Done",
  active: "In progress",
  pending: "Queued",
  unavailable: "Not audited",
};

function StageTrack({
  progress,
  baseline,
  turns,
}: {
  progress: HardeningProgressView | null;
  baseline: HardeningSnapshot | null;
  turns: readonly HardeningTurnView[];
}) {
  const runningTurn = turns.find((turn) => turn.status === "running")?.turn ?? null;
  const progressBelongs =
    progress !== null && runningTurn !== null && progress.turn === runningTurn;
  const activeIndex = progressBelongs
    ? HARDENING_STAGES.findIndex((stage) => stage.id === progress.stage)
    : -1;
  const auditObserved =
    baseline?.integrity != null || turns.some((turn) => turn.gateAudit !== null);

  return (
    <ol className="stage-track" aria-label="Hardening stages in progress">
      {HARDENING_STAGES.map((stage, index) => {
        let state: StageState;
        if (stage.id === "auditing") {
          state =
            activeIndex === 0
              ? "active"
              : auditObserved
                ? "done"
                : activeIndex > 0
                  ? "unavailable"
                  : "pending";
        } else if (activeIndex === -1) {
          state = "pending";
        } else if (index < activeIndex) {
          state = "done";
        } else if (index === activeIndex) {
          state = "active";
        } else {
          state = "pending";
        }
        return (
          <li
            key={stage.id}
            className={`stage-item stage-${state}`}
            aria-current={state === "active" ? "step" : undefined}
          >
            <span className="stage-marker" aria-hidden="true">
              {state === "done" ? (
                <Check size={11} strokeWidth={2.4} />
              ) : state === "active" ? (
                <LoaderCircle size={11} className="spin" />
              ) : state === "unavailable" ? (
                <Minus size={11} strokeWidth={2.4} />
              ) : (
                index + 1
              )}
            </span>
            <span className="stage-copy">
              <span className="stage-label">{stage.label}</span>
              <span className="stage-detail">{stage.detail}</span>
              <span className="sr-only"> — {STAGE_STATE_LABEL[state]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

interface TargetChipProps {
  label: string;
  threshold: string;
  state: Tone;
  stateLabel: string;
}

function TargetChip({ label, threshold, state, stateLabel }: TargetChipProps) {
  const Icon = TONE_ICON[state];
  return (
    <li className={`target-chip target-${state}`}>
      <span className="target-chip-icon" aria-hidden="true">
        <Icon size={12} strokeWidth={2.2} />
      </span>
      <span className="target-chip-label">{label}</span>
      <span className="target-chip-threshold">{threshold}</span>
      <span className="sr-only"> — {stateLabel}</span>
    </li>
  );
}

function signedOrDash(after: number | null, before: number | null, digits: number): string {
  if (after === null || before === null) return "—";
  return formatSignedPercent(after - before, digits);
}

function TurnMetrics({ turn }: { turn: HardeningTurnView }) {
  const { before, after, convergence } = turn;
  const resolved: TurnConvergence | null =
    convergence ?? (after ? evaluateConvergence(after) : null);

  const powerTone: Tone = after === null ? "pending" : resolved?.powerMet ? "ok" : "bad";
  const type1Tone: Tone = after === null ? "pending" : resolved?.type1Met ? "ok" : "bad";
  const turnType1Ceiling = effectiveType1Ceiling((after ?? before).params.alphaThreshold);
  const powerCi = after ? monteCarloInterval(after.power, after.trials) : null;
  const type1Ci = after ? monteCarloInterval(after.type1Error, after.trials) : null;
  const powerBorderline = Boolean(
    after && resolved?.powerMet && powerCi && powerCi[0] < HARDENING_TARGETS.power,
  );
  const type1Borderline = Boolean(
    after && resolved?.type1Met && type1Ci && type1Ci[1] > turnType1Ceiling,
  );
  const integrityMissing = after !== null && after.integrity === null;
  const integrityTone: Tone =
    after === null ? "pending" : integrityMissing ? "idle" : resolved?.integrityMet ? "ok" : "bad";

  const integrityBeforeText = before.integrity
    ? `${formatPercent(before.integrity.passRate, 1)} (${before.integrity.passedGates}/${before.integrity.totalGates}${before.integrity.notApplicableGates > 0 ? ` · ${before.integrity.notApplicableGates} N/A` : ""})`
    : "Not audited";
  const integrityAfterText =
    after === null
      ? "Pending"
      : after.integrity
        ? `${formatPercent(after.integrity.passRate, 1)} (${after.integrity.passedGates}/${after.integrity.totalGates}${after.integrity.notApplicableGates > 0 ? ` · ${after.integrity.notApplicableGates} N/A` : ""})`
        : "Not audited";

  return (
    <div className="turn-metrics">
      <div className={`turn-metric turn-tone-${powerTone}`}>
        <span className="turn-metric-label">Power</span>
        <span className="turn-metric-values">
          <span className="turn-before">{formatPercent(before.power, 1)}</span>
          <ArrowRight size={12} aria-hidden="true" />
          <span className="turn-after">{after ? formatPercent(after.power, 1) : "Pending"}</span>
        </span>
        <span className="turn-metric-foot">
          <span>{after ? signedOrDash(after.power, before.power, 1) : "±— pp"}</span>
          <span className="turn-verdict">
            {after === null
              ? "Awaiting re-simulation"
              : resolved?.powerMet
                ? powerBorderline
                  ? "Meets ≥ 80% (borderline CI)"
                  : "Meets ≥ 80%"
                : "Below 80%"}
          </span>
        </span>
      </div>

      <div className={`turn-metric turn-tone-${type1Tone}`}>
        <span className="turn-metric-label">Type-I error</span>
        <span className="turn-metric-values">
          <span className="turn-before">{formatPercent(before.type1Error, 2)}</span>
          <ArrowRight size={12} aria-hidden="true" />
          <span className="turn-after">
            {after ? formatPercent(after.type1Error, 2) : "Pending"}
          </span>
        </span>
        <span className="turn-metric-foot">
          <span>{after ? signedOrDash(after.type1Error, before.type1Error, 2) : "±— pp"}</span>
          <span className="turn-verdict">
            {after === null
              ? "Awaiting re-simulation"
              : resolved?.type1Met
                ? type1Borderline
                  ? `Within ≤ ${formatPercent(turnType1Ceiling, 2)} (borderline CI)`
                  : `Within ≤ ${formatPercent(turnType1Ceiling, 2)}`
                : `Exceeds ${formatPercent(turnType1Ceiling, 2)}`}
          </span>
        </span>
      </div>

      <div className={`turn-metric turn-tone-${integrityTone}`}>
        <span className="turn-metric-label">Decision 2 integrity</span>
        <span className="turn-metric-values">
          <span className="turn-before">{integrityBeforeText}</span>
          <ArrowRight size={12} aria-hidden="true" />
          <span className="turn-after">{integrityAfterText}</span>
        </span>
        <span className="turn-metric-foot">
          <span>
            {after && after.integrity && before.integrity
              ? signedOrDash(after.integrity.passRate, before.integrity.passRate, 1)
              : "—"}
          </span>
          <span className="turn-verdict">
            {after === null
              ? "Awaiting re-audit"
              : integrityMissing
                ? "Not audited — no score"
                : resolved?.integrityMet
                  ? "Meets ≥ 90%"
                  : "Below 90%"}
          </span>
        </span>
      </div>
    </div>
  );
}

function StepDiff({
  steps,
  gates,
}: {
  steps: readonly ProtocolStep[];
  gates: readonly IntegrityGate[];
}) {
  const gateLabels = new Map<string, string>();
  for (const gate of gates) gateLabels.set(gate.id, gate.label);

  return (
    <ol className="diff-list">
      {steps.map((step, index) => (
        <li key={`${step.stepId}-${index}`} className={`diff-step diff-${step.action}`}>
          <div className="diff-step-head">
            <span className="diff-stage">
              {STAGE_META[step.stage].index} · {STAGE_META[step.stage].label}
            </span>
            <span className={`chip chip-action chip-action-${step.action}`}>
              {ACTION_LABELS[step.action]}
            </span>
          </div>
          {step.action !== "keep" && step.originalText ? (
            <p className="diff-original">
              <span className="diff-tag">Before</span>
              {step.originalText}
            </p>
          ) : null}
          <p className="diff-hardened">
            {step.action !== "keep" ? <span className="diff-tag">After</span> : null}
            {step.hardenedText}
          </p>
          {step.mitigatesGateIds.length > 0 ? (
            <ul className="diff-gates" aria-label="Gates addressed by this step">
              {step.mitigatesGateIds.map((gateId) => (
                <li key={gateId}>{gateLabels.get(gateId) ?? formatGateId(gateId)}</li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function TurnCard({ turn, gates }: { turn: HardeningTurnView; gates: readonly IntegrityGate[] }) {
  const role = formatModelRole(turn.modelId, PRIMARY_HARDEN_MODEL);
  const changedSteps = turn.protocolSteps.filter((step) => step.action !== "keep").length;
  const canShowDetails = turn.protocolSteps.length > 0 || turn.residualRisks.length > 0;
  const converged = turn.status === "verified" && turn.convergence?.converged === true;
  const auditUnavailable = turn.after !== null && turn.after.integrity === null;
  const gateLabels = new Map<string, string>();
  for (const gate of gates) gateLabels.set(gate.id, gate.label);
  const unresolvedLabels = turn.unresolvedGateIds.map(
    (gateId) => gateLabels.get(gateId) ?? formatGateId(gateId),
  );
  const regressedLabels = turn.regressedGateIds.map(
    (gateId) => gateLabels.get(gateId) ?? formatGateId(gateId),
  );

  const statusChip = (() => {
    switch (turn.status) {
      case "running":
        return (
          <span className="chip chip-warn">
            <LoaderCircle size={11} className="spin" aria-hidden="true" />
            Running
          </span>
        );
      case "verified":
        return <span className="chip chip-cobalt">Verified</span>;
      case "failed":
        return <span className="chip chip-coral">Targets short</span>;
      case "rejected":
        return (
          <span className="chip chip-coral">
            {turn.duplicate ? "Duplicate — not applied" : "Not applied"}
          </span>
        );
      case "error":
        return <span className="chip chip-coral">Error</span>;
    }
  })();

  const hasConsistencyIssues = turn.consistencyIssues.length > 0;
  const outcomeChip = converged
    ? "Converged — targets met"
    : hasConsistencyIssues
      ? "Cross-step contradiction — not applied"
      : auditUnavailable
        ? "Audit unavailable — integrity not scored"
        : turn.duplicate
          ? "Repeated a measured design"
          : !turn.applied
            ? "Passing gates lost — not applied"
            : "Targets not all met";

  return (
    <article className={`turn-card turn-${turn.status}`} aria-label={`Hardening turn ${turn.turn}`}>
      <div className="turn-head">
        <div className="turn-title-group">
          <span className="turn-number">Turn {turn.turn}</span>
          {statusChip}
          {turn.status !== "running" && !turn.error ? (
            <span className={`chip ${converged ? "chip-cobalt" : auditUnavailable ? "chip-warn" : "chip-quiet"}`}>
              {outcomeChip}
            </span>
          ) : null}
        </div>
        {turn.modelId ? (
          <span className="turn-telemetry">
            {turn.modelId}
            {turn.latencyMs !== null ? ` · ${turn.latencyMs} ms` : ""}
            {turn.outputTokens !== null ? ` · ${turn.outputTokens} out` : ""}
            {turn.cacheStatus ? ` · ${CACHE_LABELS[turn.cacheStatus] ?? turn.cacheStatus}` : ""}
          </span>
        ) : null}
      </div>

      {role?.isFallback ? (
        <p className="turn-fallback">
          <TriangleAlert size={12} aria-hidden="true" />
          Served by fallback model {turn.modelId}; primary {PRIMARY_HARDEN_MODEL} was not used for
          this turn.
        </p>
      ) : null}

      {turn.status === "running" && !turn.summary ? (
        <p className="turn-running-copy">
          <LoaderCircle size={13} className="spin" aria-hidden="true" />
          Proposing a hardened protocol, re-simulating 10,000 trials, then re-auditing 35 gates…
        </p>
      ) : null}

      {turn.summary ? <p className="turn-summary">{turn.summary}</p> : null}
      {turn.turnRationale ? (
        <p className="turn-rationale">
          <span className="eyebrow">Rationale</span>
          {turn.turnRationale}
        </p>
      ) : null}

      <TurnMetrics turn={turn} />

      {turn.after ? (
        <p className="turn-mc-note">
          Re-simulation: {turn.after.trials.toLocaleString("en-US")} trials · seed {turn.after.seed}
          {" · "}Sample cost: n={turn.before.params.replicatesPerGroup} →{" "}
          {turn.after.params.replicatesPerGroup}/group (
          {(turn.after.params.replicatesPerGroup / Math.max(1, turn.before.params.replicatesPerGroup)).toFixed(2)}×)
          {turn.after.integrity ? "" : " · Decision 2 audit unavailable for this turn"}
        </p>
      ) : null}

      {hasConsistencyIssues ? (
        <div className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          <div>
            <strong>Cross-step contradiction detected</strong>
            <span>{turn.consistencyIssues.join(" ")}</span>
          </div>
        </div>
      ) : null}

      {turn.error ? (
        <p className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          {turn.error}
        </p>
      ) : null}

      {turn.notes.length > 0 ? (
        <ul className="turn-notes">
          {turn.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      ) : null}

      {turn.status !== "running" && unresolvedLabels.length > 0 ? (
        <div className="turn-unresolved">
          <span className="eyebrow eyebrow-coral">
            Unresolved gates · {unresolvedLabels.length}
          </span>
          <ul className="unresolved-gate-list" aria-label={`Unresolved gates after turn ${turn.turn}`}>
            {unresolvedLabels.map((label, index) => (
              <li key={`${turn.unresolvedGateIds[index]}-${index}`}>{label}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {turn.status !== "running" && regressedLabels.length > 0 ? (
        <div className="turn-regressed" role="note">
          <TriangleAlert size={12} aria-hidden="true" />
          <span>
            Passing gates lost in this candidate: {regressedLabels.join(" · ")}. The accepted protocol
            was kept unchanged.
          </span>
        </div>
      ) : null}

      {canShowDetails ? (
        <details className="turn-details">
          <summary>
            Protocol diff
            <span className="turn-details-count">
              {changedSteps} changed of {turn.protocolSteps.length} steps
              {turn.residualRisks.length > 0
                ? ` · ${turn.residualRisks.length} residual risk${turn.residualRisks.length === 1 ? "" : "s"}`
                : ""}
            </span>
          </summary>
          <div className="turn-details-body">
            {turn.protocolSteps.length > 0 ? <StepDiff steps={turn.protocolSteps} gates={gates} /> : null}
            {turn.residualRisks.length > 0 ? (
              <div className="residual-risks">
                <span className="eyebrow eyebrow-coral">Residual risks</span>
                <ul>
                  {turn.residualRisks.map((risk, index) => (
                    <li key={index}>{risk}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </article>
  );
}

export default function HardeningPanel({ model }: { model: WorkbenchModel }) {
  const { hardening, actions, simulation, audit, designLocked, designLockReason, gates } = model;
  const running = hardening.status === "running";
  const turns = [...hardening.turns]
    .filter((turn) => turn.turn >= 1 && turn.turn <= HARDENING_MAX_TURNS)
    .sort((a, b) => a.turn - b.turn);

  const type1Ceiling = effectiveType1Ceiling(model.params.alphaThreshold);
  const powerMet = simulation ? simulation.power >= HARDENING_TARGETS.power : null;
  const type1Met = simulation ? simulation.type1Error <= type1Ceiling : null;
  const integrityMet = audit.result ? audit.result.passRate >= HARDENING_TARGETS.integrity : null;

  const baseline: HardeningSnapshot | null = hardening.baseline;

  const statusCopy: Record<typeof hardening.status, string> = {
    idle: "Ready · nothing applied until you start",
    running: `Running · turn ${turns.length === 0 ? 1 : Math.min(turns.length, HARDENING_MAX_TURNS)} of ${HARDENING_MAX_TURNS}`,
    converged: "Converged · all three targets met",
    infeasible: `Stopped early · power ceiling reached at n = ${hardening.maxSampleBudget}`,
    exhausted: "Stopped · 3-turn cap reached",
    stopped: "Stopped by operator",
    error: "Loop halted on error",
  };

  function railState(index: number): { state: string; label: string } {
    const turn = turns.find((item) => item.turn === index);
    if (turn) {
      switch (turn.status) {
        case "running":
          return { state: "active", label: "Running" };
        case "verified":
          return {
            state: "done",
            label: turn.convergence?.converged ? "Converged" : "Verified",
          };
        case "failed":
          return { state: "warn", label: "Targets short" };
        case "rejected":
          return { state: "warn", label: turn.duplicate ? "Duplicate" : "Not applied" };
        case "error":
          return { state: "error", label: "Error" };
      }
    }
    if (hardening.status === "running" && index === turns.length + 1) {
      return { state: "active", label: "In progress" };
    }
    if (
      hardening.status === "converged" ||
      hardening.status === "infeasible" ||
      hardening.status === "exhausted" ||
      hardening.status === "stopped"
    ) {
      return { state: "skipped", label: "Not run" };
    }
    return { state: "pending", label: "Queued" };
  }

  return (
    <section className="card hardening-card" aria-labelledby="hardening-title">
      <div className="card-topline">
        <span className="eyebrow" id="hardening-title">
          <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
          Closed-loop hardening
        </span>
        <span className="chip chip-quiet">Gemini 4 Hydrogen × Monte Carlo · ≤ {HARDENING_MAX_TURNS} turns</span>
      </div>

      <div className="hardening-intro">
        <h2 className="hardening-heading">Auto-harden the protocol against its own failures.</h2>
        <p>
          Gemini proposes a schema-validated protocol and simulation spec. Each proposal is
          re-run for 10,000 seeded trials and re-audited across 35 Decision 2 gates, rejecting
          regressions.
        </p>
      </div>

      <ul className="target-strip" aria-label="Convergence thresholds and current status">
        <TargetChip
          label="Power"
          threshold={`≥ ${formatPercent(HARDENING_TARGETS.power, 0)}`}
          state={powerMet === null ? "idle" : powerMet ? "ok" : "bad"}
          stateLabel={powerMet === null ? "awaiting simulation" : powerMet ? "met" : "not met"}
        />
        <TargetChip
          label="Type-I"
          threshold={`≤ ${formatPercent(type1Ceiling, 2)}`}
          state={type1Met === null ? "idle" : type1Met ? "ok" : "bad"}
          stateLabel={type1Met === null ? "awaiting simulation" : type1Met ? "met" : "not met"}
        />
        <TargetChip
          label="Integrity"
          threshold={`≥ ${formatPercent(HARDENING_TARGETS.integrity, 0)}`}
          state={integrityMet === null ? "idle" : integrityMet ? "ok" : "bad"}
          stateLabel={integrityMet === null ? "not yet audited" : integrityMet ? "met" : "not met"}
        />
      </ul>

      <div className="hardening-controls">
        {running ? (
          <button
            type="button"
            className="coral-button"
            onClick={() => actions.stopHardening()}
          >
            <Square size={13} fill="currentColor" aria-hidden="true" />
            Stop loop
          </button>
        ) : (
          <button
            type="button"
            className="primary-button"
            onClick={() => void actions.startHardening()}
            disabled={!hardening.canStart || designLocked}
            title={
              designLocked
                ? (designLockReason ?? "Inputs are locked while a proposal is applied")
                : hardening.canStart
                  ? "Run Gemini hardening with deterministic re-verification"
                  : (hardening.disabledReason ?? "Hardening is not available yet")
            }
          >
            <Sparkles size={15} aria-hidden="true" />
            Auto-harden protocol
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
        <label className="budget-control" htmlFor="max-sample-budget-input">
          <span>Max sample budget</span>
          <input
            id="max-sample-budget-input"
            type="number"
            min={4}
            max={96}
            step={1}
            value={hardening.maxSampleBudget}
            disabled={running || designLocked}
            onChange={(e) => {
              const parsed = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(parsed)) actions.setMaxSampleBudget(parsed);
            }}
          />
          <span className="budget-unit">n/group</span>
        </label>
        {hardening.maxSampleBudget < 96 && simulation && simulation.power < HARDENING_TARGETS.power ? (
          <p className="quiet-copy">
            Budget cap active (n ≤ {hardening.maxSampleBudget}/group): if 80% power is unreachable
            within this cap, the loop stops once Type-I and integrity targets pass.
          </p>
        ) : null}
        <div className="hardening-status">
          <span className={`status-line status-${hardening.status}`}>
            <ShieldCheck size={13} aria-hidden="true" />
            {statusCopy[hardening.status]}
          </span>
          {!running && !hardening.canStart && hardening.disabledReason ? (
            <span className="hardening-disabled-reason">{hardening.disabledReason}</span>
          ) : null}
          {designLocked ? (
            <span className="hardening-disabled-reason">
              {designLockReason ?? "Applying proposal — design inputs are temporarily locked."}
            </span>
          ) : null}
        </div>
      </div>

      {running ? (
        <StageTrack
          progress={hardening.progress}
          baseline={baseline}
          turns={turns}
        />
      ) : null}

      <ol className="turn-rail" aria-label={`Hardening turns, maximum ${HARDENING_MAX_TURNS}`}>
        {Array.from({ length: HARDENING_MAX_TURNS }, (_, index) => {
          const turnNumber = index + 1;
          const rail = railState(turnNumber);
          return (
            <li key={turnNumber} className={`rail-slot rail-${rail.state}`}>
              <span className="rail-marker" aria-hidden="true">
                {rail.state === "done" ? (
                  <Check size={12} strokeWidth={2.4} />
                ) : rail.state === "error" ? (
                  <X size={12} strokeWidth={2.4} />
                ) : rail.state === "warn" ? (
                  <Minus size={12} strokeWidth={2.4} />
                ) : rail.state === "active" ? (
                  <LoaderCircle size={12} className="spin" />
                ) : (
                  String(turnNumber).padStart(2, "0")
                )}
              </span>
              <span className="rail-copy">
                <span className="rail-title">Turn {turnNumber}</span>
                <span className="rail-state">{rail.label}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {hardening.error ? (
        <p className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          {hardening.error}
        </p>
      ) : null}
      {hardening.stopReason ? (
        <p className="hardening-stop-reason" role="status">
          {hardening.stopReason}
        </p>
      ) : null}

      {baseline ? (
        <p className="hardening-baseline">
          Baseline snapshot: Power {formatPercent(baseline.power, 1)} · Type-I{" "}
          {formatPercent(baseline.type1Error, 2)} · Integrity{" "}
          {baseline.integrity
            ? `${formatPercent(baseline.integrity.passRate, 1)} (${baseline.integrity.passedGates}/${baseline.integrity.totalGates}${baseline.integrity.notApplicableGates > 0 ? ` · ${baseline.integrity.notApplicableGates} N/A` : ""})`
            : "Not audited"}
        </p>
      ) : null}

      {turns.length > 0 ? (
        <div className="turns-stack">
          {turns.map((turn) => (
            <TurnCard key={turn.turn} turn={turn} gates={gates} />
          ))}
        </div>
      ) : (
        <div className="turns-empty">
          <CircleDashed size={15} aria-hidden="true" />
          <span>
            {designLocked
              ? "Applying a hardening proposal — results will appear here."
              : "No hardening turns yet. Each verified turn records its own model, latency, Monte Carlo re-run, gate audit, and protocol diff."}
          </span>
        </div>
      )}
    </section>
  );
}
