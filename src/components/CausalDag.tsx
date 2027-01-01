"use client";

import type { KeyboardEvent } from "react";
import { GitBranch } from "lucide-react";
import type { AuditResult, GateId, Stage } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import {
  HAZARD_META,
  STAGE_META,
  STAGE_ORDER,
  getStageGateIds,
  type HazardKey,
} from "./workbench-format";

const STAGE_X = 6;
const STAGE_W = 124;
const STAGE_H = 40;
const STAGE_Y: Record<Stage, number> = {
  prep: 10,
  layout: 68,
  treatment: 126,
  readout: 184,
  analysis: 242,
};
const HAZARD_X = 204;
const HAZARD_W = 130;
const HAZARD_H = 36;
const HAZARD_Y: Record<HazardKey, number> = {
  drift: 70,
  operator: 128,
  selection: 186,
};

const HAZARD_STAGES: Record<HazardKey, Stage[]> = {
  drift: ["layout", "treatment", "readout"],
  operator: ["treatment", "readout"],
  selection: ["readout", "analysis"],
};

type HazardState = "risk" | "clear" | "unverified";

interface EdgeSpec {
  id: string;
  d: string;
  stages: Stage[];
  hazard: HazardKey | null;
  kind: "flow" | "hazard-in" | "hazard-out";
}

const EDGES: readonly EdgeSpec[] = [
  { id: "prep-layout", d: "M68 50 L68 68", stages: ["prep", "layout"], hazard: null, kind: "flow" },
  { id: "layout-treatment", d: "M68 108 L68 126", stages: ["layout", "treatment"], hazard: null, kind: "flow" },
  { id: "treatment-readout", d: "M68 166 L68 184", stages: ["treatment", "readout"], hazard: null, kind: "flow" },
  { id: "readout-analysis", d: "M68 224 L68 242", stages: ["readout", "analysis"], hazard: null, kind: "flow" },
  { id: "layout-drift", d: "M130 88 L204 88", stages: ["layout"], hazard: "drift", kind: "hazard-in" },
  { id: "treatment-drift", d: "M130 138 C162 138 174 108 204 100", stages: ["treatment"], hazard: "drift", kind: "hazard-in" },
  { id: "drift-readout", d: "M265 106 C265 148 188 192 134 192", stages: ["readout"], hazard: "drift", kind: "hazard-out" },
  { id: "treatment-operator", d: "M130 146 L204 146", stages: ["treatment"], hazard: "operator", kind: "hazard-in" },
  { id: "operator-readout", d: "M266 164 C266 188 190 212 134 212", stages: ["readout"], hazard: "operator", kind: "hazard-out" },
  { id: "readout-selection", d: "M130 204 L204 204", stages: ["readout"], hazard: "selection", kind: "hazard-in" },
  { id: "selection-analysis", d: "M266 222 C266 246 190 262 134 262", stages: ["analysis"], hazard: "selection", kind: "hazard-out" },
];

export function getHazardState(
  key: HazardKey,
  audit: AuditResult | null,
): HazardState {
  if (!audit) return "unverified";
  const byId = new Map<GateId, boolean>();
  for (const gate of audit.gates) byId.set(gate.gateId, gate.passed);
  const known = HAZARD_META[key].gateIds.filter((gateId) => byId.has(gateId));
  if (known.length === 0) return "unverified";
  return known.some((gateId) => byId.get(gateId) === false) ? "risk" : "clear";
}

interface CausalDagProps {
  model: WorkbenchModel;
  selectedStage: Stage | null;
  onSelectStage: (stage: Stage | null) => void;
}

const HAZARD_STATE_LABEL: Record<HazardState, string> = {
  risk: "Gate risk",
  clear: "Gates clear",
  unverified: "Not audited",
};

