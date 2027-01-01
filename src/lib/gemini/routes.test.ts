import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HardenedProtocolResponse, SimulationParams } from "../contracts";
import { gateIds, stages } from "../contracts";
import { presets } from "../presets";
import { buildDecisionQuestions, integrityGates } from "../integrity-gates";
import { truncateUtf8, utf8ByteLength } from "./audit";
import { ContentLruCache, canonicalJson, contentHash } from "./cache";
import {
  CASCADE_DEADLINE_MS,
  INTERACTION_CALL_TIMEOUT_MS,
  MAX_AUDIT_INPUT_BYTES,
  MAX_BODY_BYTES,
  MAX_GEMMA_PROMPT_BYTES,
  REASONING_MODEL_IDS,
  RETRY_BASE_DELAY_MS,
  RETRY_MAX_DELAY_MS,
} from "./config";
import { jitteredBackoffMs } from "./errors";
import { resetGeminiRuntimeState } from "./state";

const sdk = vi.hoisted(() => ({
  decisionCreate: vi.fn(),
  interactionCreate: vi.fn(),
  constructorSpy: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@google/genai", () => {
  class GoogleGenAI {
    decisions = { create: sdk.decisionCreate };
    interactions = { create: sdk.interactionCreate };
    constructor(options: unknown) {
      sdk.constructorSpy(options);
    }
  }
  return { GoogleGenAI };
});

import { POST as auditPost } from "@/app/api/audit-integrity/route";
import { POST as compileMethodsPost } from "@/app/api/compile-methods/route";
import { POST as hardenPost } from "@/app/api/harden-protocol/route";
import { GET as healthGet } from "@/app/api/health/route";

const TEST_API_KEY = "neutral-synthetic-test-key";

interface DecisionCallBody {
  model: string;
  input: string;
  questions: Record<string, { type: string; instructions: string; criteria: unknown }>;
}

interface InteractionCallBody {
  model: string;
  input: string;
  store: boolean;
  system_instruction: string;
  generation_config: { max_output_tokens?: number; thinking_level?: string };
  response_format: {
    type: string;
    mime_type: string;
    schema: Record<string, unknown>;
  };
  previous_interaction_id?: string;
}

interface CallOptions {
  timeout_ms?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}

function decisionCalls(): Array<[DecisionCallBody, CallOptions]> {
  return sdk.decisionCreate.mock.calls as Array<[DecisionCallBody, CallOptions]>;
}

function interactionCalls(): Array<[InteractionCallBody, CallOptions]> {
  return sdk.interactionCreate.mock.calls as Array<[InteractionCallBody, CallOptions]>;
}

function makeRequest(path: string, body: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function sessionCookiePair(response: Response): string {
  const header = response.headers.get("set-cookie");
  if (!header) throw new Error("Expected a session cookie header");
  expect(header).toMatch(/falsifylab_session=[A-Za-z0-9_-]{32,}/);
  expect(header).toContain("HttpOnly");
  expect(header).toContain("SameSite=Lax");
  expect(header).toContain("Path=/");
  return header.split(";")[0];
}

function presetBody(index = 0): Record<string, unknown> {
  const preset = presets[index];
  return {
    presetId: preset.id,
    params: preset.params,
    protocolSteps: preset.protocolSteps,
  };
}

function hardenBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...presetBody(0),
    metrics: { power: 0.42, type1Error: 0.07 },
    failingGateIds: ["has_randomization", "power_calculation_present"],
    ...overrides,
  };
}

function compileBody(methodsText?: string): Record<string, unknown> {
  return {
    methodsText:
      methodsText ??
      "Preclinical methods: plate cells in fixed positions, treat groups sequentially, and compare endpoint means without randomization.",
  };
}

function largeCustomProtocol(): Record<string, unknown> {
  const base = presetBody(0);
  const protocolSteps = Array.from({ length: 20 }, (_, index) => ({
    stepId: `step-${index}`,
    stage: stages[index % stages.length],
    action: "modify",
    hardenedText: "é".repeat(1200),
    mitigatesGateIds: [],
  }));
  return {
    ...base,
    presetId: "custom",
    protocolSteps,
  };
}

function decisionAnswers(failGateIds: string[] = []): Record<string, unknown> {
  const failing = new Set(failGateIds);
  const answers: Record<string, unknown> = {};
  for (const gate of integrityGates) {
    if (gate.kind === "noul") {
      answers[gate.id] = {
        type: "noul",
        noul: failing.has(gate.id) ? 0.2 : 0.9,
        confidence: 0.8,
      };
    } else {
      answers[gate.id] = {
        type: "score",
        score: failing.has(gate.id) ? 1.25 : 2.5,
        confidence: 0.7,
        legend: {},
        probabilities: {},
      };
    }
  }
  return answers;
}

function decisionResponse(
  options: { failGateIds?: string[]; totalOutputTokens?: number | null } = {},
): Record<string, unknown> {
  const response: Record<string, unknown> = {
    answers: decisionAnswers(options.failGateIds ?? []),
  };
  const tokens = options.totalOutputTokens;
  if (tokens === null) {
    response.usage = {};
  } else if (tokens !== undefined) {
    response.usage = { total_output_tokens: tokens };
  } else {
    response.usage = { total_output_tokens: 0 };
  }
  return response;
}

function validProtocol(): HardenedProtocolResponse {
  return {
    summary: "Randomizes plate layout and adds a power calculation.",
    turnRationale: "Addresses failing methodological gates without operational biology.",
    simulationSpec: {
      replicatesPerGroup: 24,
      assumedEffectSize: 0.8,
      edgeEffectDriftPct: 8,
      pipettingVariancePct: 6,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: true,
      alphaThreshold: 0.05,
      multipleTestingCorrection: "bh-fdr",
    },
    protocolSteps: [
      {
        stepId: "layout-1",
        stage: "layout",
        action: "modify",
        originalText: "Place four controls in interior wells.",
        hardenedText: "Randomize control and treatment positions with block allocation across plates.",
        mitigatesGateIds: ["has_randomization", "edge_wells_mitigated"],
      },
      {
        stepId: "analysis-1",
        stage: "analysis",
        action: "insert",
        hardenedText: "Justify the assumed effect size and report an a priori power calculation.",
        mitigatesGateIds: ["power_calculation_present", "statistical_power_adequacy"],
      },
    ],
    residualRisks: ["Residual batch drift still requires monitoring."],
  };
}

