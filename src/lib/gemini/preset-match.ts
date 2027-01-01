import type { ExperimentId, ProtocolStep, SimulationParams } from "../contracts";
import { presets } from "../presets";
import { canonicalJson } from "./cache";

export function isExactUntouchedPreset(input: {
  presetId: ExperimentId;
  params: SimulationParams;
  protocolSteps: ProtocolStep[];
}): boolean {
  const preset = presets.find((candidate) => candidate.id === input.presetId);
  if (!preset) return false;
  return (
    canonicalJson(input.params) === canonicalJson(preset.params) &&
    canonicalJson(input.protocolSteps) === canonicalJson(preset.protocolSteps)
  );
}
