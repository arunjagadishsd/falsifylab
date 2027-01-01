"use client";

import { useEffect, useRef, useState } from "react";
import { downloadCertificate } from "./certificate";
import {
  compileRequestSchema, simulationParamsSchema,
  type AuditEnvelope, type AuditRequest, type AuditResult, type Preset, type PresetId, type SimulationParams, type SimulationResult, type Telemetry,
} from "./contracts";
import { presets } from "./presets";
import { isNonBiologicalProtocol } from "./gemini/reconcile-gates";
import {
  runHardening,
  workbenchError,
  type HardeningHistory,
  type HardeningProgress,
  type ProtocolTurn,
} from "./protocol-loop";
import { useSimulationWorker } from "./use-simulation-worker";
import { auditProtocol, compileMethods, proposeHardening } from "./workbench-client";

interface Design {
  request: AuditRequest;
  title: string;
  description: string;
  flaws: readonly string[];
  initialParams: SimulationParams;
  sourceName: string | null;
  sourceChars: number | null;
  compileSummary: string | null;
  compileWarnings: readonly string[];
  compileTelemetry: Telemetry | null;
}

interface SimulationState {
  request: AuditRequest;
  result: SimulationResult | null;
  error: string | null;
}

interface Assessment {
  request: AuditRequest;
  result: AuditResult | null;
  telemetry: Telemetry | null;
  error: string | null;
  code: ApiErrorCode | null;
}

type ApiErrorCode = Extract<AuditEnvelope, { ok: false }>["code"];

function presetDesign(preset: Preset): Design {
  return {
    request: { presetId: preset.id, params: preset.params, protocolSteps: preset.protocolSteps },
    title: preset.title,
    description: preset.description,
    flaws: preset.flaws,
    initialParams: preset.params,
    sourceName: null,
    sourceChars: null,
    compileSummary: null,
    compileWarnings: [],
    compileTelemetry: null,
  };
}

