"use client";

import { useMemo } from "react";
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  ListFilter,
  LoaderCircle,
  Minus,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { gateIdGroups } from "@/lib/contracts";
import type { GateGroup, GateId, GateResult, IntegrityGate, Stage } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import { PRIMARY_AUDIT_MODEL, summarizeAuditGates } from "./workbench-model";
import {
  ACTION_LABELS,
  GATE_GROUP_META,
  GATE_GROUP_ORDER,
  STAGE_META,
  formatGateId,
  formatModelRole,
  formatPercent,
  getStageGateIds,
  getStageProtocolStep,
} from "./workbench-format";

interface GateLite {
  id: GateId;
  group: GateGroup;
  label: string;
  instruction: string | null;
  stage: Stage | null;
  kind: IntegrityGate["kind"] | null;
}

interface GatesPanelProps {
  model: WorkbenchModel;
  selectedStage: Stage | null;
  onSelectStage: (stage: Stage | null) => void;
  showAllGates: boolean;
  onShowAllGatesChange: (showAll: boolean) => void;
}

const TOTAL_GATE_COUNT = Object.values(gateIdGroups).flat().length;

function gateValueLabel(result: GateResult, kind: IntegrityGate["kind"] | null): string {
  if (kind === "score") return `score ${result.value.toFixed(1)}/3`;
  if (kind === "noul") return `${Math.round(result.value * 100)}% P(pass)`;
  return `value ${result.value.toFixed(2)}`;
}

