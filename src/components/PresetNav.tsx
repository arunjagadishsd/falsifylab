import { FileText, Lock } from "lucide-react";
import { presets } from "@/lib/presets";
import type { WorkbenchModel } from "./workbench-model";

export default function PresetNav({ model }: { model: WorkbenchModel }) {
  const locked = model.designLocked;
  return (
    <nav className="preset-nav" aria-label="Curated preclinical presets">
      <span className="preset-nav-caption">Protocols</span>
      <div className="preset-tabs">
        {presets.map((preset, index) => {
          const active = model.mode === "preset" && model.activeExperimentId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={`preset-tab${active ? " is-active" : ""}`}
              aria-current={active ? "true" : undefined}
              disabled={locked}
              onClick={() => model.actions.selectPreset(preset.id)}
              title={`${preset.title} — planted flaws: ${preset.flaws.join("; ")}`}
            >
              <span className="preset-tab-index">{String(index + 1).padStart(2, "0")}</span>
              <span className="preset-tab-body">
                <span className="preset-tab-title">{preset.shortTitle}</span>
                <span className="preset-tab-meta">
                  {preset.flaws.length} planted flaws · n={preset.params.replicatesPerGroup}
                </span>
              </span>
            </button>
          );
        })}
        {model.mode === "custom" ? (
          <span className="preset-tab preset-tab-custom is-active" aria-current="true">
            <span className="preset-tab-index">
              <FileText size={14} aria-hidden="true" />
            </span>
            <span className="preset-tab-body">
              <span className="preset-tab-title">Custom Methods</span>
              <span className="preset-tab-meta">
                {model.compile.sourceName ?? model.experiment.sourceName ?? "Compiled protocol"}
              </span>
            </span>
          </span>
        ) : null}
      </div>
      {locked ? (
        <span className="preset-lock-note" role="status">
          <Lock size={12} aria-hidden="true" />
          {model.designLockReason ?? "Applying hardened proposal — inputs locked"}
        </span>
      ) : null}
    </nav>
  );
}
