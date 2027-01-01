import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const baseURL = process.env.FALSIFYLAB_URL || "http://localhost:3000";
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ baseURL });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const initialAudit = page.waitForResponse((response) => response.url().endsWith("/api/audit-integrity"));
  await page.goto("/");
  await expect(page.locator(".metric-value").first()).toHaveText(/\d+(\.\d+)?%/);
  const before = await (await initialAudit).json();
  expect(before.ok).toBe(true);
  expect(before.data.gates).toHaveLength(35);
  await expect(page.locator(".audit-score-label")).toContainText("gates passing");

  const requests = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/harden-protocol")) {
      requests.push(Boolean(request.postDataJSON()?.previousInteractionId));
    }
  });
  const started = performance.now();
  await page.getByRole("button", { name: "Start hardening", exact: true }).click();
  await expect(page.locator(".hardening-status .status-line")).toHaveClass(/status-running/);
  await expect(page.locator(".hardening-status .status-line")).not.toHaveClass(/status-running/, { timeout: 185000 });
  const elapsedMs = Math.round(performance.now() - started);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /export certificate/i }).click();
  const certificate = JSON.parse(await readFile(await (await download).path(), "utf8"));
  const turns = (certificate.history?.turns ?? []).map((turn) => ({
    number: turn.number, modelId: turn.telemetry.modelId, latencyMs: turn.telemetry.latencyMs,
    elapsedMs: turn.elapsedMs ?? null,
    cacheStatus: turn.telemetry.cacheStatus, outputTokens: turn.telemetry.outputTokens,
    thoughtTokens: turn.telemetry.thoughtTokens ?? null, attempts: turn.telemetry.attempts ?? null,
    duplicate: turn.duplicate ?? false, applied: turn.applied ?? true,
    gateFailures: turn.audit?.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId) ?? null,
    changedSteps: turn.proposal.protocolSteps.filter((step) => step.action !== "keep").map((step) => step.stepId),
    hasInteractionId: Boolean(turn.telemetry.interactionId),
    trials: turn.result.trials, seed: turn.result.seed, power: turn.result.power, type1Error: turn.result.type1Error,
    integrity: turn.audit?.passRate ?? null, gateCount: turn.audit?.gates?.length ?? null,
  }));
  console.log(JSON.stringify({
    initialAudit: { modelId: before.telemetry.modelId, gateCount: before.data.gates.length, outputTokens: before.telemetry.outputTokens,
      gateFailures: before.data.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId) },
    hardening: { status: certificate.history?.status, message: certificate.history?.message, continuationRequests: requests,
      elapsedMs, finalPower: certificate.result.power, finalType1Error: certificate.result.type1Error,
      finalIntegrity: certificate.audit?.passRate ?? null,
      finalGateFailures: certificate.audit?.gates.filter((gate) => !gate.passed).map((gate) => gate.gateId), turns },
  }, null, 2));
  expect(["verified", "limit"]).toContain(certificate.history?.status);
  expect(turns.length).toBeGreaterThan(0);
  expect(turns.length).toBeLessThanOrEqual(3);
  expect(turns.every((turn) => turn.trials === 10000 && (turn.duplicate || turn.gateCount === 35))).toBe(true);

  if (process.argv.includes("--hardening-only")) process.exitCode = errors.length ? 1 : 0;
  else {
    const methods = "Two coded groups had twelve independent replicates each with randomization within two processing batches. Endpoint responses were compared using a two-sided Welch test at alpha 0.05. Raw responses were archived. No exclusion rule was defined.";
    await page.getByRole("textbox", { name: "Methods prose" }).fill(methods);
    const compile = page.waitForResponse((response) => response.url().endsWith("/api/compile-methods"), { timeout: 62000 });
    await page.getByRole("button", { name: "Compile methods", exact: true }).click();
    const compiled = await (await compile).json();
    expect(compiled.ok).toBe(true);
    await expect(page.getByRole("heading", { name: "Custom Methods", exact: true })).toBeVisible();
    await expect(page.locator(".metric-value").first()).toHaveText(/\d+(\.\d+)?%/);
    expect(errors).toEqual([]);
    console.log(JSON.stringify({
      compile: {
        modelId: compiled.telemetry.modelId, latencyMs: compiled.telemetry.latencyMs,
        outputTokens: compiled.telemetry.outputTokens, replicatesPerGroup: compiled.data.simulationSpec.replicatesPerGroup,
      },
      browserErrors: errors.length,
    }));
  }
} finally {
  await browser.close();
}
