import type { SimulationReply, SimulationRequest } from "@/lib/contracts";
import { simulate } from "@/lib/monte-carlo";

type WorkerRequestMessage = Partial<SimulationRequest> | null | undefined;

interface SimulationWorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
  postMessage: (message: SimulationReply) => void;
}

const scope = globalThis as unknown as SimulationWorkerScope;

scope.onmessage = (event: MessageEvent<WorkerRequestMessage>) => {
  const request = event.data;
  const requestId = typeof request?.requestId === "number" ? request.requestId : 0;

  try {
    if (
      !request ||
      typeof request.presetId !== "string" ||
      typeof request.params !== "object" ||
      request.params === null
    ) {
      throw new Error("Malformed simulation request");
    }
    const result = simulate(request.presetId, request.params);
    const reply: SimulationReply = { requestId, result };
    scope.postMessage(reply);
  } catch (error) {
    const reply: SimulationReply = {
      requestId,
      error: error instanceof Error ? error.message : "Simulation failed",
    };
    scope.postMessage(reply);
  }
};
