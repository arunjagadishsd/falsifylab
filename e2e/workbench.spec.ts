import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { gateIds, type HardenRequest, type SimulationParams } from "../src/lib/contracts";
import { presets } from "../src/lib/presets";

const pageErrors = new WeakMap<Page, string[]>();
const preset = presets[0];
const hel = { modelId: "gemini-helium", latencyMs: 6, cacheStatus: "bypass", outputTokens: 31, interactionId: null };
const decision = { modelId: "gemini-decision-2", latencyMs: 4, cacheStatus: "bypass", outputTokens: 0, interactionId: null };
const methods = "Control and treatment responses were measured with independent biological replicates. Allocation was randomized within each processing batch.";

test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
});

test.afterEach(({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function openWorkbench(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Falsify the protocol");
  await expect(page.locator(".metric-value").first()).toHaveText(/\d+(\.\d+)?%/);
}

test("an unconfigured workbench opens directly and runs all three presets", async ({ page, request }) => {
  const health = await request.get("/api/health");
  expect(await health.json()).toEqual({ configured: false });
  await openWorkbench(page);
  const nav = page.getByRole("navigation", { name: "Curated preclinical presets" });
  for (const design of presets) {
    await nav.getByRole("button", { name: new RegExp(design.shortTitle, "i") }).click();
    await expect(page.getByRole("heading", { name: design.title, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Well [A-H]\d+,/ })).toHaveCount(96);
    await expect(page.locator(".metric-value").first()).toHaveText(/\d+(\.\d+)?%/);
  }
  await expect(page.getByRole("button", { name: "Start hardening", exact: true })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: /chat|log in|password/i })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("a slider changes both simulated metrics and the plate, and the DAG opens linked evidence", async ({ page }) => {
  await openWorkbench(page);
  const metrics = page.locator(".metric-value");
  const before = await metrics.allTextContents();
  const a1 = page.getByRole("button", { name: /^Well A1,/ });
  await expect(a1).toHaveAccessibleName(/18\.0%/);
  await page.getByRole("slider", { name: /edge-effect drift/i }).press("End");
  await expect(a1).toHaveAccessibleName(/60\.0%/);
  for (const [i, metric] of before.entries()) {
    await expect(metrics.nth(i)).toHaveText(/\d+(\.\d+)?%/);
    await expect(metrics.nth(i)).not.toHaveText(metric);
  }
  await a1.click();
  await expect(a1).toHaveAttribute("aria-pressed", "true");

  const layout = page.getByRole("button", { name: /^Layout stage,/ });
  await layout.press("Enter");
  await expect(layout).toHaveAttribute("aria-pressed", "true");
  const linked = page.getByRole("region", { name: /Gates linked to Layout stage/i });
  await expect(linked).toBeVisible();
  await expect(page.getByText(/place four controls in interior wells/i).first()).toBeVisible();
  await layout.press("Escape");
  await expect(layout).toHaveAttribute("aria-pressed", "false");
});

test("Methods can be pasted or uploaded, model numbers are clamped, and a real worker result exports", async ({ page }) => {
  const received: string[] = [];
  await page.route("**/api/compile-methods", async (route) => {
    received.push(route.request().postDataJSON().methodsText);
    await route.fulfill({ json: {
      ok: true,
      telemetry: hel,
      data: {
        summary: "Two randomized groups from the Methods excerpt",
        turnRationale: "Preserve the documented group comparison",
        simulationSpec: { ...preset.params, randomizedLayout: true, replicatesPerGroup: 120, edgeEffectDriftPct: -2 },
        protocolSteps: preset.protocolSteps,
        residualRisks: ["No exclusion rule was supplied."],
      },
    } });
  });
  await openWorkbench(page);
  await page.getByRole("textbox", { name: "Methods prose" }).fill(methods);
  const compile = page.getByRole("button", { name: "Compile methods", exact: true });
  await compile.click();
  await expect(page.getByRole("heading", { name: "Custom Methods", exact: true })).toBeVisible();
  await expect(page.getByRole("slider", { name: /replicates per group/i })).toHaveValue("96");
  await expect(page.getByRole("slider", { name: /edge-effect drift/i })).toHaveValue("0");

  const uploaded = `${methods} Raw endpoint responses were archived.`;
  await page.locator("input[type=file]").setInputFiles({
    name: "methods.md", mimeType: "text/markdown", buffer: Buffer.from(uploaded),
  });
  await expect(page.getByRole("textbox", { name: "Methods prose" })).toHaveValue(uploaded);
  await compile.click();
  await expect(page.getByText(/compiled · methods\.md/i)).toBeVisible();
  expect(received).toEqual([methods, uploaded]);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /export certificate/i }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(download.suggestedFilename()).toBe("falsifylab-custom-certificate.json");
  const certificate = JSON.parse(await readFile(path, "utf8"));
  expect(certificate.outcome).toBe("simulation-only");
  expect(certificate.result.trials).toBe(10000);
  expect(certificate.result.wellMatrix).toHaveLength(8);
  expect(certificate.request.params.replicatesPerGroup).toBe(96);
  expect(certificate.audit).toBeNull();
});

test("hardening re-simulates and re-audits each proposal, carries interaction state, and stops at three", async ({ page }) => {
  await page.route("**/api/health", (route) => route.fulfill({ json: { configured: true } }));
  const proposals: HardenRequest[] = [];
  const audits: SimulationParams[] = [];
  const firstRepair = Promise.withResolvers<void>();
  await page.route("**/api/audit-integrity", (route) => {
    audits.push(route.request().postDataJSON().params);
    return route.fulfill({ json: {
      ok: true,
      telemetry: decision,
      data: {
        passRate: 0,
        gates: gateIds.map((gateId) => ({ gateId, passed: false, value: 0.1, confidence: 0.9, evidence: null })),
      },
    } });
  });
  await page.route("**/api/harden-protocol", async (route) => {
    const request = route.request().postDataJSON() as HardenRequest;
    const index = proposals.push(request);
    if (index === 1) await firstRepair.promise;
    return route.fulfill({ json: {
      ok: true,
      telemetry: { ...hel, interactionId: `test-turn-${index}` },
      data: {
        summary: `Test design revision ${index}`,
        turnRationale: "Increase independent replicates while preserving the stress scenario",
        simulationSpec: { ...request.params, replicatesPerGroup: request.params.replicatesPerGroup + 1 },
        protocolSteps: request.protocolSteps.map((step) => step.stage === "layout"
          ? { ...step, hardenedText: `Layout revision ${index} assigns equal independent groups.` }
          : step),
        residualRisks: ["Unbalanced exposure remains."],
      },
    } });
  });
  await openWorkbench(page);
  await expect(page.getByText("0 / 35 gates passing", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Auto-harden protocol", exact: true }).click();
  try {
    await expect(page.getByRole("list", { name: "Hardening stages in progress" })).toContainText("Repairing");
    const layout = page.getByRole("button", { name: /^Layout stage,/ });
    await layout.press("Enter");
    await expect(layout).toHaveAttribute("aria-pressed", "true");
  } finally {
    firstRepair.resolve();
  }
  await expect(page.getByText("Stopped · 3-turn cap reached", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: /^Hardening turn [1-3]$/ })).toHaveCount(3);
  await expect(page.getByRole("list", { name: "Unresolved gates after turn 3" })).toContainText(
    "Randomized assignment",
  );
  expect(proposals).toHaveLength(3);
  expect(proposals[0].previousInteractionId).toBeUndefined();
  expect(proposals[1].previousInteractionId).toBe("test-turn-1");
  expect(proposals[2].previousInteractionId).toBe("test-turn-2");
  expect(audits.map((input) => input.replicatesPerGroup)).toEqual([4, 5, 6, 7]);
  await expect(page.getByRole("slider", { name: /replicates per group/i })).toHaveValue("7");

  await page.emulateMedia({ media: "print" });
  const print = page.getByRole("article", { name: "Printable verification record" });
  await expect(print).toBeVisible();
  await expect(print.getByText(/layout revision 3 assigns equal independent groups/i)).toBeVisible();
  await expect(print.getByText(/place four controls in interior wells/i)).toBeVisible();
});
