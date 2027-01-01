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

  const requests = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/harden-protocol")) {
      requests.push(Boolean(request.postDataJSON()?.previousInteractionId));
    }
  });
  await page.getByRole("button", { name: "Start hardening", exact: true }).click();
  await expect(page.locator(".hardening-status .status-line")).toHaveClass(/status-running/);
  await expect(page.locator(".hardening-status .status-line")).not.toHaveClass(/status-running/, { timeout: 185000 });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /export certificate/i }).click();
  const certificate = JSON.parse(await readFile(await (await download).path(), "utf8"));
  const turns = (certificate.history?.turns ?? []).map((turn) => ({
    number: turn.number, modelId: turn.telemetry.modelId, latencyMs: turn.telemetry.latencyMs,
    cacheStatus: turn.telemetry.cacheStatus, outputTokens: turn.telemetry.outputTokens,
    hasInteractionId: Boolean(turn.telemetry.interactionId),
    trials: turn.result.trials, seed: turn.result.seed, power: turn.result.power, type1Error: turn.result.type1Error,
    integrity: turn.audit?.passRate ?? null, gateCount: turn.audit?.gates?.length ?? null,
  }));
  console.log(JSON.stringify({
    initialAudit: { modelId: before.telemetry.modelId, gateCount: before.data.gates.length, outputTokens: before.telemetry.outputTokens },
    hardening: { status: certificate.history?.status, message: certificate.history?.message, continuationRequests: requests, turns },
  }, null, 2));
  expect(["verified", "limit"]).toContain(certificate.history?.status);
  expect(turns.length).toBeGreaterThan(0);
  expect(turns.length).toBeLessThanOrEqual(3);
  expect(turns.every((turn) => turn.trials === 10000 && turn.gateCount === 35)).toBe(true);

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
} finally {
  await browser.close();
}
