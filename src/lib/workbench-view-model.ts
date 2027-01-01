"use client";

import {
  evaluateConvergence, HARDENING_MAX_TURNS, makeHardeningSnapshot,
  type HardeningSnapshot, type HardeningTurnView, type WorkbenchModel,
} from "@/components/workbench-model";
import type { IntegrityGate, SimulationParams } from "./contracts";
import { presets } from "./presets";
import { useWorkbenchRuntime } from "./workbench-runtime";

export function useWorkbenchViewModel(gates: readonly IntegrityGate[]): WorkbenchModel {
  const runtime = useWorkbenchRuntime();
  const { design, history, pendingBaseline, result, availability, busy } = runtime;
  const { presetId, params, protocolSteps } = design.request;
  const original = history?.baseline ?? pendingBaseline;
  const baseline = original ? makeHardeningSnapshot(original.request.params, original.result, original.audit) : null;
  const aiAvailable = availability === "configured";
  const disabledAi = availability === "unconfigured"
    ? "Add a server Gemini API key to use this action."
    : "Gemini configuration could not be confirmed.";
  const latest = runtime.turns.at(-1);
  const completed = runtime.turns.reduce<{
    turns: HardeningTurnView[];
    accepted: HardeningSnapshot | null;
  }>((state, turn) => {
    const after = makeHardeningSnapshot(turn.request.params, turn.result, turn.audit);
    const before = state.accepted ?? after;
    const convergence = evaluateConvergence(after);
    const duplicate = Boolean(turn.duplicate);
    const applied = turn.applied !== false;
    const rejected = duplicate || !applied;
    const status: HardeningTurnView["status"] = rejected
      ? "rejected"
      : convergence.converged ? "verified" : "failed";
    const view: HardeningTurnView = {
      turn: turn.number as HardeningTurnView["turn"],
      status,
      summary: turn.proposal.summary,
      turnRationale: turn.proposal.turnRationale,
      modelId: turn.telemetry.modelId,
      latencyMs: turn.telemetry.latencyMs,
      outputTokens: turn.telemetry.outputTokens,
      cacheStatus: turn.telemetry.cacheStatus,
      interactionId: turn.telemetry.interactionId,
      before,
      after,
      gateAudit: turn.audit,
      params: turn.request.params,
      protocolSteps: turn.proposal.protocolSteps,
      residualRisks: turn.proposal.residualRisks,
      convergence,
      unresolvedGateIds: turn.unresolvedGateIds ?? [],
      regressedGateIds: turn.regressedGateIds ?? [],
      consistencyIssues: turn.consistencyIssues ?? [],
      applied: applied && !duplicate,
      duplicate,
      notes: turn.notes,
      error: null,
    };
    return {
      turns: [...state.turns, view],
      accepted: applied && !duplicate ? after : state.accepted,
    };
  }, { turns: [], accepted: baseline });
  const turns: HardeningTurnView[] = completed.turns;
  const last = turns.at(-1);
  if (busy === "harden" && baseline && turns.length < HARDENING_MAX_TURNS && last?.status !== "verified") {
    turns.push({
      turn: (turns.length + 1) as HardeningTurnView["turn"], status: "running",
      before: completed.accepted ?? baseline, after: null, gateAudit: null, params: null, protocolSteps: [], residualRisks: [],
      convergence: null, unresolvedGateIds: [], regressedGateIds: [], consistencyIssues: [], applied: false, duplicate: false,
      summary: null, turnRationale: null, notes: [], error: null,
      modelId: null, latencyMs: null, outputTokens: null, cacheStatus: null, interactionId: null,
    });
  }

  const canExport = result !== null && busy === null;
  const preset = presets.find((item) => item.id === presetId);
  const serviceState = availability === "configured"
    ? runtime.auditError ? "degraded" : "ready"
    : availability === "unknown" ? "offline" : availability;
  const hardeningStatus = busy === "harden" ? "running"
    : history?.status === "verified" ? "converged"
      : history?.status === "infeasible" ? "infeasible"
        : history?.status === "limit" ? "exhausted"
          : history?.status === "stopped" ? "stopped"
            : history?.status === "interrupted" ? "error" : "idle";

  return {
    mode: presetId === "custom" ? "custom" : "preset",
    activeExperimentId: presetId,
    experiment: {
      id: presetId,
      title: design.title,
      shortTitle: preset?.shortTitle ?? "Custom Methods",
      description: design.description,
      flaws: design.flaws,
      protocolSteps: original?.request.protocolSteps ?? protocolSteps,
      sourceName: design.sourceName,
    },
    params,
    protocolSteps,
    gates,
    designLocked: busy !== null,
    designLockReason: busy === "harden" ? "Hardening is in progress." : busy === "compile" ? "Compiling Methods." : null,
    simulation: result,
    simulationStatus: runtime.simulationPending ? "loading" : runtime.simulationError ? "error" : "ready",
    simulationError: runtime.simulationError,
    audit: {
      status: runtime.auditPending ? "loading" : runtime.auditError ? "error" : runtime.audit ? "success" : "idle",
      result: runtime.audit,
      telemetry: runtime.auditTelemetry,
      error: runtime.auditError,
      errorCode: runtime.auditErrorCode,
      lastRunAt: runtime.auditLastRunAt,
      canRun: aiAvailable && !busy,
      disabledReason: aiAvailable ? null : disabledAi,
    },
    hardening: {
      status: hardeningStatus,
      maxTurns: HARDENING_MAX_TURNS,
      maxSampleBudget: runtime.maxSampleBudget,
      turns,
      baseline,
      progress: runtime.progress ?? null,
      error: history?.status === "interrupted" ? history.message : null,
      stopReason: history?.message ?? null,
      canStart: aiAvailable && result !== null && !busy,
      disabledReason: !aiAvailable ? disabledAi : !result ? "Wait for the current simulation." : null,
      startedAt: runtime.hardeningStartedAt,
      finishedAt: runtime.hardeningFinishedAt,
    },
    compile: {
      status: busy === "compile" ? "loading" : runtime.compileError ? "error" : design.compileTelemetry ? "success" : "idle",
      error: runtime.compileError?.message ?? null,
      errorCode: runtime.compileError?.code ?? null,
      sourceName: design.sourceName,
      sourceChars: design.sourceChars,
      summary: design.compileSummary,
      warnings: design.compileWarnings,
      telemetry: design.compileTelemetry,
      lastRunAt: runtime.compileLastRunAt,
    },
    telemetry: { audit: runtime.auditTelemetry, harden: latest?.telemetry ?? null, compile: design.compileTelemetry },
    exportState: {
      status: runtime.downloaded ? runtime.downloaded.error ? "error" : "success" : "idle",
      canExport,
      disabledReason: canExport ? null : "Wait for a completed simulation.",
      lastFilename: runtime.downloaded?.filename ?? null,
      lastExportedAt: runtime.lastExportedAt,
      error: runtime.downloaded?.error ?? null,
    },
    serviceStatus: { state: serviceState, message: runtime.auditError, checkedAt: runtime.serviceCheckedAt },
    actions: {
      selectPreset: runtime.selectPreset,
      setParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => runtime.changeParams({ [key]: value }),
      resetParams: () => runtime.changeParams(design.initialParams),
      setMaxSampleBudget: runtime.setMaxSampleBudget,
      runAudit: runtime.refreshAudit,
      startHardening: runtime.harden,
      stopHardening: runtime.stopHardening,
      compileMethods: runtime.compile,
      refreshStatus: runtime.refreshStatus,
      exportCertificate: runtime.exportCertificate,
      printCertificate: () => window.print(),
    },
  };
}