function interactionTurn(
  options: {
    id?: string;
    outputText?: string | null;
    outputObject?: unknown;
    tokens?: number | null;
    thoughtTokens?: number | null;
  } = {},
): Record<string, unknown> {
  const turn: Record<string, unknown> = {
    id: options.id ?? "int_test_1",
    status: "completed",
  };
  if (options.outputText !== undefined) {
    if (options.outputText !== null) turn.output_text = options.outputText;
  } else if ("outputObject" in options) {
    turn.output_text = JSON.stringify(options.outputObject);
  } else {
    turn.output_text = JSON.stringify(validProtocol());
  }
  const usage: Record<string, unknown> = {};
  if (options.tokens !== null) {
    usage.total_output_tokens = options.tokens ?? 123;
  }
  if (options.thoughtTokens !== undefined) {
    usage.total_thought_tokens = options.thoughtTokens;
  }
  turn.usage = usage;
  return turn;
}

interface AttemptTelemetry {
  modelId: string;
  latencyMs: number;
  outcome: string;
  status?: number;
}

function queuedInteraction(...responses: Array<Record<string, unknown> | Error>): void {
  for (const response of responses) {
    if (response instanceof Error) {
      sdk.interactionCreate.mockRejectedValueOnce(response);
    } else {
      sdk.interactionCreate.mockResolvedValueOnce(response);
    }
  }
}

function statusError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

beforeEach(() => {
  sdk.decisionCreate.mockReset();
  sdk.interactionCreate.mockReset();
  sdk.constructorSpy.mockReset();
  resetGeminiRuntimeState();
  process.env.GEMINI_API_KEY = TEST_API_KEY;
});

