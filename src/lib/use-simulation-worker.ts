"use client";

import { useCallback, useEffect, useRef } from "react";
import type { AuditRequest, SimulationReply, SimulationRequest, SimulationResult } from "./contracts";

interface Job {
  resolve: (result: SimulationResult) => void;
  reject: (error: unknown) => void;
}

export function useSimulationWorker() {
  const worker = useRef<Worker | null>(null);
  const nextId = useRef(0);
  const jobs = useRef(new Map<number, Job>());

  useEffect(() => {
    const activeJobs = jobs.current;
    let instance: Worker;
    try {
      instance = new Worker(new URL("../workers/sim.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return;
    }
    worker.current = instance;
    instance.onmessage = ({ data }: MessageEvent<SimulationReply>) => {
      const job = activeJobs.get(data.requestId);
      if ("error" in data) job?.reject(new Error(data.error));
      else job?.resolve(data.result);
    };
    instance.onerror = (event) => {
      event.preventDefault();
      for (const job of activeJobs.values()) job.reject(new Error("The simulation worker stopped. Reload the workbench to restart it."));
      instance.terminate();
      worker.current = null;
    };
    return () => {
      for (const job of activeJobs.values()) job.reject(new DOMException("Worker closed", "AbortError"));
      instance.terminate();
      worker.current = null;
    };
  }, []);

  return useCallback((input: AuditRequest, signal: AbortSignal): Promise<SimulationResult> => {
    const instance = worker.current;
    if (!instance) return Promise.reject(new Error("The simulation worker could not start in this browser."));
    if (signal.aborted) return Promise.reject(signal.reason);
    const activeJobs = jobs.current;
    const requestId = ++nextId.current;
    const message: SimulationRequest = { requestId, presetId: input.presetId, params: input.params };

    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => job.reject(new Error("The simulation exceeded its time budget. Retry the current design.")), 20000);
      const abort = () => job.reject(signal.reason);
      const cleanup = () => {
        activeJobs.delete(requestId);
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
      };
      const job: Job = {
        resolve: (result) => { cleanup(); resolve(result); },
        reject: (error) => { cleanup(); reject(error); },
      };
      activeJobs.set(requestId, job);
      signal.addEventListener("abort", abort, { once: true });
      try {
        instance.postMessage(message);
      } catch (error) {
        job.reject(error);
      }
    });
  }, []);
}