export function useWorkbenchRuntime() {
  const [design, setDesign] = useState(() => presetDesign(presets[0]));
  const [simulation, setSimulation] = useState<SimulationState | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [availability, setAvailability] = useState<"checking" | "configured" | "unconfigured" | "unknown">("checking");
  const [healthRevision, setHealthRevision] = useState(0);
  const [auditRevision, setAuditRevision] = useState(0);
  const [busy, setBusy] = useState<"compile" | "harden" | null>(null);
  const [compileError, setCompileError] = useState<{ message: string; code: ApiErrorCode | null } | null>(null);
  const [downloaded, setDownloaded] = useState<{ filename: string | null; error: string | null } | null>(null);
  const [history, setHistory] = useState<HardeningHistory | null>(null);
  const [currentTurns, setCurrentTurns] = useState<ProtocolTurn[]>([]);
  const [pendingBaseline, setPendingBaseline] = useState<HardeningHistory["baseline"] | null>(null);
  const [progress, setProgress] = useState<HardeningProgress | null>(null);
  const [maxSampleBudget, setMaxSampleBudgetState] = useState(96);
  const [auditLastRunAt, setAuditLastRunAt] = useState<number | null>(null);
  const [hardeningStartedAt, setHardeningStartedAt] = useState<number | null>(null);
  const [hardeningFinishedAt, setHardeningFinishedAt] = useState<number | null>(null);
  const [compileLastRunAt, setCompileLastRunAt] = useState<number | null>(null);
  const [lastExportedAt, setLastExportedAt] = useState<number | null>(null);
  const [serviceCheckedAt, setServiceCheckedAt] = useState<number | null>(null);
  const activeAction = useRef<AbortController | null>(null);
  const latestSimulation = useRef<SimulationState | null>(null);
  const latestAudit = useRef<Assessment | null>(null);
  const simulate = useSimulationWorker();
  const request = design.request;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data: unknown) => {
        if (controller.signal.aborted) return;
        setServiceCheckedAt(Date.now());
        if (data && typeof data === "object" && "configured" in data && typeof data.configured === "boolean") {
          setAvailability(data.configured ? "configured" : "unconfigured");
        } else setAvailability("unknown");
      }).catch(() => {
        if (!controller.signal.aborted) {
          setServiceCheckedAt(Date.now());
          setAvailability("unknown");
        }
      });
    return () => controller.abort();
  }, [healthRevision]);

  useEffect(() => () => activeAction.current?.abort(), []);

  useEffect(() => {
    if (latestSimulation.current?.request === request) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      let next: SimulationState;
      try {
        next = { request, result: await simulate(request, controller.signal), error: null };
      } catch (error) {
        next = { request, result: null, error: workbenchError(error, "Simulation could not finish.") };
      }
      if (controller.signal.aborted) return;
      latestSimulation.current = next;
      setSimulation(next);
    }, 90);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [request, simulate]);

  useEffect(() => {
    if (availability !== "configured" || busy || latestAudit.current?.request === request) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      let next: Assessment;
      try {
        const audit = await auditProtocol(request, controller.signal);
        next = audit.ok
          ? { request, result: audit.data, telemetry: audit.telemetry, error: null, code: null }
          : { request, result: null, telemetry: null, error: audit.message, code: audit.code };
      } catch (error) {
        next = { request, result: null, telemetry: null, error: workbenchError(error, "Could not reach the integrity audit."), code: null };
      }
      if (controller.signal.aborted) return;
      latestAudit.current = next;
      setAssessment(next);
      if (next.result) setAuditLastRunAt(Date.now());
    }, 550);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [request, availability, auditRevision, busy]);

  const currentSimulation = simulation?.request === request ? simulation : null;
  const currentAudit = assessment?.request === request ? assessment : null;

  function clearOutput() {
    setHistory(null);
    setCurrentTurns([]);
    setPendingBaseline(null);
    setProgress(null);
    setCompileError(null);
    setDownloaded(null);
  }

  function selectPreset(id: PresetId) {
    const preset = presets.find((item) => item.id === id);
    if (!preset || activeAction.current) return;
    clearOutput();
    setDesign(presetDesign(preset));
  }

  function changeParams(patch: Partial<SimulationParams>) {
    if (activeAction.current) return;
    clearOutput();
    setDesign((previous) => ({
      ...previous,
      request: {
        ...previous.request,
        params: simulationParamsSchema.parse({ ...previous.request.params, ...patch }),
      },
    }));
  }

  function setMaxSampleBudget(next: number) {
    if (activeAction.current || !Number.isFinite(next)) return;
    setMaxSampleBudgetState(Math.min(96, Math.max(4, Math.round(next))));
  }

  function refreshAudit() {
    if (activeAction.current) return;
    latestAudit.current = null;
    setAssessment(null);
    setAuditRevision((value) => value + 1);
  }

  function refreshStatus() {
    setAvailability("checking");
    setHealthRevision((value) => value + 1);
  }

  async function compile({ methodsText, sourceName }: { methodsText: string; sourceName: string | null }) {
    if (activeAction.current) return;
    const parsed = compileRequestSchema.safeParse({ methodsText });
    if (!parsed.success) {
      setCompileError({ message: "Enter between 20 and 12,000 characters of Methods text.", code: "invalid_request" });
      return;
    }
    const controller = new AbortController();
    activeAction.current = controller;
    setBusy("compile");
    setCompileError(null);
    try {
      const response = await compileMethods(parsed.data.methodsText, controller.signal);
      if (!response.ok) {
        setCompileError({ message: response.message, code: response.code });
        return;
      }
      const compiled = response.data;
      const nonBiological = isNonBiologicalProtocol({
        presetId: "custom",
        protocolSteps: compiled.protocolSteps,
      });
      clearOutput();
      setCompileLastRunAt(Date.now());
      setDesign({
        request: {
          presetId: "custom",
          params: compiled.simulationSpec,
          protocolSteps: compiled.protocolSteps,
          ...(nonBiological ? { nonBiological: true } : {}),
        },
        title: "Custom Methods",
        description: compiled.summary,
        flaws: compiled.residualRisks,
        initialParams: compiled.simulationSpec,
        sourceName,
        sourceChars: parsed.data.methodsText.length,
        compileSummary: compiled.summary,
        compileWarnings: compiled.residualRisks,
        compileTelemetry: response.telemetry,
      });
    } catch (error) {
      if (!controller.signal.aborted) setCompileError({ message: workbenchError(error, "Could not reach the Methods compiler."), code: null });
    } finally {
      if (activeAction.current === controller) {
        activeAction.current = null;
        setBusy(null);
      }
    }
  }

  async function harden() {
    if (activeAction.current || !currentSimulation?.result) return;
    const controller = new AbortController();
    activeAction.current = controller;
    clearOutput();
    setBusy("harden");
    setHardeningStartedAt(Date.now());
    setHardeningFinishedAt(null);
    const baseline = { request, result: currentSimulation.result, audit: currentAudit?.result ?? null };
    const completed: ProtocolTurn[] = [];
    setPendingBaseline(baseline);
    let outcome: HardeningHistory;
    try {
      outcome = await runHardening(
        baseline,
        { simulate, plan: simulate, propose: proposeHardening, audit: auditProtocol },
        controller.signal,
        (turn) => {
          completed.push(turn);
          setCurrentTurns([...completed]);
        },
        (next) => setProgress(next),
        { maxReplicatesPerGroup: maxSampleBudget },
      );
    } catch (error) {
      outcome = controller.signal.aborted
        ? { baseline, turns: completed, status: "stopped", message: "Stopped. Completed turns remain in the comparison." }
        : { baseline, turns: completed, status: "interrupted", message: workbenchError(error, "Hardening stopped before completing the comparison.") };
    }
    const accepted = [...outcome.turns].reverse().find((turn) => turn.applied === true);
    if (accepted) {
      const finished = { request: accepted.request, result: accepted.result, error: null };
      const reviewed = { request: accepted.request, result: accepted.audit, telemetry: accepted.auditTelemetry, error: null, code: null };
      latestSimulation.current = finished;
      latestAudit.current = reviewed;
      setSimulation(finished);
      setAssessment(reviewed);
      if (accepted.audit) setAuditLastRunAt(Date.now());
      setDesign({ ...design, request: accepted.request, description: accepted.proposal.summary, flaws: accepted.proposal.residualRisks });
    }
    setHistory(outcome);
    setHardeningFinishedAt(Date.now());
    setPendingBaseline(null);
    setProgress(null);
    activeAction.current = null;
    setBusy(null);
  }

  function exportCertificate() {
    if (!currentSimulation?.result || busy) return;
    try {
      const filename = downloadCertificate({
        request,
        result: currentSimulation.result,
        audit: currentAudit?.result ?? null,
        auditTelemetry: currentAudit?.telemetry ?? null,
        compileTelemetry: design.compileTelemetry,
        history,
      });
      setDownloaded({ filename, error: null });
      setLastExportedAt(Date.now());
    } catch (error) {
      setDownloaded({ filename: null, error: workbenchError(error, "The certificate could not be downloaded.") });
    }
  }

  return {
    design,
    result: currentSimulation?.result ?? null,
    simulationPending: !currentSimulation,
    simulationError: currentSimulation?.error ?? null,
    audit: currentAudit?.result ?? null,
    auditTelemetry: currentAudit?.telemetry ?? null,
    auditPending: availability === "configured" && !currentAudit && !busy,
    auditError: currentAudit?.error ?? null,
    auditErrorCode: currentAudit?.code ?? null,
    availability,
    busy,
    compileError,
    downloaded,
    history,
    pendingBaseline,
    progress,
    turns: currentTurns,
    maxSampleBudget,
    auditLastRunAt,
    hardeningStartedAt,
    hardeningFinishedAt,
    compileLastRunAt,
    lastExportedAt,
    serviceCheckedAt,
    selectPreset,
    changeParams,
    setMaxSampleBudget,
    compile,
    harden,
    stopHardening: () => { if (busy === "harden") activeAction.current?.abort(); },
    refreshAudit,
    refreshStatus,
    exportCertificate,
  };
}