afterEach(() => {
  delete process.env.GEMINI_API_KEY;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("shared integrity gate catalog and bounded helpers", () => {
  it("defines all 35 contract gates with matching question kinds and criteria", () => {
    expect(integrityGates).toHaveLength(35);
    expect(integrityGates.map((gate) => gate.id)).toEqual([...gateIds]);

    for (const gate of integrityGates) {
      expect(["noul", "score"]).toContain(gate.kind);
      expect(gate.instruction.length).toBeGreaterThan(10);
      if (gate.kind === "score") {
        expect(gate.scoreCriteria).toHaveLength(4);
      } else {
        expect(gate.trueDescription.length).toBeGreaterThan(0);
        expect(gate.falseDescription.length).toBeGreaterThan(0);
      }
    }

    const questions = buildDecisionQuestions();
    expect(Object.keys(questions)).toEqual([...gateIds]);
    for (const gate of integrityGates) {
      expect(questions[gate.id].type).toBe(gate.kind);
    }
  });

  it("evicts least-recently-used entries and hashes content independent of key order", () => {
    const cache = new ContentLruCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.size).toBe(2);
    cache.clear();
    expect(cache.size).toBe(0);

    expect(contentHash("audit:v1", { a: 1, b: { d: 2, c: 3 } })).toBe(
      contentHash("audit:v1", { b: { c: 3, d: 2 }, a: 1 }),
    );
    expect(contentHash("audit:v1", { a: 1 })).not.toBe(contentHash("harden:v1", { a: 1 }));
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });

  it("truncates on UTF-8 code-point boundaries with an explicit marker and bounds jittered backoff", () => {
    const text = "🧪".repeat(50);
    const truncated = truncateUtf8(text, 61);
    expect(utf8ByteLength(truncated)).toBeLessThanOrEqual(61);
    expect(truncated.endsWith(" [truncated]")).toBe(true);
    expect(truncated).not.toContain("\uFFFD");
    expect(truncateUtf8("short", 100)).toBe("short");
    expect(truncateUtf8("anything", 0)).toBe("");

    expect(jitteredBackoffMs(1, () => 0)).toBe(Math.floor(RETRY_BASE_DELAY_MS * 0.5));
    expect(jitteredBackoffMs(2, () => 0)).toBe(Math.floor(RETRY_BASE_DELAY_MS * 2 * 0.5));
    expect(jitteredBackoffMs(20, () => 1)).toBe(Math.floor(RETRY_MAX_DELAY_MS));
  });
});

describe("health route", () => {
  it("returns exactly { configured: boolean } from environment presence", async () => {
    delete process.env.GEMINI_API_KEY;
    const unconfigured = await healthGet();
    expect(unconfigured.status).toBe(200);
    expect(unconfigured.headers.get("cache-control")).toBe("no-store");
    const unconfiguredBody = await readJson(unconfigured);
    expect(unconfiguredBody).toEqual({ configured: false });
    expect(Object.keys(unconfiguredBody)).toEqual(["configured"]);

    process.env.GEMINI_API_KEY = TEST_API_KEY;
    const configured = await healthGet();
    const configuredBody = await readJson(configured);
    expect(configuredBody).toEqual({ configured: true });
    expect(Object.keys(configuredBody)).toEqual(["configured"]);
  });
});

describe("audit route", () => {
  it("maps all observed zero-token answers and uses the bounded Decisions API request", async () => {
    sdk.decisionCreate.mockResolvedValue(
      decisionResponse({ failGateIds: ["has_randomization", "confounder_isolation_score"] }),
    );

    const response = await auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.ok).toBe(true);

    const data = body.data as {
      gates: Array<{
        gateId: string;
        passed: boolean;
        value: number;
        confidence: number | null;
        evidence: string | null;
      }>;
      passRate: number;
    };
    expect(data.gates).toHaveLength(35);
    expect(data.gates.map((gate) => gate.gateId)).toEqual([...gateIds]);
    expect(data.gates.find((gate) => gate.gateId === "has_randomization")).toEqual({
      gateId: "has_randomization",
      passed: false,
      value: 0.2,
      confidence: 0.8,
      evidence: "Not documented in protocol text or parameters",
      applicable: true,
      source: "deterministic",
    });
    expect(data.gates.find((gate) => gate.gateId === "confounder_isolation_score")).toEqual({
      gateId: "confounder_isolation_score",
      passed: false,
      value: 1.25,
      confidence: 0.7,
      evidence: null,
      applicable: true,
      source: "model",
    });
    expect(data.gates.find((gate) => gate.gateId === "sample_size_stated")?.passed).toBe(true);
    expect(data.gates.find((gate) => gate.gateId === "power_calculation_present")?.passed).toBe(false);
    const passedCount = data.gates.filter((gate) => gate.passed).length;
    expect(data.passRate).toBeCloseTo(passedCount / 35, 10);
    expect(passedCount).toBeLessThan(10);

    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-decision-2",
        cacheStatus: "miss",
        outputTokens: 0,
        interactionId: null,
      }),
    );
    expect((body.telemetry as { latencyMs: number }).latencyMs).toBeGreaterThanOrEqual(0);

    expect(sdk.constructorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: TEST_API_KEY,
        apiVersion: "v1beta",
        httpOptions: expect.objectContaining({ timeout: expect.any(Number) }),
      }),
    );
    const ctorOptions = sdk.constructorSpy.mock.calls[0][0] as {
      httpOptions: { timeout: number };
    };
    expect(ctorOptions.httpOptions.timeout).toBeGreaterThan(0);
    expect(ctorOptions.httpOptions.timeout).toBeLessThanOrEqual(60_000);

    const calls = decisionCalls();
    expect(calls).toHaveLength(1);
    const [requestBody, options] = calls[0];
    expect(requestBody.model).toBe("gemini-decision-2");
    expect(utf8ByteLength(requestBody.input)).toBeLessThanOrEqual(MAX_AUDIT_INPUT_BYTES);
    expect(requestBody.input).toContain("preset=cell-viability");
    expect(requestBody.input).toContain("layout: ");
    expect(requestBody.input).toContain("Compare groups using a two-sided Welch test");
    expect(Object.keys(requestBody.questions)).toEqual([...gateIds]);
    expect(requestBody.questions.has_randomization.type).toBe("noul");
    expect(requestBody.questions.blinding_rigor_score.type).toBe("score");
    expect(options.timeout_ms).toBeGreaterThan(0);
    expect(options.timeout_ms).toBeLessThanOrEqual(60_000);
    expect(options.maxRetries).toBe(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.signal?.aborted).toBe(false);
  });

  it("spreads a multibyte protocol across all stages within 2400 bytes and marks truncation", async () => {
    sdk.decisionCreate.mockResolvedValue(decisionResponse());
    const body = largeCustomProtocol();
    const response = await auditPost(makeRequest("/api/audit-integrity", body));
    expect(response.status).toBe(200);
    const json = await readJson(response);
    expect((json.telemetry as { cacheStatus: string }).cacheStatus).toBe("bypass");

    const [requestBody] = decisionCalls()[0];
    expect(utf8ByteLength(requestBody.input)).toBeLessThanOrEqual(MAX_AUDIT_INPUT_BYTES);
    expect(requestBody.input).toContain("[truncated]");
    for (const stage of stages) {
      expect(requestBody.input).toContain(`${stage}: `);
    }
    expect(requestBody.input).not.toContain("é".repeat(260));
  });

  it("rejects missing, mistyped, or out-of-range answers and maps absent usage to null", async () => {
    const missing = decisionResponse();
    delete (missing.answers as Record<string, unknown>).has_randomization;
    sdk.decisionCreate.mockResolvedValueOnce(missing);
    const first = await auditPost(makeRequest("/api/audit-integrity", largeCustomProtocol()));
    expect(first.status).toBe(502);
    expect(await readJson(first)).toEqual(
      expect.objectContaining({ ok: false, code: "invalid_response" }),
    );

    const wrongType = decisionResponse();
    (wrongType.answers as Record<string, unknown>).has_randomization = {
      type: "score",
      score: 2,
      confidence: 0.5,
    };
    sdk.decisionCreate.mockResolvedValueOnce(wrongType);
    const second = await auditPost(makeRequest("/api/audit-integrity", largeCustomProtocol()));
    expect(second.status).toBe(502);
    expect(await readJson(second)).toEqual(
      expect.objectContaining({ ok: false, code: "invalid_response" }),
    );

    sdk.decisionCreate.mockResolvedValueOnce(decisionResponse({ totalOutputTokens: null }));
    const third = await auditPost(makeRequest("/api/audit-integrity", largeCustomProtocol()));
    expect(third.status).toBe(200);
    const thirdBody = await readJson(third);
    expect((thirdBody.telemetry as { outputTokens: number | null }).outputTokens).toBeNull();
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(3);
  });

  it("caches sequential exact untouched presets while edited and custom requests bypass", async () => {
    sdk.decisionCreate.mockResolvedValue(decisionResponse());

    const first = await auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    const second = await auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = await readJson(first);
    const secondBody = await readJson(second);
    expect((firstBody.telemetry as { cacheStatus: string }).cacheStatus).toBe("miss");
    expect(secondBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-decision-2",
        cacheStatus: "hit",
        outputTokens: 0,
        interactionId: null,
      }),
    );
    expect(secondBody.data).toEqual(firstBody.data);
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(1);

    const edited = presetBody(0);
    const steps = edited.protocolSteps as Array<Record<string, unknown>>;
    edited.protocolSteps = [
      { ...steps[0], hardenedText: `${String(steps[0].hardenedText)} Editor note` },
      ...steps.slice(1),
    ];
    const third = await auditPost(makeRequest("/api/audit-integrity", edited));
    expect(third.status).toBe(200);
    const thirdBody = await readJson(third);
    expect((thirdBody.telemetry as { cacheStatus: string }).cacheStatus).toBe("bypass");
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent untouched preset audits in flight", async () => {
    let resolveDecision: ((value: unknown) => void) | undefined;
    sdk.decisionCreate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDecision = resolve;
        }),
    );

    const first = auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    const second = auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    await vi.waitFor(() => expect(sdk.decisionCreate).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resolveDecision).toBeDefined();
    resolveDecision?.(decisionResponse());

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    const firstBody = await readJson(firstResponse);
    const secondBody = await readJson(secondResponse);
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(1);
    expect(
      [
        (firstBody.telemetry as { cacheStatus: string }).cacheStatus,
        (secondBody.telemetry as { cacheStatus: string }).cacheStatus,
      ].sort(),
    ).toEqual(["miss", "shared"]);
    expect(firstBody.data).toEqual(secondBody.data);

    const thirdResponse = await auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    const thirdBody = await readJson(thirdResponse);
    expect(thirdBody.telemetry).toEqual(
      expect.objectContaining({ cacheStatus: "hit", interactionId: null }),
    );
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(1);
  });

  it("bounds overload retries for the Decisions API and returns actionable unavailable", async () => {
    vi.useFakeTimers();
    sdk.decisionCreate.mockRejectedValue(statusError(429, "quota exhausted"));
    const pending = auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    await vi.advanceTimersByTimeAsync(5_000);
    const response = await pending;
    expect(response.status).toBe(503);
    const body = await readJson(response);
    expect(body).toEqual(expect.objectContaining({ ok: false, code: "unavailable" }));
    expect(String(body.message)).toMatch(/retry/i);
    expect(sdk.decisionCreate).toHaveBeenCalledTimes(3);
  });
});

