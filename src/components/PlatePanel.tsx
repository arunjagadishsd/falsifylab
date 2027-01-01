"use client";

import { Fragment, useMemo, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { CircleDashed, LoaderCircle, ScanLine, TriangleAlert } from "lucide-react";
import type { SimulationResult, Well, WellAssignment } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import { ASSIGNMENT_META, ASSIGNMENT_ORDER } from "./workbench-format";

const ROWS = 8;
const COLS = 12;
const ROW_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
const DRIFT_SCALE_MAX = 60;

function wellKey(row: number, col: number): string {
  return `${row}-${col}`;
}

function isEdgeWell(row: number, col: number): boolean {
  return row === 0 || row === ROWS - 1 || col === 0 || col === COLS - 1;
}

function wellDomId(row: number, col: number): string {
  return `plate-well-${row}-${col}`;
}

function buildWellMap(simulation: SimulationResult | null): Map<string, Well> {
  const map = new Map<string, Well>();
  if (!simulation) return map;
  const flat = simulation.wellMatrix.flat();
  if (flat.length === 0) return map;

  const rowValues = flat.map((well) => well.row);
  const colValues = flat.map((well) => well.col);
  const rowBase =
    Math.min(...rowValues) === 1 && Math.max(...rowValues) <= ROWS ? 1 : 0;
  const colBase =
    Math.min(...colValues) === 1 && Math.max(...colValues) <= COLS ? 1 : 0;

  for (const well of flat) {
    const row = well.row - rowBase;
    const col = well.col - colBase;
    if (row >= 0 && row < ROWS && col >= 0 && col < COLS) {
      map.set(wellKey(row, col), well);
    }
  }

  if (map.size === 0 && simulation.wellMatrix.length > 0) {
    simulation.wellMatrix.forEach((rowWells, rowIndex) => {
      rowWells.forEach((well, colIndex) => {
        if (rowIndex < ROWS && colIndex < COLS) {
          map.set(wellKey(rowIndex, colIndex), well);
        }
      });
    });
  }
  return map;
}

export default function PlatePanel({ model }: { model: WorkbenchModel }) {
  const { simulation, simulationStatus, simulationError } = model;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const wellMap = useMemo(() => buildWellMap(simulation), [simulation]);
  const hasPlate = simulation !== null && wellMap.size > 0;
  const loading = simulationStatus === "loading";

  const counts = useMemo(() => {
    const result: Record<WellAssignment, number> = {
      control: 0,
      treatment: 0,
      positive_ctrl: 0,
      blank: 0,
      excluded_edge: 0,
    };
    let edgeCount = 0;
    wellMap.forEach((well, key) => {
      result[well.assignment] += 1;
      const [row, col] = key.split("-").map(Number);
      if (isEdgeWell(row, col)) edgeCount += 1;
    });
    return { byAssignment: result, edgeCount };
  }, [wellMap]);

  const activeKey = hoveredKey ?? selectedKey;
  const activeWell = activeKey ? wellMap.get(activeKey) : undefined;
  const activeCoords = activeKey ? activeKey.split("-").map(Number) : null;

  function focusWell(row: number, col: number) {
    const clampedRow = Math.max(0, Math.min(ROWS - 1, row));
    const clampedCol = Math.max(0, Math.min(COLS - 1, col));
    const element = document.getElementById(wellDomId(clampedRow, clampedCol));
    if (element instanceof HTMLButtonElement) {
      element.focus();
    }
  }

  function handleWellKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    row: number,
    col: number,
  ) {
    let targetRow = row;
    let targetCol = col;
    switch (event.key) {
      case "ArrowRight":
        targetCol = col + 1;
        break;
      case "ArrowLeft":
        targetCol = col - 1;
        break;
      case "ArrowDown":
        targetRow = row + 1;
        break;
      case "ArrowUp":
        targetRow = row - 1;
        break;
      case "Home":
        targetCol = 0;
        break;
      case "End":
        targetCol = COLS - 1;
        break;
      default:
        return;
    }
    if (targetRow < 0 || targetRow >= ROWS || targetCol < 0 || targetCol >= COLS) return;
    event.preventDefault();
    setFocusKey(wellKey(targetRow, targetCol));
    focusWell(targetRow, targetCol);
  }

  const tabStopKey = focusKey ?? wellKey(0, 0);

  return (
    <section className={`card plate-card${loading ? " is-recomputing" : ""}`} aria-labelledby="plate-title">
      <div className="card-topline">
        <span className="eyebrow" id="plate-title">
          <ScanLine size={13} strokeWidth={1.8} aria-hidden="true" />
          Plate stress map
        </span>
        <span className="plate-head-meta">
          {loading ? (
            <span className="chip chip-warn">
              <LoaderCircle size={11} className="spin" aria-hidden="true" />
              Recomputing
            </span>
          ) : null}
          <span className="chip chip-quiet">
            {simulation && simulation.plateCount > 1
              ? `Plate 1 of ${simulation.plateCount} · 8 × 12`
              : "8 × 12 · 96 wells"}
          </span>
        </span>
      </div>

      {simulation && simulation.plateCount > 1 ? (
        <p className="quiet-copy">
          Showing plate 1 of {simulation.plateCount} · Total simulated across all{" "}
          {simulation.plateCount} plates: {model.params.replicatesPerGroup} treatment +{" "}
          {model.params.replicatesPerGroup} control ({model.params.replicatesPerGroup * 2} units).
        </p>
      ) : null}

      <div className="plate-frame">
        <div className="plate-frame-label" aria-hidden="true">
          <span>FALSIFYLAB · ASSAY PLATE</span>
          <span>DRIFT HEATMAP</span>
        </div>
        <div
          className="plate-grid"
          role="group"
          aria-label={
            hasPlate
              ? `96-well plate drift heatmap, ${counts.edgeCount} edge wells highlighted. Use arrow keys to move between wells; press Enter to select a well.`
              : "96-well plate drift heatmap. No simulation result loaded yet."
          }
          aria-busy={loading}
        >
          <span className="plate-axis plate-axis-corner" aria-hidden="true" />
          {Array.from({ length: COLS }, (_, col) => (
            <span key={`col-${col}`} className="plate-axis plate-col-label" aria-hidden="true">
              {col + 1}
            </span>
          ))}
          {ROW_LABELS.map((rowLabel, row) => (
            <Fragment key={rowLabel}>
              <span className="plate-axis plate-row-label" aria-hidden="true">
                {rowLabel}
              </span>
              {Array.from({ length: COLS }, (_, col) => {
                const key = wellKey(row, col);
                const well = wellMap.get(key);
                const edge = isEdgeWell(row, col);
                const wellName = `${rowLabel}${col + 1}`;

                if (!well) {
                  return (
                    <span
                      key={key}
                      className={`well well-ghost${edge ? " is-edge" : ""}`}
                      aria-hidden="true"
                    />
                  );
                }

                const meta = ASSIGNMENT_META[well.assignment];
                const intensity = Math.min(1, Math.max(0, well.driftPct / DRIFT_SCALE_MAX));
                const selected = selectedKey === key;
                const style = {
                  "--well-rgb": meta.rgb,
                  "--well-alpha": (0.2 + 0.8 * intensity).toFixed(2),
                } as CSSProperties;
                const driftText = `${well.driftPct.toFixed(1)}%`;

                return (
                  <button
                    key={key}
                    id={wellDomId(row, col)}
                    type="button"
                    className={`well${edge ? " is-edge" : ""}${selected ? " is-selected" : ""}${well.assignment === "excluded_edge" ? " is-excluded" : ""}`}
                    style={style}
                    data-assignment={well.assignment}
                    tabIndex={key === tabStopKey ? 0 : -1}
                    aria-pressed={selected}
                    aria-label={`Well ${wellName}, ${meta.label}, modeled drift magnitude ${driftText}, batch ${well.batch}${edge ? ", edge well" : ", interior well"}`}
                    title={`${wellName} · ${meta.label} · drift magnitude ${driftText} · batch ${well.batch}${edge ? " · edge" : ""}`}
                    onClick={() => setSelectedKey(key)}
                    onFocus={() => {
                      setFocusKey(key);
                      setHoveredKey(key);
                    }}
                    onBlur={() => setHoveredKey((current) => (current === key ? null : current))}
                    onMouseEnter={() => setHoveredKey(key)}
                    onMouseLeave={() => setHoveredKey((current) => (current === key ? null : current))}
                    onKeyDown={(event) => handleWellKeyDown(event, row, col)}
                  >
                    <span className="well-gloss" aria-hidden="true" />
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>

        {!hasPlate ? (
          <div className="plate-empty-note">
            {simulationStatus === "error" ? (
              <>
                <TriangleAlert size={14} aria-hidden="true" />
                Simulation failed. See the message below.
              </>
            ) : loading ? (
              <>
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
                Running 10,000 seeded trials in the local engine…
              </>
            ) : (
              <>
                <CircleDashed size={14} aria-hidden="true" />
                Awaiting 10,000-trial simulation
                <span>Well assignments and drift appear after the Monte Carlo worker replies.</span>
              </>
            )}
          </div>
        ) : null}
      </div>

      {simulationError && simulationStatus === "error" ? (
        <p className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          {simulationError}
        </p>
      ) : null}

      <div className="well-readout" aria-live="polite">
        {activeWell && activeCoords ? (
          <>
            <span
              className="well-readout-swatch"
              style={{ background: `rgba(${ASSIGNMENT_META[activeWell.assignment].rgb}, 0.9)` }}
              aria-hidden="true"
            />
            <span className="well-readout-id">
              {ROW_LABELS[activeCoords[0]]}
              {activeCoords[1] + 1}
            </span>
            <span className="well-readout-name">{ASSIGNMENT_META[activeWell.assignment].label}</span>
            <span className="well-readout-stat">
              drift <strong>{activeWell.driftPct.toFixed(1)}%</strong>
            </span>
            <span className="well-readout-stat">
              batch <strong>{activeWell.batch}</strong>
            </span>
            <span className="well-readout-stat">
              <strong>{isEdgeWell(activeCoords[0], activeCoords[1]) ? "Edge well" : "Interior well"}</strong>
            </span>
            <span className="well-readout-mode">
              {hoveredKey === activeKey && selectedKey !== activeKey
                ? "preview"
                : selectedKey === activeKey
                  ? "selected"
                  : "preview"}
            </span>
          </>
        ) : (
          <span className="well-readout-placeholder">
            {hasPlate
              ? "Hover or select a well to inspect assignment, batch, and local drift."
              : "Well-level readout will appear with the first simulation result."}
          </span>
        )}
      </div>

      <div className="plate-legend">
        <div className="legend-assignments">
          {ASSIGNMENT_ORDER.map((assignment) => {
            const meta = ASSIGNMENT_META[assignment];
            const count = counts.byAssignment[assignment];
            return (
              <span
                key={assignment}
                className={`legend-item${hasPlate && count === 0 ? " is-zero" : ""}`}
              >
                <span
                  className={`legend-swatch${assignment === "excluded_edge" ? " is-excluded" : ""}`}
                  style={{ background: `rgba(${meta.rgb}, 0.88)` }}
                  aria-hidden="true"
                />
                {meta.label}
                <span className="legend-count">{hasPlate ? count : "—"}</span>
              </span>
            );
          })}
        </div>
        <div className="legend-scale" aria-label="Color depth encodes drift magnitude from 0 to 60 percent">
          <span>Low drift</span>
          <span className="legend-ramp" aria-hidden="true" />
          <span>60% drift</span>
        </div>
      </div>

      <div className="plate-foot">
        <span>
          <strong>{hasPlate ? counts.edgeCount : "—"}</strong> edge wells ringed
        </span>
        <span>
          Seed <strong>{simulation ? simulation.seed : "—"}</strong>
        </span>
        <span>
          Trials <strong>{simulation ? simulation.trials.toLocaleString("en-US") : "—"}</strong>
        </span>
        <span>
          Plates <strong>{simulation ? simulation.plateCount : "—"}</strong>
        </span>
      </div>
      <p className="plate-footnote">
        Plate drift is the magnitude of the modeled edge reduction for a well; deeper color and a
        ring mark more affected perimeter wells.
      </p>
      {loading && hasPlate ? (
        <p className="recompute-note" role="status">
          Re-simulating current inputs — showing the last completed 10,000-trial plate until the
          worker replies.
        </p>
      ) : null}
    </section>
  );
}
