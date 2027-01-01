"use client";

import { useMemo, useState } from "react";
import { presets } from "@/lib/presets";
import { simulationParamsSchema } from "@/lib/contracts";
import type { PresetId, SimulationParams } from "@/lib/contracts";
import FalsifyLabWorkbench from "./FalsifyLabWorkbench";
import type { CompileView, WorkbenchModel } from "./workbench-model";
import { HARDENING_MAX_TURNS } from "./workbench-model";

/**
 * Honest standalone baseline wrapper. It renders the full workbench shell
 * with real preset inputs and interactive stress sliders, but no simulation,
 * audit, hardening, or export results because the runtime hook is not
 * attached in this baseline worktree. The lead replaces this wrapper's role
 * in src/app/page.tsx with the real controller from src/lib/workbench-runtime.ts.
 */
export default function StandaloneWorkbench() {
  const [activePresetId, setActivePresetId] = useState<PresetId>("cell-viability");
  const [params, setParams] = useState<SimulationParams>(presets[0].params);
  const [compileState, setCompileState] = useState<CompileView>({
    status: "idle",
    error: null,
    errorCode: null,
    sourceName: null,
    sourceChars: null,
    summary: null,
    warnings: [],
    telemetry: null,
    lastRunAt: null,
  });

  const preset = presets.find((item) => item.id === activePresetId) ?? presets[0];

  const model = useMemo<WorkbenchModel>(() => {
    const presetIndex = presets.findIndex((item) => item.id === preset.id);
    return {
      mode: "preset",
      activeExperimentId: preset.id,
      experiment: {
        id: preset.id,
        title: preset.title,
        shortTitle: preset.shortTitle,
        description: preset.description,
        flaws: preset.flaws,
        protocolSteps: preset.protocolSteps,
        sourceName: `Preset ${String(presetIndex + 1).padStart(2, "0")}`,
      },
      params,
      protocolSteps: preset.protocolSteps,
      gates: [],
      designLocked: false,
      designLockReason: null,
      simulation: null,
      simulationStatus: "idle",
      simulationError: null,
      audit: {
        status: "idle",
        result: null,
        telemetry: null,
        error: null,
        errorCode: null,
        lastRunAt: null,
        canRun: false,
        disabledReason:
          "Connect the workbench runtime hook to run the 35-gate Decision 2 audit.",
      },
      hardening: {
        status: "idle",
        maxTurns: HARDENING_MAX_TURNS,
        turns: [],
        baseline: null,
        error: null,
        stopReason: null,
        canStart: false,
        disabledReason:
          "Connect the workbench runtime hook to run closed-loop Helium hardening.",
        startedAt: null,
        finishedAt: null,
      },
      compile: compileState,
      telemetry: { audit: null, harden: null, compile: null },
      exportState: {
        status: "idle",
        canExport: false,
        disabledReason: "Connect the workbench runtime hook to export a verification certificate.",
        lastFilename: null,
        lastExportedAt: null,
        error: null,
      },
      serviceStatus: {
        state: "unknown",
        message:
          "Standalone preview: runtime not connected. The plate, metrics, audit, hardening, and export stay empty until the controller hook is attached.",
        checkedAt: null,
      },
      actions: {
        selectPreset: (presetId) => {
          const next = presets.find((item) => item.id === presetId);
          if (!next) return;
          setActivePresetId(next.id);
          setParams(next.params);
        },
        setParam: (key, value) => {
          setParams((previous) => {
            const parsed = simulationParamsSchema.safeParse({ ...previous, [key]: value });
            return parsed.success ? parsed.data : previous;
          });
        },
        resetParams: () => {
          setParams(preset.params);
        },
        runAudit: () => {
          // Button is disabled while !audit.canRun; nothing to call without the runtime.
        },
        startHardening: () => {
          // Button is disabled while !hardening.canStart.
        },
        stopHardening: () => {
          // No loop can be running in the standalone preview.
        },
        compileMethods: ({ sourceName }) => {
          setCompileState({
            status: "error",
            error:
              "Methods compilation requires the workbench runtime hook. Connect src/lib/workbench-runtime.ts to enable it.",
            errorCode: null,
            sourceName,
            sourceChars: null,
            summary: null,
            warnings: [],
            telemetry: null,
            lastRunAt: null,
          });
        },
        refreshStatus: () => {
          // Service status is unknown until the runtime supplies a check.
        },
        exportCertificate: () => {
          // Button is disabled while !exportState.canExport.
        },
        printCertificate: () => {
          if (typeof window !== "undefined") window.print();
        },
      },
    };
  }, [preset, params, compileState]);

  return <FalsifyLabWorkbench model={model} />;
}