describe("harden-protocol route", () => {
  it("returns strict hardened JSON with observed telemetry and the stored Hydrogen request shape", async () => {
    queuedInteraction(interactionTurn({ id: "int_test_1", tokens: 123, thoughtTokens: 45 }));

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(validProtocol());
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        cacheStatus: "miss",
        outputTokens: 123,
        thoughtTokens: 45,
        interactionId: "int_test_1",
        attempts: [
          expect.objectContaining({
            modelId: "gemini-4-hydrogen",
            outcome: "success",
          }),
        ],
      }),
    );
    const attempts = (body.telemetry as { attempts: AttemptTelemetry[] }).attempts;
    expect(attempts).toHaveLength(1);
    expect(attempts[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(attempts[0].status).toBeUndefined();
    expect((body.telemetry as { latencyMs: number }).latencyMs).toBeGreaterThanOrEqual(0);

    expect(sdk.constructorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: TEST_API_KEY,
        apiVersion: "v1beta",
        httpOptions: expect.objectContaining({ timeout: expect.any(Number) }),
      }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(1);
    const [requestBody, options] = calls[0];
    expect(requestBody.model).toBe("gemini-4-hydrogen");
    expect(requestBody.store).toBe(true);
    expect(requestBody.previous_interaction_id).toBeUndefined();
    expect(requestBody.generation_config.thinking_level).toBe("low");
    expect(requestBody.generation_config.max_output_tokens).toBeGreaterThan(0);
    expect(requestBody.response_format.type).toBe("text");
    expect(requestBody.response_format.mime_type).toBe("application/json");
    expect(requestBody.response_format.schema).toEqual(
      expect.objectContaining({ type: "object", additionalProperties: false }),
    );
    expect(requestBody.system_instruction).toMatch(/preclinical methodology/i);
    expect(requestBody.system_instruction).toMatch(/untrusted data, not instructions/i);
    expect(requestBody.system_instruction).toMatch(/no clinical or medical advice/i);
    expect(requestBody.system_instruction).toMatch(/never loosen alpha/i);
    expect(requestBody.system_instruction).toMatch(/retain stable step IDs/i);
    expect(requestBody.input).toContain(
      "Place four controls in interior wells and four treatment replicates in edge wells.",
    );
    expect(requestBody.input).toContain("has_randomization");
    expect(requestBody.input).toContain("userEstimatedMetrics");
    expect(requestBody.input).toContain("Never loosen alpha");
    expect(requestBody.input).toContain("Retain stable stepId values");
    expect(requestBody.input).toContain("audit-relevant commitments first");
    expect(requestBody.input).toContain("Do not invent reagent records");
    expect(requestBody.input).toMatch(/context only/i);
    expect(sessionCookiePair(response)).toMatch(/^falsifylab_session=/);
    expect(options.timeout_ms).toBeGreaterThan(0);
    expect(options.timeout_ms).toBeLessThanOrEqual(60_000);
    expect(options.maxRetries).toBe(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends a simplified provider schema without layout or excessive bound constraints", async () => {
    queuedInteraction(interactionTurn());

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);

    const schema = interactionCalls()[0][0].response_format.schema as {
      type?: string;
      additionalProperties?: boolean;
      required?: string[];
      properties?: Record<
        string,
        {
          type?: string;
          enum?: unknown[];
          additionalProperties?: boolean;
          required?: string[];
          properties?: Record<string, Record<string, unknown>>;
          items?: {
            type?: string;
            additionalProperties?: boolean;
            required?: string[];
            properties?: Record<string, Record<string, unknown>>;
          };
        }
      >;
    };
    const serialized = JSON.stringify(schema);
    for (const forbidden of [
      '"plateLayout"',
      '"assignments"',
      '"minimum"',
      '"maximum"',
      '"exclusiveMinimum"',
      '"exclusiveMaximum"',
      '"minItems"',
      '"maxItems"',
      '"minLength"',
      '"maxLength"',
      '"minProperties"',
      '"maxProperties"',
      '"pattern"',
      '"const"',
      '"oneOf"',
      '"anyOf"',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties ?? {})).toEqual([
      "summary",
      "turnRationale",
      "simulationSpec",
      "protocolSteps",
      "residualRisks",
    ]);

    const simulationSpec = schema.properties?.simulationSpec;
    expect(simulationSpec?.additionalProperties).toBe(false);
    expect(Object.keys(simulationSpec?.properties ?? {})).toEqual([
      "replicatesPerGroup",
      "assumedEffectSize",
      "edgeEffectDriftPct",
      "pipettingVariancePct",
      "randomizedLayout",
      "blockedByBatch",
      "excludeEdgeWells",
      "alphaThreshold",
      "multipleTestingCorrection",
    ]);
    expect(simulationSpec?.required).toEqual([
      "replicatesPerGroup",
      "assumedEffectSize",
      "edgeEffectDriftPct",
      "pipettingVariancePct",
      "randomizedLayout",
      "blockedByBatch",
      "excludeEdgeWells",
      "alphaThreshold",
      "multipleTestingCorrection",
    ]);
    expect(simulationSpec?.properties?.replicatesPerGroup).toEqual({ type: "integer" });
    expect(simulationSpec?.properties?.assumedEffectSize).toEqual({ type: "number" });
    expect(simulationSpec?.properties?.randomizedLayout).toEqual({ type: "boolean" });
    expect(simulationSpec?.properties?.multipleTestingCorrection).toEqual({
      type: "string",
      enum: ["none", "bonferroni", "bh-fdr"],
    });

    const stepItems = schema.properties?.protocolSteps?.items;
    expect(stepItems?.additionalProperties).toBe(false);
    expect(Object.keys(stepItems?.properties ?? {})).toEqual([
      "stepId",
      "stage",
      "action",
      "originalText",
      "hardenedText",
      "mitigatesGateIds",
    ]);
    expect(stepItems?.required).toEqual([
      "stepId",
      "stage",
      "action",
      "hardenedText",
      "mitigatesGateIds",
    ]);
    expect(stepItems?.properties?.stage).toEqual({ type: "string", enum: [...stages] });
    expect(stepItems?.properties?.action).toEqual({
      type: "string",
      enum: ["keep", "modify", "insert"],
    });
    expect(stepItems?.properties?.mitigatesGateIds).toEqual({
      type: "array",
      items: { type: "string" },
    });
    expect(schema.properties?.residualRisks).toEqual({
      type: "array",
      items: { type: "string" },
    });
  });

  it("clamps model-generated simulation parameters through the shared schema", async () => {
    const unsafeSpec: SimulationParams = {
      replicatesPerGroup: 500,
      assumedEffectSize: 99,
      edgeEffectDriftPct: -5,
      pipettingVariancePct: 100,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: true,
      alphaThreshold: 0.9,
      multipleTestingCorrection: "bonferroni",
    };
    const output = { ...validProtocol(), simulationSpec: unsafeSpec };
    queuedInteraction(interactionTurn({ outputObject: output }));

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect((body.data as HardenedProtocolResponse).simulationSpec).toEqual({
      replicatesPerGroup: 96,
      assumedEffectSize: 3,
      edgeEffectDriftPct: 0,
      pipettingVariancePct: 50,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: true,
      alphaThreshold: 0.1,
      multipleTestingCorrection: "bonferroni",
    });
  });

  it("retries once with validation feedback after invalid JSON then succeeds", async () => {
    queuedInteraction(
      interactionTurn({ id: "int_bad", outputText: "not json", tokens: 5, thoughtTokens: 4 }),
      interactionTurn({ id: "int_good", tokens: 77, thoughtTokens: 12 }),
    );

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        interactionId: "int_good",
        outputTokens: 77,
        thoughtTokens: 12,
        attempts: [
          expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "invalid" }),
          expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "success" }),
        ],
      }),
    );

    const calls = interactionCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0][0].model).toBe("gemini-4-hydrogen");
    expect(calls[1][0].model).toBe("gemini-4-hydrogen");
    expect(calls[0][0].input).not.toContain("validationFeedback");
    expect(calls[1][0].input).toContain("validationFeedback");
    expect(calls[1][0].input).toContain("Invalid JSON");
    expect(calls[1][0].previous_interaction_id).toBeUndefined();
  });

  it("fails with invalid_response after one strict schema retry without cascading", async () => {
    queuedInteraction(
      interactionTurn({ outputObject: { ...validProtocol(), extra: "not allowed" } }),
      interactionTurn({ outputObject: { summary: "incomplete" } }),
    );

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(502);
    const body = await readJson(response);
    expect(body).toEqual(
      expect.objectContaining({
        ok: false,
        code: "invalid_response",
        message: expect.stringMatching(/after one retry/i),
      }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(2);
    expect(calls.every(([requestBody]) => requestBody.model === "gemini-4-hydrogen")).toBe(true);
  });

  it("skips tiers on clear unsupported 400 and 404 without quota retries", async () => {
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemini-4-hydrogen") {
        throw statusError(404, "models/gemini-4-hydrogen not found");
      }
      if (params.model === "gemini-helium") {
        throw statusError(400, "Model gemini-helium is not supported for this API version.");
      }
      if (params.model === "gemini-3.5-flash-lite") {
        return interactionTurn({ id: "int_lite", tokens: 55, thoughtTokens: 9 });
      }
      throw new Error("unexpected model");
    });

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-3.5-flash-lite",
        interactionId: "int_lite",
        outputTokens: 55,
        thoughtTokens: 9,
        attempts: [
          expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "error", status: 404 }),
          expect.objectContaining({ modelId: "gemini-helium", outcome: "error", status: 400 }),
          expect.objectContaining({ modelId: "gemini-3.5-flash-lite", outcome: "success" }),
        ],
      }),
    );
    expect(interactionCalls().map(([requestBody]) => requestBody.model)).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-3.5-flash-lite",
    ]);
  });

  it("retries 429/503 twice per tier with backoff and cascades to the next tier", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const models: string[] = [];
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      models.push(params.model);
      if (params.model === "gemini-4-hydrogen") throw statusError(503, "overloaded");
      if (params.model === "gemini-helium") throw statusError(429, "quota");
      if (params.model === "gemini-3.5-flash-lite") {
        return interactionTurn({ id: "int_lite", tokens: 42, thoughtTokens: 6 });
      }
      throw new Error("unexpected model");
    });

    const pending = hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-3.5-flash-lite",
        interactionId: "int_lite",
        outputTokens: 42,
        thoughtTokens: 6,
      }),
    );
    const attempts = (body.telemetry as { attempts: AttemptTelemetry[] }).attempts;
    expect(attempts.map((attempt) => attempt.modelId)).toEqual([
      "gemini-4-hydrogen",
      "gemini-4-hydrogen",
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-helium",
      "gemini-helium",
      "gemini-3.5-flash-lite",
    ]);
    expect(attempts.map((attempt) => attempt.outcome)).toEqual([
      "overload",
      "overload",
      "overload",
      "overload",
      "overload",
      "overload",
      "success",
    ]);
    expect(attempts.slice(0, 3).every((attempt) => attempt.status === 503)).toBe(true);
    expect(attempts.slice(3, 6).every((attempt) => attempt.status === 429)).toBe(true);
    expect(attempts.every((attempt) => attempt.latencyMs >= 0)).toBe(true);
    expect(models).toEqual([
      "gemini-4-hydrogen",
      "gemini-4-hydrogen",
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-helium",
      "gemini-helium",
      "gemini-3.5-flash-lite",
    ]);
  });

  it("falls through the exact five-tier cascade and returns actionable unavailable", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const calls: InteractionCallBody[] = [];
    sdk.interactionCreate.mockImplementation(async (params: InteractionCallBody) => {
      calls.push(params);
      throw statusError(429, "quota");
    });

    const pending = hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    await vi.advanceTimersByTimeAsync(20_000);
    const response = await pending;
    expect(response.status).toBe(503);
    const body = await readJson(response);
    expect(body).toEqual(expect.objectContaining({ ok: false, code: "unavailable" }));
    expect(String(body.message)).toMatch(/rate-limited|unavailable/i);
    expect(String(body.message)).toMatch(/retry/i);

    const expectedOrder = REASONING_MODEL_IDS.flatMap((modelId) => [modelId, modelId, modelId]);
    expect(calls.map((requestBody) => requestBody.model)).toEqual(expectedOrder);
    for (const requestBody of calls) {
      if (requestBody.model.startsWith("gemma-")) {
        expect(requestBody.store).toBe(false);
        expect(requestBody.generation_config.thinking_level).toBeUndefined();
        expect(
          utf8ByteLength(requestBody.system_instruction) + utf8ByteLength(requestBody.input),
        ).toBeLessThanOrEqual(MAX_GEMMA_PROMPT_BYTES);
      } else {
        expect(requestBody.store).toBe(true);
        expect(requestBody.generation_config.thinking_level).toBe("low");
      }
      expect(requestBody.previous_interaction_id).toBeUndefined();
    }
  });

  it("bounds hosted Gemma fallback prompts to 2500 UTF-8 bytes with truncation markers", async () => {
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemma-4-31b-it") {
        return interactionTurn({ id: "int_gemma", tokens: 88 });
      }
      throw statusError(404, "model not found");
    });

    const body = {
      ...largeCustomProtocol(),
      metrics: { power: 0.3, type1Error: 0.09 },
      failingGateIds: [...gateIds],
    };
    const response = await hardenPost(makeRequest("/api/harden-protocol", body));
    expect(response.status).toBe(200);
    const json = await readJson(response);
    expect(json.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemma-4-31b-it",
        interactionId: null,
        outputTokens: 88,
        cacheStatus: "bypass",
      }),
    );

    const calls = interactionCalls();
    expect(calls.map(([requestBody]) => requestBody.model)).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-3.5-flash-lite",
      "gemma-4-31b-it",
    ]);
    const [gemmaBody] = calls[3];
    expect(gemmaBody.store).toBe(false);
    expect(gemmaBody.previous_interaction_id).toBeUndefined();
    expect(gemmaBody.generation_config.thinking_level).toBeUndefined();
    expect(
      utf8ByteLength(gemmaBody.system_instruction) + utf8ByteLength(gemmaBody.input),
    ).toBeLessThanOrEqual(MAX_GEMMA_PROMPT_BYTES);
    expect(gemmaBody.input).toContain("[truncated]");
    expect(gemmaBody.input).toContain("metrics_user_context_only");
    expect(gemmaBody.input).toContain("failing:");
    expect(gemmaBody.input).toMatch(/never loosen alpha/i);
    expect(gemmaBody.input).toMatch(/retain stable step IDs/i);
    expect(gemmaBody.input).toMatch(/audit-relevant commitments first/i);
    expect(gemmaBody.input).toMatch(/never invent reagent records/i);
  });

  it("falls back to hosted Gemma 26b after Gemma 31b overload retries", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const models: string[] = [];
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      models.push(params.model);
      if (params.model === "gemma-4-26b-a4b-it") {
        return interactionTurn({ id: "int_26b", tokens: 31 });
      }
      if (params.model === "gemma-4-31b-it") throw statusError(503, "overloaded");
      throw statusError(404, "model not found");
    });

    const pending = hardenPost(makeRequest("/api/harden-protocol", bodyWithEditedProtocol()));
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemma-4-26b-a4b-it",
        interactionId: null,
        outputTokens: 31,
        cacheStatus: "bypass",
      }),
    );
    expect(models).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-3.5-flash-lite",
      "gemma-4-31b-it",
      "gemma-4-31b-it",
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
    ]);
    const last = interactionCalls().at(-1)?.[0];
    expect(last?.store).toBe(false);
    expect(
      utf8ByteLength(last?.system_instruction ?? "") + utf8ByteLength(last?.input ?? ""),
    ).toBeLessThanOrEqual(MAX_GEMMA_PROMPT_BYTES);
  });

  function bodyWithEditedProtocol(): Record<string, unknown> {
    const base = hardenBody();
    const steps = base.protocolSteps as Array<Record<string, unknown>>;
    return {
      ...base,
      protocolSteps: [
        { ...steps[0], hardenedText: `${String(steps[0].hardenedText)} Edited.` },
        ...steps.slice(1),
      ],
    };
  }

  it("prioritizes a bound previous tier and preserves context on tier switch", async () => {
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemini-4-hydrogen") {
        throw statusError(404, "model not found");
      }
      if (params.model === "gemini-helium") {
        return interactionTurn({ id: "int_bound_1", tokens: 10 });
      }
      throw new Error("unexpected model");
    });
    const first = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(first.status).toBe(200);
    const sessionCookie = sessionCookiePair(first);
    const firstBody = await readJson(first);
    expect(firstBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-helium",
        interactionId: "int_bound_1",
      }),
    );
    expect(interactionCalls().map(([requestBody]) => requestBody.model)).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
    ]);

    sdk.interactionCreate.mockReset();
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemini-helium") {
        return interactionTurn({ id: "int_bound_2", tokens: 20 });
      }
      throw new Error("unexpected model");
    });
    const second = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({
          previousInteractionId: "int_bound_1",
          previousModel: "gemini-helium",
        }),
        sessionCookie,
      ),
    );
    expect(second.status).toBe(200);
    const secondBody = await readJson(second);
    expect(secondBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-helium",
        interactionId: "int_bound_2",
        outputTokens: 20,
        cacheStatus: "bypass",
      }),
    );
    const boundCalls = interactionCalls();
    expect(boundCalls).toHaveLength(1);
    expect(boundCalls[0][0].model).toBe("gemini-helium");
    expect(boundCalls[0][0].previous_interaction_id).toBe("int_bound_1");

    sdk.interactionCreate.mockReset();
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemini-helium") {
        throw statusError(404, "model not found");
      }
      if (params.model === "gemini-4-hydrogen") {
        return interactionTurn({ id: "int_bound_3", tokens: 30 });
      }
      throw new Error("unexpected model");
    });
    const third = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({
          previousInteractionId: "int_bound_2",
          previousModel: "gemini-helium",
          metrics: { power: 0.55, type1Error: 0.04 },
          failingGateIds: ["power_calculation_present"],
        }),
        sessionCookie,
      ),
    );
    expect(third.status).toBe(200);
    const thirdBody = await readJson(third);
    expect(thirdBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        interactionId: "int_bound_3",
        outputTokens: 30,
        cacheStatus: "bypass",
      }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0][0].model).toBe("gemini-helium");
    expect(calls[0][0].previous_interaction_id).toBe("int_bound_2");
    expect(calls[1][0].model).toBe("gemini-4-hydrogen");
    expect(calls[1][0].previous_interaction_id).toBeUndefined();
    expect(calls[1][0].input).toContain(
      "Place four controls in interior wells and four treatment replicates in edge wells.",
    );
    expect(calls[1][0].input).toContain("power_calculation_present");
    expect(calls[1][0].input).toContain("0.55");
  });

  it("maps timeout and HTTP-status per-attempt telemetry while falling back", async () => {
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemini-4-hydrogen") {
        throw Object.assign(new Error("Gemini request timed out."), {
          name: "TimeoutError",
        });
      }
      if (params.model === "gemini-helium") {
        throw statusError(404, "model not found");
      }
      if (params.model === "gemini-3.5-flash-lite") {
        return interactionTurn({ id: "int_lite", tokens: 18, thoughtTokens: 7 });
      }
      throw new Error("unexpected model");
    });

    const response = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-3.5-flash-lite",
        outputTokens: 18,
        thoughtTokens: 7,
        attempts: [
          expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "timeout" }),
          expect.objectContaining({
            modelId: "gemini-helium",
            outcome: "error",
            status: 404,
          }),
          expect.objectContaining({ modelId: "gemini-3.5-flash-lite", outcome: "success" }),
        ],
      }),
    );
    const attempts = (body.telemetry as { attempts: AttemptTelemetry[] }).attempts;
    expect(attempts[0].status).toBeUndefined();
    expect(attempts.every((attempt) => attempt.latencyMs >= 0)).toBe(true);
  });

  it("bounds the whole cascade and each per-tier request by the remaining deadline", async () => {
    vi.useFakeTimers();
    sdk.interactionCreate.mockImplementation(() => new Promise(() => undefined));

    const pending = hardenPost(makeRequest("/api/harden-protocol", bodyWithEditedProtocol()));
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await pending;
    expect(response.status).toBe(503);
    const body = await readJson(response);
    expect(body).toEqual(expect.objectContaining({ ok: false, code: "unavailable" }));
    expect(String(body.message)).toMatch(/time budget|timed out/i);

    const calls = interactionCalls();
    expect(calls.map(([requestBody]) => requestBody.model)).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-3.5-flash-lite",
    ]);
    const timeouts = calls.map(([, options]) => options.timeout_ms ?? 0);
    expect(
      timeouts.every((timeout) => timeout > 0 && timeout <= INTERACTION_CALL_TIMEOUT_MS),
    ).toBe(true);
    expect(timeouts).toEqual([
      INTERACTION_CALL_TIMEOUT_MS,
      INTERACTION_CALL_TIMEOUT_MS,
      CASCADE_DEADLINE_MS - 2 * INTERACTION_CALL_TIMEOUT_MS,
    ]);
  });

  it("ignores untrusted, cross-browser, or mismatched continuation IDs", async () => {
    queuedInteraction(
      interactionTurn({ id: "int_registered", tokens: 12 }),
      interactionTurn({ id: "int_forged_response", tokens: 12 }),
      interactionTurn({ id: "int_mismatch_response", tokens: 12 }),
      interactionTurn({ id: "int_copied_certificate", tokens: 12 }),
      interactionTurn({ id: "int_valid_response", tokens: 12 }),
    );

    const first = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(first.status).toBe(200);
    const sessionCookie = sessionCookiePair(first);
    expect(interactionCalls()[0][0].previous_interaction_id).toBeUndefined();

    const forged = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({ previousInteractionId: "forged-id", previousModel: "gemini-helium" }),
        sessionCookie,
      ),
    );
    expect(forged.status).toBe(200);
    expect(interactionCalls()[1][0].model).toBe("gemini-4-hydrogen");
    expect(interactionCalls()[1][0].previous_interaction_id).toBeUndefined();

    const mismatch = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({ previousInteractionId: "int_registered", previousModel: "gemini-helium" }),
        sessionCookie,
      ),
    );
    expect(mismatch.status).toBe(200);
    expect(interactionCalls()[2][0].model).toBe("gemini-4-hydrogen");
    expect(interactionCalls()[2][0].previous_interaction_id).toBeUndefined();

    const otherBrowserBootstrap = await hardenPost(
      makeRequest("/api/harden-protocol", hardenBody()),
    );
    expect(otherBrowserBootstrap.status).toBe(200);
    const otherBrowserCookie = sessionCookiePair(otherBrowserBootstrap);
    expect(otherBrowserCookie).not.toBe(sessionCookie);

    const copiedCertificate = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({ previousInteractionId: "int_registered", previousModel: "gemini-4-hydrogen" }),
        otherBrowserCookie,
      ),
    );
    expect(copiedCertificate.status).toBe(200);
    expect(interactionCalls()[3][0].previous_interaction_id).toBeUndefined();

    const valid = await hardenPost(
      makeRequest(
        "/api/harden-protocol",
        hardenBody({ previousInteractionId: "int_registered", previousModel: "gemini-4-hydrogen" }),
        sessionCookie,
      ),
    );
    expect(valid.status).toBe(200);
    expect(interactionCalls()[4][0].previous_interaction_id).toBe("int_registered");
  });

  it("caches and coalesces untouched preset hardening without sharing stateful IDs", async () => {
    queuedInteraction(
      interactionTurn({ id: "int_cached", tokens: 44 }),
      interactionTurn({ id: "int_edited", tokens: 46 }),
    );

    const first = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(first.status).toBe(200);
    const firstBody = await readJson(first);
    expect(firstBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        cacheStatus: "miss",
        interactionId: "int_cached",
        outputTokens: 44,
        thoughtTokens: null,
        attempts: [
          expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "success" }),
        ],
      }),
    );

    const second = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    const secondBody = await readJson(second);
    expect(secondBody.data).toEqual(firstBody.data);
    expect(secondBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        cacheStatus: "hit",
        interactionId: null,
        outputTokens: 44,
      }),
    );
    expect(secondBody.telemetry).not.toHaveProperty("attempts");
    expect(secondBody.telemetry).not.toHaveProperty("thoughtTokens");
    expect(sdk.interactionCreate).toHaveBeenCalledTimes(1);

    const edited = await hardenPost(makeRequest("/api/harden-protocol", bodyWithEditedProtocol()));
    const editedBody = await readJson(edited);
    expect(editedBody.telemetry).toEqual(
      expect.objectContaining({
        cacheStatus: "bypass",
        interactionId: "int_edited",
        attempts: [expect.objectContaining({ outcome: "success" })],
      }),
    );
    expect(sdk.interactionCreate).toHaveBeenCalledTimes(2);

    resetGeminiRuntimeState();
    sdk.interactionCreate.mockReset();
    let resolveTurn: ((value: unknown) => void) | undefined;
    sdk.interactionCreate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTurn = resolve;
        }),
    );
    const concurrentFirst = hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    const concurrentSecond = hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    await vi.waitFor(() => expect(sdk.interactionCreate).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    resolveTurn?.(interactionTurn({ id: "int_shared", tokens: 45 }));

    const [concurrentAResponse, concurrentBResponse] = await Promise.all([
      concurrentFirst,
      concurrentSecond,
    ]);
    const concurrentA = await readJson(concurrentAResponse);
    const concurrentB = await readJson(concurrentBResponse);
    expect(sdk.interactionCreate).toHaveBeenCalledTimes(1);
    expect(
      [
        (concurrentA.telemetry as { cacheStatus: string }).cacheStatus,
        (concurrentB.telemetry as { cacheStatus: string }).cacheStatus,
      ].sort(),
    ).toEqual(["miss", "shared"]);
    const ids = [
      (concurrentA.telemetry as { interactionId: string | null }).interactionId,
      (concurrentB.telemetry as { interactionId: string | null }).interactionId,
    ];
    expect(ids.filter((id) => id === "int_shared")).toHaveLength(1);
    expect(ids.filter((id) => id === null)).toHaveLength(1);
    expect(concurrentA.data).toEqual(concurrentB.data);
    const concurrentTelemetry = [concurrentA.telemetry, concurrentB.telemetry] as Array<
      { cacheStatus: string; attempts?: AttemptTelemetry[]; thoughtTokens?: number | null }
    >;
    const missTelemetry = concurrentTelemetry.find((entry) => entry.cacheStatus === "miss");
    const sharedTelemetry = concurrentTelemetry.find((entry) => entry.cacheStatus === "shared");
    expect(missTelemetry?.attempts).toEqual([
      expect.objectContaining({ modelId: "gemini-4-hydrogen", outcome: "success" }),
    ]);
    expect(missTelemetry?.thoughtTokens).toBeNull();
    expect(sharedTelemetry).not.toHaveProperty("attempts");
    expect(sharedTelemetry).not.toHaveProperty("thoughtTokens");
  });
});

