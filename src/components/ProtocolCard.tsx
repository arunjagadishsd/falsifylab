import { FlaskConical, RotateCcw, TriangleAlert } from "lucide-react";
import { presets } from "@/lib/presets";
import type { WorkbenchModel } from "./workbench-model";

export default function ProtocolCard({ model }: { model: WorkbenchModel }) {
  const { experiment, mode, designLocked } = model;
  const presetIndex = presets.findIndex((preset) => preset.id === experiment.id);
  const sourceLabel =
    mode === "preset" && presetIndex >= 0
      ? `Preset ${String(presetIndex + 1).padStart(2, "0")} / ${String(presets.length).padStart(2, "0")}`
      : "Custom compiled protocol";

  return (
    <section className="card protocol-card" aria-labelledby="active-protocol-title">
      <div className="card-topline">
        <span className="eyebrow">
          <FlaskConical size={13} strokeWidth={1.8} aria-hidden="true" />
          Active protocol
        </span>
        <span className={`chip ${mode === "custom" ? "chip-cobalt" : "chip-ink"}`}>{sourceLabel}</span>
      </div>

      <h2 id="active-protocol-title" className="protocol-title">
        {experiment.title}
      </h2>
      <p className="protocol-description">{experiment.description}</p>

      {experiment.flaws.length > 0 ? (
        <div className="flaw-block">
          <div className="flaw-head">
            <span className="eyebrow eyebrow-coral">
              <TriangleAlert size={12} strokeWidth={2} aria-hidden="true" />
              {mode === "custom" ? "Residual risks & assumptions" : "Planted failure modes"}
            </span>
            <span className="flaw-count">{experiment.flaws.length}</span>
          </div>
          <ol className="flaw-list">
            {experiment.flaws.map((flaw, index) => (
              <li key={`${flaw}-${index}`}>
                <span className="flaw-index">{String(index + 1).padStart(2, "0")}</span>
                <span>{flaw}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="flaw-block flaw-block-quiet">
          <span className="eyebrow eyebrow-coral">Failure modes</span>
          <p className="quiet-copy">
            No flaws pre-catalogued for this Methods text. Run the Decision 2 audit to surface failing
            gates.
          </p>
        </div>
      )}

      <div className="protocol-footer">
        <span className="protocol-meta">
          {model.protocolSteps.length} protocol step{model.protocolSteps.length === 1 ? "" : "s"}
          {experiment.sourceName && mode === "custom" ? ` · ${experiment.sourceName}` : ""}
        </span>
        <button
          type="button"
          className="ghost-button"
          onClick={() => model.actions.resetParams()}
          disabled={designLocked}
          title={designLocked ? (model.designLockReason ?? "Inputs are locked while a proposal is applied") : "Restore the baseline parameters for this protocol"}
        >
          <RotateCcw size={12} aria-hidden="true" />
          Reset inputs
        </button>
      </div>
    </section>
  );
}
