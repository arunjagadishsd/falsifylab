import { presets } from "../src/lib/presets.ts";

const baseUrl = new URL(process.env.FALSIFYLAB_URL || "http://localhost:3000");
const sessions = 20;
const preset = presets[0];
const auditBody = JSON.stringify({
  presetId: preset.id,
  params: preset.params,
  protocolSteps: preset.protocolSteps,
});
const records = [];

async function request(path, phase, options) {
  const started = performance.now();
  const response = await fetch(new URL(path, baseUrl), {
    ...options,
    signal: AbortSignal.timeout(55000),
    headers: { Origin: baseUrl.origin, ...options?.headers },
  });
  const body = path.startsWith("/api/") ? await response.json() : await response.text();
  records.push({
    phase, path, status: response.status,
    ms: performance.now() - started,
    cache: body?.ok === true ? body.telemetry?.cacheStatus : null,
    observedModel: body?.ok === true ? body.telemetry?.modelId : null,
  });
  return { status: response.status, body };
}

const count = (values) => Object.fromEntries([...new Set(values)].sort().map(
  (value) => [value, values.filter((candidate) => candidate === value).length],
));

function latency(values) {
  const sorted = values.map((value) => value.ms).sort((a, b) => a - b);
  const percentile = (p) => Math.round(sorted[Math.ceil(p * sorted.length) - 1]);
  return { requests: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
}

const audit = (phase) => request("/api/audit-integrity", phase, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: auditBody,
});

try {
  const health = await request("/api/health", "preflight");
  if (health.status !== 200 || typeof health.body?.configured !== "boolean") {
    throw new Error("Expected the running FalsifyLab server to return a configuration boolean.");
  }

  const started = performance.now();
  const arrivals = await Promise.all(Array.from({ length: sessions }, () => request("/", "load")));
  const first = await Promise.all(Array.from({ length: sessions }, () => audit("first-wave")));
  const warm = await Promise.all(Array.from({ length: sessions }, () => audit("warm-wave")));
  const auditCalls = records.filter((record) => record.path === "/api/audit-integrity");
  const modelIds = [...new Set(auditCalls.flatMap((record) => record.observedModel ?? []))];
  const mode = !health.body.configured ? "unconfigured deterministic fallback"
    : !modelIds.length ? "configured deterministic fallback"
      : auditCalls.some((record) => record.cache === "miss" || record.cache === "bypass")
        ? "live Gemini with preset cache" : "configured preset cache";
  const status429 = records.filter((record) => record.status === 429).length;
  const status500 = records.filter((record) => record.status === 500).length;
  const served = first.concat(warm).filter((entry) => entry.status === 200 && entry.body?.ok === true).length;
  const wellFormedFallback = (entry) => entry.body?.ok === false
    && ["unconfigured", "unavailable"].includes(entry.body.code);
  const brokenAudit = first.concat(warm).some((entry) => {
    const live = entry.status === 200 && entry.body?.ok === true
      && entry.body.data?.gates?.length === 35 && typeof entry.body.telemetry?.modelId === "string";
    return !live && !wellFormedFallback(entry);
  });

  console.log(JSON.stringify({
    origin: baseUrl.origin, concurrentJudgeSessions: sessions, mode, observedModelIds: modelIds,
    elapsedMs: Math.round(performance.now() - started),
    root: latency(records.filter((record) => record.path === "/")),
    firstAudit: latency(auditCalls.filter((record) => record.phase === "first-wave")),
    warmAudit: latency(auditCalls.filter((record) => record.phase === "warm-wave")),
    cache: count(auditCalls.map((record) => record.cache ?? "unavailable")),
    statusCounts: count(records.map((record) => record.status)),
    http429Rate: status429 / records.length,
    http500Rate: status500 / records.length,
    successfulAudits: served,
  }, null, 2));
  if (status429 || status500 || brokenAudit || arrivals.some((entry) => entry.status !== 200 || !entry.body.includes("FalsifyLab"))) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "The load test failed.");
  process.exitCode = 1;
}
