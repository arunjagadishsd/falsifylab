import type { CSSProperties } from "react";
import { Lock, SlidersHorizontal } from "lucide-react";
import { parameterBounds } from "@/lib/contracts";
import type { SimulationParams } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";

type SliderKey = "edgeEffectDriftPct" | "pipettingVariancePct" | "replicatesPerGroup" | "assumedEffectSize";

interface SliderConfig {
  key: SliderKey;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  minLabel: string;
  maxLabel: string;
}

const SLIDERS: readonly SliderConfig[] = [
  {
    key: "edgeEffectDriftPct",
    label: "Edge-effect drift",
    hint: "Perimeter bias relative to interior wells",
    min: parameterBounds.edgeEffectDriftPct[0],
    max: parameterBounds.edgeEffectDriftPct[1],
    step: 1,
    format: (value) => `${value.toFixed(0)}%`,
    minLabel: "0%",
    maxLabel: "60%",
  },
  {
    key: "pipettingVariancePct",
    label: "Pipetting variance",
    hint: "Well-to-well technical noise added to each draw",
    min: parameterBounds.pipettingVariancePct[0],
    max: parameterBounds.pipettingVariancePct[1],
    step: 1,
    format: (value) => `±${value.toFixed(0)}%`,
    minLabel: "±0%",
    maxLabel: "±50%",
  },
  {
    key: "replicatesPerGroup",
    label: "Replicates per group",
    hint: "Independent wells per arm",
    min: parameterBounds.replicatesPerGroup[0],
    max: parameterBounds.replicatesPerGroup[1],
    step: 1,
    format: (value) => `n = ${Math.round(value)}`,
    minLabel: "2",
    maxLabel: "96",
  },
  {
    key: "assumedEffectSize",
    label: "Assumed effect size",
    hint: "True standardized difference (Cohen’s d)",
    min: parameterBounds.assumedEffectSize[0],
    max: parameterBounds.assumedEffectSize[1],
    step: 0.05,
    format: (value) => `d = ${value.toFixed(2)}`,
    minLabel: "0.10",
    maxLabel: "3.00",
  },
];

const TOGGLES: readonly {
  key: "randomizedLayout" | "blockedByBatch" | "excludeEdgeWells";
  label: string;
  hint: string;
}[] = [
  {
    key: "randomizedLayout",
    label: "Randomized layout",
    hint: "Shuffle assignment across wells instead of fixed positions",
  },
  {
    key: "blockedByBatch",
    label: "Blocked by batch",
    hint: "Spread every arm across processing batches",
  },
  {
    key: "excludeEdgeWells",
    label: "Exclude edge wells",
    hint: "Analyze interior wells only",
  },
];

const ALPHA_OPTIONS = [0.001, 0.005, 0.01, 0.02, 0.05, 0.1] as const;
const CORRECTION_OPTIONS: readonly { value: SimulationParams["multipleTestingCorrection"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "bonferroni", label: "Bonferroni" },
  { value: "bh-fdr", label: "Benjamini–Hochberg FDR" },
];

function formatAlpha(value: number): string {
  return value.toFixed(3);
}

export default function StressControls({ model }: { model: WorkbenchModel }) {
  const { params, actions, designLocked, designLockReason } = model;

  const setNumeric = (key: SliderKey | "alphaThreshold", raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    if (key === "alphaThreshold") {
      actions.setParam("alphaThreshold", value);
      return;
    }
    if (key === "replicatesPerGroup") {
      actions.setParam("replicatesPerGroup", Math.round(value));
      return;
    }
    actions.setParam(key, value);
  };

  const alphaChoices = ALPHA_OPTIONS.includes(params.alphaThreshold as (typeof ALPHA_OPTIONS)[number])
    ? [...ALPHA_OPTIONS]
    : [...ALPHA_OPTIONS, params.alphaThreshold].sort((a, b) => a - b);

  return (
    <section className="card controls-card" aria-labelledby="stress-controls-title">
      <div className="card-topline">
        <span className="eyebrow" id="stress-controls-title">
          <SlidersHorizontal size={13} strokeWidth={1.8} aria-hidden="true" />
          Adversarial stress controls
        </span>
        <span className="chip chip-quiet">live inputs</span>
      </div>

      {designLocked ? (
        <p className="lock-banner" role="status">
          <Lock size={13} aria-hidden="true" />
          {designLockReason ?? "Applying hardened proposal — inputs are locked until re-simulation completes."}
        </p>
      ) : null}

      <fieldset className="controls-fieldset" disabled={designLocked}>
        <legend className="sr-only">Simulation stress parameters</legend>

        <div className="slider-stack">
          {SLIDERS.map((slider) => {
            const id = `param-${slider.key}`;
            const value = params[slider.key];
            const fill = Math.min(
              100,
              Math.max(0, ((value - slider.min) / (slider.max - slider.min)) * 100),
            );
            return (
              <div className="control-row" key={slider.key}>
                <div className="control-head">
                  <label htmlFor={id}>{slider.label}</label>
                  <output htmlFor={id} className="control-value">
                    {slider.format(value)}
                  </output>
                </div>
                <input
                  id={id}
                  type="range"
                  className="range-input"
                  min={slider.min}
                  max={slider.max}
                  step={slider.step}
                  value={value}
                  style={{ "--fill": `${fill}%` } as CSSProperties}
                  aria-valuetext={slider.format(value)}
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => setNumeric(slider.key, event.target.value)}
                />
                <div className="control-scale" id={`${id}-hint`}>
                  <span>{slider.minLabel}</span>
                  <span className="control-hint">{slider.hint}</span>
                  <span>{slider.maxLabel}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="toggle-stack">
          {TOGGLES.map((toggle) => {
            const id = `toggle-${toggle.key}`;
            return (
              <label className="toggle-row" key={toggle.key} htmlFor={id}>
                <span className="toggle-copy">
                  <span className="toggle-label">{toggle.label}</span>
                  <span className="toggle-hint">{toggle.hint}</span>
                </span>
                <input
                  id={id}
                  type="checkbox"
                  role="switch"
                  className="switch-input"
                  checked={params[toggle.key]}
                  onChange={(event) => actions.setParam(toggle.key, event.target.checked)}
                />
                <span className="switch-track" aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </label>
            );
          })}
        </div>

        <div className="select-grid">
          <div className="select-field">
            <label htmlFor="param-alphaThreshold">Significance threshold α</label>
            <select
              id="param-alphaThreshold"
              value={params.alphaThreshold}
              onChange={(event) => setNumeric("alphaThreshold", event.target.value)}
            >
              {alphaChoices.map((alpha) => (
                <option key={alpha} value={alpha}>
                  {formatAlpha(alpha)}
                </option>
              ))}
            </select>
          </div>
          <div className="select-field">
            <label htmlFor="param-multipleTestingCorrection">Multiple-testing correction</label>
            <select
              id="param-multipleTestingCorrection"
              value={params.multipleTestingCorrection}
              onChange={(event) =>
                actions.setParam(
                  "multipleTestingCorrection",
                  event.target.value as SimulationParams["multipleTestingCorrection"],
                )
              }
            >
              {CORRECTION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="field-hint">
              Recorded for protocol integrity; the simulator models one primary two-group comparison using α directly.
            </p>
          </div>
        </div>
      </fieldset>
    </section>
  );
}
