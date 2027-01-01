import { expect, it, vi } from "vitest";
import { presets } from "../presets";
import { buildDecisionContextText, utf8ByteLength } from "./audit";

vi.mock("server-only", () => ({}));

it("reuses short-stage space for longer evidence without raising the 2400-byte limit", () => {
  const preset = presets[0];
  const analysis = `${"check ".repeat(30)}Retain the full audit log.`;
  const input = buildDecisionContextText({
    presetId: preset.id, params: preset.params,
    protocolSteps: preset.protocolSteps.map((step) => ({
      ...step, hardenedText: step.stage === "analysis" ? analysis : "Brief step.",
    })),
  });
  expect(input).toContain("Retain the full audit log.");
  expect(utf8ByteLength(input)).toBeLessThanOrEqual(2400);
});
