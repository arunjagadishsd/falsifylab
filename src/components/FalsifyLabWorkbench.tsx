"use client";

import { useState } from "react";
import type { Stage } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import TelemetryPill from "./TelemetryPill";
import PresetNav from "./PresetNav";
import ProtocolCard from "./ProtocolCard";
import StressControls from "./StressControls";
import MethodsIntake from "./MethodsIntake";
import PlatePanel from "./PlatePanel";
import MetricsPanel from "./MetricsPanel";
import HardeningPanel from "./HardeningPanel";
import CausalDag from "./CausalDag";
import GatesPanel from "./GatesPanel";
import VerificationRecord from "./VerificationRecord";
import PrintSheet from "./PrintSheet";

/**
 * Pure view entry: receives a fully resolved WorkbenchModel prop.
 * The page wrapper connects it to the controller hook in src/lib/workbench-runtime.ts.
 */
export default function FalsifyLabWorkbench({ model }: { model: WorkbenchModel }) {
  const [selectedStage, setSelectedStage] = useState<Stage | null>(null);
  const [showAllGates, setShowAllGates] = useState(false);

  function handleSelectStage(stage: Stage | null) {
    setSelectedStage(stage);
    if (stage === null) setShowAllGates(false);
  }

  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead-inner">
          <div className="brand">
            <svg
              viewBox="0 0 32 32"
              className="brand-mark"
              role="img"
              aria-label="FalsifyLab mark"
            >
              <rect x="1" y="1" width="30" height="30" rx="6" fill="#1c1b18" />
              <circle cx="16" cy="16" r="8.4" fill="none" stroke="#f4eee2" strokeWidth="2" />
              <path d="M9.5 22.5 L22.5 9.5" stroke="#d1492f" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="16" cy="16" r="2.3" fill="#3f6bf0" />
            </svg>
            <div className="brand-copy">
              <span className="brand-name">FalsifyLab</span>
              <span className="brand-tagline">Protocol falsification workbench · preclinical methodology</span>
            </div>
          </div>
          <TelemetryPill model={model} />
        </div>
      </header>

      <main className="workbench-shell" id="top">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-lead">
            <p className="hero-kicker">
              <span>Seeded 10,000-trial Monte Carlo</span>
              <span>35 integrity gates</span>
            </p>
            <h1 id="hero-title" className="hero-title">
              Falsify the protocol <em>before</em> the experiment fails.
            </h1>
          </div>
          <div className="hero-lede">
            <p>Find flaws in your experiment before spending weeks running it. Gemini proposes protocol fixes, a 10,000-trial Welch simulator tests them, and 35 integrity gates reject regressions.</p>
            <button
              type="button"
              className="primary-button primary-button-compact hero-action"
              disabled={!model.hardening.canStart || model.designLocked}
              title={model.hardening.disabledReason ?? undefined}
              onClick={() => void model.actions.startHardening()}
            >
              {model.hardening.status === "running" ? "Hardening in progress" : "Start hardening"}
            </button>
          </div>
        </section>

        <PresetNav model={model} />

        <div className="workbench-grid">
          <div className="col col-left">
            <ProtocolCard model={model} />
            <StressControls model={model} />
            <MethodsIntake model={model} />
          </div>

          <div className="col col-center">
            <MetricsPanel model={model} />
            <PlatePanel model={model} />
            <HardeningPanel model={model} />
          </div>

          <div className="col col-right">
            <CausalDag
              model={model}
              selectedStage={selectedStage}
              onSelectStage={handleSelectStage}
            />
            <GatesPanel
              model={model}
              selectedStage={selectedStage}
              onSelectStage={handleSelectStage}
              showAllGates={showAllGates}
              onShowAllGatesChange={setShowAllGates}
            />
          </div>
        </div>

        <VerificationRecord model={model} />

        <footer className="app-footer">
          <span>
            FalsifyLab evaluates preclinical methodology.
          </span>
          <span>
            Engine results are deterministic for the recorded seed and spec. Model proposals are
            schema-validated, clamped, re-simulated, and re-audited before they are reported.
          </span>
        </footer>
      </main>

      <PrintSheet model={model} />
    </div>
  );
}