export default function GatesPanel({
  model,
  selectedStage,
  onSelectStage,
  showAllGates,
  onShowAllGatesChange,
}: GatesPanelProps) {
  const { audit, gates, protocolSteps, actions, designLocked } = model;

  const gateList = useMemo<GateLite[]>(() => {
    if (gates.length > 0) {
      return gates.map((gate) => ({
        id: gate.id,
        group: gate.group,
        label: gate.label,
        instruction: gate.instruction,
        stage: gate.stage,
        kind: gate.kind,
      }));
    }
    return GATE_GROUP_ORDER.flatMap((group) =>
      (gateIdGroups[group] as readonly GateId[]).map((id) => ({
        id,
        group,
        label: formatGateId(id),
        instruction: null,
        stage: null,
        kind: null,
      })),
    );
  }, [gates]);

  const defsById = useMemo(() => {
    const map = new Map<GateId, GateLite>();
    for (const gate of gateList) map.set(gate.id, gate);
    return map;
  }, [gateList]);

  const resultById = useMemo(() => {
    const map = new Map<GateId, GateResult>();
    if (audit.result) {
      for (const gate of audit.result.gates) map.set(gate.gateId, gate);
    }
    return map;
  }, [audit.result]);

  const stageStep = selectedStage ? getStageProtocolStep(selectedStage, protocolSteps) : null;
  const linkedIds = useMemo(() => {
    if (!selectedStage) return [];
    return getStageGateIds(selectedStage, gates, protocolSteps);
  }, [selectedStage, gates, protocolSteps]);
  const linkedSet = new Set(linkedIds);

  const filteredByStage = selectedStage !== null && !showAllGates;
  const visibleGates = filteredByStage
    ? linkedIds.map((id) => defsById.get(id)).filter((gate): gate is GateLite => Boolean(gate))
    : gateList;

  const grouped = new Map<GateGroup, GateLite[]>();
  for (const group of GATE_GROUP_ORDER) grouped.set(group, []);
  for (const gate of visibleGates) {
    const list = grouped.get(gate.group);
    if (list) list.push(gate);
  }

  const auditLoading = audit.status === "loading";
  const auditError = audit.status === "error" && audit.error ? audit.error : null;
  const summary = audit.result ? summarizeAuditGates(audit.result) : null;

  const auditRole = formatModelRole(audit.telemetry?.modelId ?? null, PRIMARY_AUDIT_MODEL);

  function renderGateRow(gate: GateLite) {
    const result = resultById.get(gate.id);
    const isNotApplicable = result?.applicable === false;
    const passed = result ? result.passed : null;
    const statusClass = isNotApplicable
      ? "na"
      : passed === null
        ? "pending"
        : passed
          ? "pass"
          : "fail";
    const ariaState = isNotApplicable
      ? "not applicable"
      : passed === null
        ? auditLoading
          ? "auditing"
          : "not audited"
        : passed
          ? "passed"
          : "failed";
    const valueText = isNotApplicable
      ? "N/A"
      : result
        ? gateValueLabel(result, gate.kind)
        : auditLoading
          ? "Auditing…"
          : "—";
    const sourceLabel =
      result?.source === "deterministic"
        ? "Deterministic"
        : result?.source === "model"
          ? "Model rubric"
          : null;
    const evidence = result?.evidence ?? null;
    const title = [
      gate.instruction,
      result?.confidence !== null && result?.confidence !== undefined
        ? `Confidence ${Math.round(result.confidence * 100)}%`
        : null,
      evidence,
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <li
        key={gate.id}
        className={`gate-row gate-${statusClass}${linkedSet.has(gate.id) && !filteredByStage ? " is-linked" : ""}`}
        title={title || undefined}
      >
        <span className="gate-status-icon" aria-hidden="true">
          {isNotApplicable ? (
            <Minus size={14} />
          ) : passed === null ? (
            auditLoading ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <CircleDashed size={14} />
            )
          ) : passed ? (
            <CircleCheck size={15} />
          ) : (
            <CircleX size={15} />
          )}
        </span>
        <div className="gate-main">
          <div className="gate-row-head">
            <span className="gate-label">{gate.label}</span>
            <span className="gate-value">{valueText}</span>
          </div>
          <div className="gate-row-meta">
            <span className={`gate-state-text gate-state-${statusClass}`}>
              {isNotApplicable
                ? "N/A"
                : passed === null
                  ? auditLoading
                    ? "Auditing"
                    : "Not audited"
                  : passed
                    ? "Pass"
                    : "Fail"}
            </span>
            {sourceLabel ? <span className="gate-source-tag">{sourceLabel}</span> : null}
            <span className="gate-id">{gate.id}</span>
          </div>
          {filteredByStage && evidence ? (
            <p className="gate-evidence">“{evidence}”</p>
          ) : null}
        </div>
        <span className="sr-only">
          {gate.label}, {ariaState}
          {result ? `, ${valueText}` : ""}
          {title ? `. ${title}` : ""}
        </span>
      </li>
    );
  }

  return (
    <section className="card gates-card" aria-labelledby="gates-title" aria-busy={auditLoading}>
      <div className="card-topline">
        <span className="eyebrow" id="gates-title">
          <ShieldCheck size={13} strokeWidth={1.8} aria-hidden="true" />
          Decision 2 · integrity gates
        </span>
        <span className="chip chip-quiet">{TOTAL_GATE_COUNT} atomic gates</span>
      </div>

      <div className="audit-summary">
        <div className="audit-score">
          <span className="audit-score-value">
            {summary ? formatPercent(summary.passRate, 1) : "—"}
          </span>
          <span className="audit-score-label">
            {summary
              ? summary.notApplicableGates > 0
                ? `${summary.passedGates}/${summary.totalApplicable} applicable gates passed · ${summary.failedGates} failed · ${summary.notApplicableGates} N/A`
                : `${summary.passedGates}/${summary.totalApplicable} gates passed · ${summary.failedGates} failed`
              : auditLoading
                ? "Auditing 35 gates…"
                : auditError
                  ? "Audit unavailable"
                  : "Not audited yet"}
          </span>
          {audit.result && auditLoading ? (
            <span className="audit-stale-note">Re-auditing — showing last completed result.</span>
          ) : null}
          {audit.result && auditError ? (
            <span className="audit-stale-note">Showing last successful audit.</span>
          ) : null}
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void actions.runAudit()}
          disabled={auditLoading || !audit.canRun || designLocked}
          title={
            audit.canRun && !designLocked
              ? "Run the 35-gate Decision 2 audit on current protocol and parameters"
              : (audit.disabledReason ?? "Audit is not available")
          }
        >
          {auditLoading ? (
            <LoaderCircle size={14} className="spin" aria-hidden="true" />
          ) : (
            <ShieldCheck size={14} aria-hidden="true" />
          )}
          {auditLoading ? "Auditing…" : audit.result ? "Re-run audit" : "Run audit"}
        </button>
      </div>

      {!audit.canRun && audit.disabledReason && !auditLoading ? (
        <p className="audit-disabled-reason">{audit.disabledReason}</p>
      ) : null}

      {auditError ? (
        <div className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          <div>
            <strong>
              {audit.errorCode === "unconfigured"
                ? "Decision 2 unavailable: model not configured."
                : audit.errorCode === "unavailable"
                  ? "Decision 2 temporarily unavailable."
                  : "Decision 2 audit failed."}
            </strong>
            <span>{auditError}</span>
          </div>
        </div>
      ) : null}

      <div className="audit-telemetry">
        {audit.telemetry ? (
          <>
            <span className="audit-telemetry-model">
              {audit.telemetry.modelId}
              {auditRole?.isFallback ? <span className="chip chip-warn">Fallback</span> : null}
            </span>
            <span>{audit.telemetry.latencyMs} ms</span>
            <span>
              out {audit.telemetry.outputTokens === null ? "—" : audit.telemetry.outputTokens}
              {audit.telemetry.outputTokens === 0 ? " ✓" : ""}
            </span>
            <span>cache {audit.telemetry.cacheStatus}</span>
            {audit.telemetry.interactionId ? (
              <span className="audit-telemetry-id">{audit.telemetry.interactionId}</span>
            ) : null}
          </>
        ) : (
          <span className="audit-telemetry-empty">
            No audit call observed yet — model, latency, cache, and output tokens appear only after a
            live response.
          </span>
        )}
      </div>

      {selectedStage ? (
        <div className="stage-callout">
          <div className="stage-callout-head">
            <span className="eyebrow">
              Linked stage · {STAGE_META[selectedStage].index} {STAGE_META[selectedStage].label}
            </span>
            <div className="stage-callout-actions">
              <button
                type="button"
                className="text-button"
                onClick={() => onShowAllGatesChange(!showAllGates)}
                aria-pressed={showAllGates}
              >
                <ListFilter size={12} aria-hidden="true" />
                {showAllGates ? `Only linked (${linkedIds.length})` : `Show all ${TOTAL_GATE_COUNT} gates`}
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onShowAllGatesChange(false);
                  onSelectStage(null);
                }}
              >
                Clear
              </button>
            </div>
          </div>
          {stageStep ? (
            <div className="stage-step">
              <span className={`chip chip-action chip-action-${stageStep.action}`}>
                {ACTION_LABELS[stageStep.action]}
              </span>
              <p>{stageStep.hardenedText}</p>
            </div>
          ) : (
            <p className="quiet-copy">No protocol step recorded for this stage yet.</p>
          )}
        </div>
      ) : null}

      <div
        className={`gate-list${filteredByStage ? " gate-list-filtered" : ""}`}
        role="region"
        aria-label={
          filteredByStage && selectedStage
            ? `Gates linked to ${STAGE_META[selectedStage].label} stage`
            : "All 35 integrity gates by group"
        }
        tabIndex={0}
      >
        {filteredByStage && visibleGates.length === 0 ? (
          <p className="quiet-copy gate-empty">
            No gate definitions are linked to this stage yet. Gate labels and results appear when the
            workbench runtime supplies them.
          </p>
        ) : null}
        {GATE_GROUP_ORDER.map((group) => {
          const groupGates = grouped.get(group) ?? [];
          if (groupGates.length === 0) return null;
          const groupResults = groupGates
            .map((gate) => resultById.get(gate.id))
            .filter((result): result is GateResult => Boolean(result));
          const groupPassed = groupResults.filter((result) => result.passed).length;
          const groupScored = groupResults.length;
          const groupTotal = groupGates.length;
          const groupPct = groupScored > 0 ? groupPassed / groupScored : 0;

          return (
            <div className="gate-group" key={group}>
              <div className="gate-group-head">
                <div className="gate-group-title">
                  <span className="gate-group-code">{GATE_GROUP_META[group].short}</span>
                  <span>{GATE_GROUP_META[group].label}</span>
                </div>
                <span className="gate-group-count">
                  {groupScored > 0 ? `${groupPassed}/${groupTotal}` : `—/${groupTotal}`}
                </span>
              </div>
              <div className="gate-group-bar" aria-hidden="true">
                <span
                  className={`gate-group-fill${groupScored > 0 && groupPassed < groupScored ? " has-fail" : ""}`}
                  style={{ width: groupScored > 0 ? `${Math.round(groupPct * 100)}%` : "0%" }}
                />
              </div>
              <ul className="gate-rows">
                {groupGates.map((gate) => renderGateRow(gate))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