export default function CausalDag({ model, selectedStage, onSelectStage }: CausalDagProps) {
  const { audit, gates, protocolSteps } = model;
  const auditByGate = new Map<GateId, boolean>();
  if (audit.result) {
    for (const gate of audit.result.gates) auditByGate.set(gate.gateId, gate.passed);
  }

  const hazardStates: Record<HazardKey, HazardState> = {
    drift: getHazardState("drift", audit.result),
    operator: getHazardState("operator", audit.result),
    selection: getHazardState("selection", audit.result),
  };

  function stageStats(stage: Stage): { total: number; passed: number | null } {
    const ids = getStageGateIds(stage, gates, protocolSteps);
    if (!audit.result || ids.length === 0) return { total: ids.length, passed: null };
    let passed = 0;
    let scored = 0;
    for (const id of ids) {
      const value = auditByGate.get(id);
      if (value !== undefined) {
        scored += 1;
        if (value) passed += 1;
      }
    }
    return { total: ids.length, passed: scored === 0 ? null : passed };
  }

  function focusStage(stage: Stage) {
    const element = document.getElementById(`dag-node-${stage}`);
    if (element instanceof SVGElement) {
      element.focus();
    }
  }

  function handleNodeKeyDown(event: KeyboardEvent<SVGGElement>, stage: Stage) {
    const index = STAGE_ORDER.indexOf(stage);
    switch (event.key) {
      case "Enter":
      case " ":
        event.preventDefault();
        onSelectStage(selectedStage === stage ? null : stage);
        break;
      case "Escape":
        if (selectedStage) {
          event.preventDefault();
          onSelectStage(null);
        }
        break;
      case "ArrowDown":
      case "ArrowRight": {
        event.preventDefault();
        const next = STAGE_ORDER[(index + 1) % STAGE_ORDER.length];
        focusStage(next);
        break;
      }
      case "ArrowUp":
      case "ArrowLeft": {
        event.preventDefault();
        const next = STAGE_ORDER[(index - 1 + STAGE_ORDER.length) % STAGE_ORDER.length];
        focusStage(next);
        break;
      }
      default:
        break;
    }
  }

  return (
    <section className="card dag-card" aria-labelledby="dag-title">
      <div className="card-topline">
        <span className="eyebrow" id="dag-title">
          <GitBranch size={13} strokeWidth={1.8} aria-hidden="true" />
          Causal protocol DAG
        </span>
        <span className="chip chip-quiet">5 stages · 3 confounders</span>
      </div>

      <div className="dag-frame">
        <svg
          viewBox="0 0 340 294"
          className="dag-svg"
          role="group"
          aria-label="Causal protocol diagram. Five protocol stages feed three confounder nodes. Use Tab or arrow keys to move between stages, Enter or Space to inspect linked step and gates."
        >
          <defs>
            <marker id="dag-arrow-muted" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M1 1.5 L6.5 4 L1 6.5 Z" fill="#8b8477" />
            </marker>
            <marker id="dag-arrow-cobalt" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M1 1.5 L6.5 4 L1 6.5 Z" fill="#1c4ed8" />
            </marker>
            <marker id="dag-arrow-coral" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M1 1.5 L6.5 4 L1 6.5 Z" fill="#c6412a" />
            </marker>
          </defs>

          <text x="6" y="6" className="dag-column-label">
            PROTOCOL FLOW
          </text>
          <text x="204" y="62" className="dag-column-label">
            CONFOUNDER NODES
          </text>

          {EDGES.map((edge) => {
            const hazardState = edge.hazard ? hazardStates[edge.hazard] : null;
            const touchesSelected =
              selectedStage !== null && edge.stages.includes(selectedStage);
            const isRisk = edge.kind !== "flow" && hazardState === "risk";
            const marker = touchesSelected
              ? "url(#dag-arrow-cobalt)"
              : isRisk
                ? "url(#dag-arrow-coral)"
                : "url(#dag-arrow-muted)";
            return (
              <path
                key={edge.id}
                d={edge.d}
                className={`dag-edge dag-edge-${edge.kind}${isRisk ? " is-risk" : ""}${touchesSelected ? " is-active" : ""}${edge.hazard ? ` dag-hazard-${hazardState}` : ""}`}
                markerEnd={marker}
              />
            );
          })}

          {STAGE_ORDER.map((stage) => {
            const selected = selectedStage === stage;
            const stats = stageStats(stage);
            const x = STAGE_X;
            const y = STAGE_Y[stage];
            const meta = STAGE_META[stage];
            const ariaLabel = `${meta.label} stage, ${meta.short}. ${
              stats.passed === null
                ? "Gates awaiting Decision 2 audit."
                : `${stats.passed} of ${stats.total} linked gates passing.`
            } ${selected ? "Selected. Press Enter to clear." : "Press Enter to inspect linked step and gates."}`;
            return (
              <g
                key={stage}
                id={`dag-node-${stage}`}
                className={`dag-node${selected ? " is-selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={ariaLabel}
                onClick={() => onSelectStage(selected ? null : stage)}
                onKeyDown={(event) => handleNodeKeyDown(event, stage)}
              >
                <rect
                  className="dag-box"
                  x={x}
                  y={y}
                  width={STAGE_W}
                  height={STAGE_H}
                  rx={7}
                />
                <text className="dag-index" x={x + 10} y={y + 16}>
                  {meta.index}
                </text>
                <text className="dag-label" x={x + 28} y={y + 16}>
                  {meta.label.toUpperCase()}
                </text>
                <text className="dag-sublabel" x={x + 10} y={y + 31}>
                  {meta.short}
                </text>
                {stats.total > 0 ? (
                  <text
                    className={`dag-badge${stats.passed === null ? " is-pending" : stats.passed === stats.total ? " is-pass" : " is-fail"}`}
                    x={x + STAGE_W - 8}
                    y={y + 16}
                    textAnchor="end"
                  >
                    {stats.passed === null ? "—" : `${stats.passed}/${stats.total}`}
                  </text>
                ) : null}
              </g>
            );
          })}

          {(Object.keys(HAZARD_META) as HazardKey[]).map((key) => {
            const state = hazardStates[key];
            const x = HAZARD_X;
            const y = HAZARD_Y[key];
            const related = selectedStage !== null && HAZARD_STAGES[key].includes(selectedStage);
            return (
              <g
                key={key}
                className={`dag-hazard-node dag-hazard-${state}${related ? " is-related" : ""}`}
                aria-hidden="true"
              >
                <rect x={x} y={y} width={HAZARD_W} height={HAZARD_H} rx={18} />
                <text className="dag-hazard-label" x={x + 14} y={y + 15}>
                  {HAZARD_META[key].label}
                </text>
                <text className="dag-hazard-state" x={x + 14} y={y + 28}>
                  {HAZARD_STATE_LABEL[state]}
                </text>
                {state === "risk" ? (
                  <circle cx={x + HAZARD_W - 14} cy={y + 18} r={3.5} className="dag-hazard-dot" />
                ) : state === "clear" ? (
                  <circle cx={x + HAZARD_W - 14} cy={y + 18} r={3.5} className="dag-hazard-dot" />
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="dag-legend">
        <span className="dag-legend-item">
          <span className="dag-key dag-key-risk" aria-hidden="true" />
          Failing gate
        </span>
        <span className="dag-legend-item">
          <span className="dag-key dag-key-clear" aria-hidden="true" />
          Gates passing
        </span>
        <span className="dag-legend-item">
          <span className="dag-key dag-key-unverified" aria-hidden="true" />
          Not audited
        </span>
        <span className="dag-legend-hint">Enter / Space selects a stage · Esc clears</span>
      </div>
    </section>
  );
}