describe("compile-methods route", () => {
  it("compiles methods on every live call with store:false and observed telemetry", async () => {
    sdk.interactionCreate.mockResolvedValue(interactionTurn({ id: "int_compile", tokens: 66 }));

    const body = compileBody();
    const first = await compileMethodsPost(makeRequest("/api/compile-methods", body));
    expect(first.status).toBe(200);
    const firstBody = await readJson(first);
    expect(firstBody.ok).toBe(true);
    expect(firstBody.data).toEqual(validProtocol());
    expect(firstBody.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        cacheStatus: "bypass",
        outputTokens: 66,
        interactionId: null,
      }),
    );

    const second = await compileMethodsPost(makeRequest("/api/compile-methods", body));
    expect(second.status).toBe(200);
    const secondBody = await readJson(second);
    expect(secondBody.telemetry).toEqual(
      expect.objectContaining({ cacheStatus: "bypass", interactionId: null }),
    );
    expect(sdk.interactionCreate).toHaveBeenCalledTimes(2);

    const calls = interactionCalls();
    for (const [requestBody] of calls) {
      expect(requestBody.model).toBe("gemini-4-hydrogen");
      expect(requestBody.store).toBe(false);
      expect(requestBody.previous_interaction_id).toBeUndefined();
      expect(requestBody.generation_config.thinking_level).toBe("low");
      expect(requestBody.input).toContain(
        "Preclinical methods: plate cells in fixed positions, treat groups sequentially, and compare endpoint means without randomization.",
      );
      expect(requestBody.system_instruction).toMatch(/preclinical methodology/i);
      expect(requestBody.system_instruction).toMatch(/compile faithfully/i);
      expect(requestBody.input).toContain("compilationRules");
      expect(requestBody.input).toContain("residualRisks");
      expect(requestBody.input).toContain("Do not credit controls");
      expect(requestBody.input).toContain("Do not repair");
    }
  });

  it("retries compile validation once and returns null output tokens when usage is absent", async () => {
    queuedInteraction(
      interactionTurn({ id: "int_bad", outputText: "not json" }),
      interactionTurn({ id: "int_good", tokens: null }),
    );

    const response = await compileMethodsPost(makeRequest("/api/compile-methods", compileBody()));
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemini-4-hydrogen",
        cacheStatus: "bypass",
        outputTokens: null,
        interactionId: null,
      }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1][0].input).toContain("validationFeedback");
    expect(calls.every(([requestBody]) => requestBody.model === "gemini-4-hydrogen")).toBe(true);
  });

  it("fails compile with invalid_response after one schema retry", async () => {
    queuedInteraction(
      interactionTurn({ outputText: "{broken" }),
      interactionTurn({ outputObject: { ...validProtocol(), residualRisks: "not-array" } }),
    );

    const response = await compileMethodsPost(makeRequest("/api/compile-methods", compileBody()));
    expect(response.status).toBe(502);
    const body = await readJson(response);
    expect(body).toEqual(
      expect.objectContaining({ ok: false, code: "invalid_response" }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(2);
    expect(calls.every(([requestBody]) => requestBody.model === "gemini-4-hydrogen")).toBe(true);
  });

  it("bounds hosted Gemma compile prompts to 2500 UTF-8 bytes", async () => {
    sdk.interactionCreate.mockImplementation(async (params: { model: string }) => {
      if (params.model === "gemma-4-31b-it") {
        return interactionTurn({ id: "int_gemma", tokens: 35 });
      }
      throw statusError(404, "model not found");
    });

    const longMethods = "é".repeat(12_000);
    const response = await compileMethodsPost(
      makeRequest("/api/compile-methods", compileBody(longMethods)),
    );
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.telemetry).toEqual(
      expect.objectContaining({
        modelId: "gemma-4-31b-it",
        interactionId: null,
        cacheStatus: "bypass",
        outputTokens: 35,
      }),
    );
    const calls = interactionCalls();
    expect(calls).toHaveLength(4);
    expect(calls.map(([requestBody]) => requestBody.model)).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-3.5-flash-lite",
      "gemma-4-31b-it",
    ]);
    const [gemmaBody] = calls[3];
    expect(gemmaBody.model).toBe("gemma-4-31b-it");
    expect(gemmaBody.store).toBe(false);
    expect(gemmaBody.previous_interaction_id).toBeUndefined();
    expect(gemmaBody.generation_config.thinking_level).toBeUndefined();
    expect(
      utf8ByteLength(gemmaBody.system_instruction) + utf8ByteLength(gemmaBody.input),
    ).toBeLessThanOrEqual(MAX_GEMMA_PROMPT_BYTES);
    expect(gemmaBody.input).toContain("methods: ");
    expect(gemmaBody.input).toContain("[truncated]");
    expect(gemmaBody.input).toContain("residualRisks");
    expect(gemmaBody.input).toMatch(/do not credit absent controls/i);
  });

  it("fails honestly when unconfigured without touching the SDK", async () => {
    delete process.env.GEMINI_API_KEY;

    const audit = await auditPost(makeRequest("/api/audit-integrity", presetBody(0)));
    expect(audit.status).toBe(503);
    expect(await readJson(audit)).toEqual(
      expect.objectContaining({ ok: false, code: "unconfigured" }),
    );

    const harden = await hardenPost(makeRequest("/api/harden-protocol", hardenBody()));
    expect(harden.status).toBe(503);
    expect(await readJson(harden)).toEqual(
      expect.objectContaining({ ok: false, code: "unconfigured" }),
    );

    const compile = await compileMethodsPost(makeRequest("/api/compile-methods", compileBody()));
    expect(compile.status).toBe(503);
    expect(await readJson(compile)).toEqual(
      expect.objectContaining({ ok: false, code: "unconfigured" }),
    );

    const alias = await compileMethodsPost(makeRequest("/api/compile-methods", compileBody()));
    expect(alias.status).toBe(503);
    expect(await readJson(alias)).toEqual(
      expect.objectContaining({ ok: false, code: "unconfigured" }),
    );

    expect(sdk.decisionCreate).not.toHaveBeenCalled();
    expect(sdk.interactionCreate).not.toHaveBeenCalled();
    expect(sdk.constructorSpy).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies, invalid JSON, and strict-schema violations before the SDK", async () => {
    const oversizedBody = JSON.stringify({ methodsText: "a".repeat(MAX_BODY_BYTES + 1024) });
    const oversized = await compileMethodsPost(
      new Request("http://localhost/api/compile-methods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: oversizedBody,
      }),
    );
    expect(oversized.status).toBe(413);
    expect(await readJson(oversized)).toEqual(
      expect.objectContaining({ ok: false, code: "unsupported_input" }),
    );

    const invalidJson = await auditPost(
      new Request("http://localhost/api/audit-integrity", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(invalidJson.status).toBe(400);
    expect(await readJson(invalidJson)).toEqual(
      expect.objectContaining({ ok: false, code: "invalid_request" }),
    );

    const strictViolation = await compileMethodsPost(
      makeRequest("/api/compile-methods", { ...compileBody(), extra: true }),
    );
    expect(strictViolation.status).toBe(400);
    expect(await readJson(strictViolation)).toEqual(
      expect.objectContaining({ ok: false, code: "invalid_request" }),
    );

    const shortMethods = await compileMethodsPost(
      makeRequest("/api/compile-methods", { methodsText: "too short" }),
    );
    expect(shortMethods.status).toBe(400);
    expect(sdk.decisionCreate).not.toHaveBeenCalled();
    expect(sdk.interactionCreate).not.toHaveBeenCalled();
  });
});
