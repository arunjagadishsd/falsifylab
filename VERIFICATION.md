# Acceptance verification

**17 of 17 acceptance items verified locally** on Windows using Node.js 26.3.0 and npm 11.16.0. Production browser tests use headless Chromium. The live API and load checks use the configured project key in the server process.

| # | Acceptance criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Deterministic simulation | Verified | Exact repeated results and canonical equivalent inputs covered by Vitest. |
| 2 | Calibrated Monte Carlo | Verified | 10,000 paired Welch scenarios. Calibration and preset outcomes below. |
| 3 | Validation and boundaries | Verified | Shared Zod bounds, N = 2/96, extreme drift and alpha, NaN, infinities, and out-of-range inputs. |
| 4 | Three experimental presets | Verified | Each preset supplies valid parameters and distinct documented flaws. All three run deterministically. |
| 5 | Interactive workbench | Verified | Playwright checked initial load, all three presets, both live metrics, the 96-well heatmap, keyboard DAG selection, linked protocol and gates, and a 390 px viewport. |
| 6 | Methods and export | Verified | Playwright exercised paste and Markdown upload, parameter clamping, a downloaded certificate with real worker results, and printable baseline/final text. Live Chromium compiled Methods through Helium. |
| 7 | Closed-loop hardening | Verified | Unit and browser tests check threshold stop, three-turn cap, continuation inputs, real re-simulation, and re-audits. The live browser completed three proposals, ran 10,000 trials after each, and requested a 35-gate audit after each. |
| 8 | Real server-only routes | Verified | Production lists the three POST routes and health. A live audit returned all 35 gates and reported zero output tokens. Keyed and unkeyed health returned a single configuration boolean. |
| 9 | SDK and approved models | Verified | SDK 3.12.0 declarations and live metadata for all six IDs. Actual Decision and structured reasoning calls succeeded. |
| 10 | Structured validation and retry | Verified | Strict Zod, invalid JSON and malformed shape cases, and precisely one corrective retry exercised with mocked SDK responses. Live structured calls completed with the simplified provider schema. |
| 11 | Quota and failure handling | Verified | Mocked 429/503 retries and tier order, prompt caps, malformed results, and graceful exhaustion. Real load confirmed in-flight sharing and warm cache hits. Chromium ran the simulator without a key. |
| 12 | Security and honest telemetry | Verified | Server-only marker, private env ignore rules, exact key scan of tracked files plus built server and browser artifacts, browser-bound continuation tests, and zero-output-token versus missing telemetry checks. |
| 13 | Unit and integration tests | Verified | 88 Vitest tests across 8 files. SDK doubles are confined to tests. |
| 14 | Playwright E2E | Verified | Four production-bundle Chromium tests passed. Browser checks detected zero uncaught page or console errors. |
| 15 | Twenty concurrent judge sessions | Verified | Production load passed in both live preset-cache and unconfigured modes, with zero HTTP 429 or 500 responses. |
| 16 | Production checks | Verified | `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`, and `npm run test:load` passed. |
| 17 | Documentation | Verified | README covers local setup, architecture, exact models, dependencies, test commands, deployment procedure, and remaining limits. |

## Statistical calibration

| Scenario | Power | Type-I error | Power MC SE | Type-I MC SE |
| --- | ---: | ---: | ---: | ---: |
| Fixed cell-viability preset, N = 4 per group | 7.70% | 21.85% | 0.267 pp | 0.413 pp |
| Zero confounders, randomized and blocked, N = 41, alpha = 5% | 94.51% | 5.02% | 0.228 pp | 0.219 pp |
| Blocked and randomized, N = 48, edges excluded, baseline stress | 89.08% | 4.82% | 0.312 pp | 0.214 pp |

The independent analytical reference for the zero-confounder case gives 94.72% power. Its difference from the empirical estimate is 0.21 percentage points. Monte Carlo standard errors measure uncertainty from the finite trials for a fixed scenario.

## Live API capability probe

`node --env-file=.env scripts/probe-gemini.mjs` returned matching model metadata for all six approved IDs. The Decision 2 probe returned a `noul` answer with 0 output tokens. The five reasoning tiers each returned a valid JSON object with the Interactions API. A second Helium interaction accepted the first turn's `previous_interaction_id`. Hosted Gemma calls used `store: false`.

## Live browser verification

The live Chromium run started with 35 Decision 2 gate answers and 0 output tokens. Auto-Harden used `gemini-4-hydrogen` for the observed successful calls. Turns 2 and 3 carried the prior interaction ID. All three proposals were simulated in the Web Worker and re-audited.

| Turn | Power | Type-I error | Integrity | Observed harden latency |
| --- | ---: | ---: | ---: | ---: |
| 1 | 73.64% | 4.75% | 22/35 | 45,464 ms |
| 2 | 85.98% | 4.76% | 27/35 | 47,615 ms |
| 3 | 85.98% | 4.76% | 27/35 | 49,753 ms |

The loop stopped at the three-turn cap with integrity below 90%. The same simulation inputs in turns 2 and 3 produced the same seed and estimates. The certificate recorded the actual outcomes. A Methods compile used `gemini-helium`, preserved 12 replicates per group, and reported 865 output tokens in an observed 15,310 ms server request.

The first wire schema exceeded the provider's constraint limit. The app now sends a simpler provider schema and validates the full result with Zod. The Gemini reasoning budget now allows room for thought tokens and structured output within the server deadline.

## Hardening optimization diagnosis

The historical run at `bf891c5` ended at 27/35 and retained only aggregate gate totals in this report. The exact eight gate IDs from that run cannot be recovered from its recorded output. A fresh Chromium run against the original build produced the following gate-level baseline.

| Turn | Power | Type-I error | Integrity | Observed harden latency | Model |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 | 59.73% | 4.74% | 22/35 | 40.55 s | Hydrogen |
| 2 | 89.87% | 4.43% | 21/35 | 24.31 s | Helium |
| 3 | 89.87% | 4.43% | 25/35 | 43.28 s | Hydrogen |

The original-build replay took 110.54 seconds overall including browser interaction and verification. The median hardening API request took 40.55 seconds. It started at 3/35. The final failures were `power_calculation_present`, `effect_size_justified`, `attrition_margin_included`, `statistical_power_adequacy`, `positive_control_present`, `vehicle_control_matched`, `reagent_catalog_listed`, `stopping_rule_prespecified`, `missing_data_rule_stated`, and `replicate_nesting_respected`.

All five protocol steps changed every turn. Turns 2 and 3 used identical simulation inputs and seed 916706050, which explains the repeated statistical estimates. The original loop accepted revisions that removed safeguards, sent gate IDs and short labels without full decision criteria, generated full protocols, and did not screen exact duplicate designs. The original hardening cascade restarted at Helium on each turn even when the browser had a valid Hydrogen continuation. It requested high thinking and allowed 25 seconds per model attempt. Baseline attempt and thought-token telemetry was unavailable.

An independent capability probe sent the same minimal structured JSON request with low thinking to the three approved stored-interaction models. Each accepted it. The single-request times were 0.80 s for Flash Lite, 1.58 s for Helium, and 2.49 s for Hydrogen. These are capability checks on a minimal response. Full protocol quality and latency are assessed separately.

## Original production load

Each mode used 20 concurrent HTTP first visits and two waves of 20 concurrent preset audits. Times are per request and reflect this machine and mix.

| Operating mode | Root p50 / p95 | First audit p50 / p95 | Warm audit p50 / p95 | HTTP results |
| --- | ---: | ---: | ---: | --- |
| Live Decision 2 with preset cache | 141 / 146 ms | 577 / 579 ms | 69 / 70 ms | 61 × 200. 1 miss, 19 shared, 20 hits. |
| Unconfigured deterministic fallback | 137 / 141 ms | 106 / 107 ms | 60 / 60 ms | 21 × 200. 40 intentional AI-unavailable responses (503). |

Both runs had 0% HTTP 429 and 0% HTTP 500. The live run measured repeated preset audit traffic. Unique concurrent reasoning workloads and distributed deployment throughput remain unmeasured.

## Optimized live benchmark

One live production probe (`node scripts/probe-live-workbench.mjs`) was run against the optimized build (`npm run build` then `npm run start`) on `http://127.0.0.1:3000`. Sample count: n = 1 hardening run (3 completed turns) and 1 load-test run (20 concurrent sessions). The probe exited 0. The initial audit used `gemini-decision-2` with 35 gates, 0 output tokens, and 3/35 passing (32 failing gate IDs). Every hardening turn used `gemini-4-hydrogen`, carried a continuation interaction ID on turns 2 and 3 (`continuationRequests`: false, true, true), and recorded one successful model attempt with no retries or fallback events.

| Metric | Original | Optimized | Improvement |
| --- | ---: | ---: | --- |
| Power | 85.98% | 10.21% | Regression: -75.77 pp (target >= 80% not met) |
| Type-I error | 4.76% | 3.59% | Improved: -1.17 pp (target <= 5% met) |
| Integrity | 27/35 (77.1%) | 30/35 (85.7%) | +3 gates (target >= 32/35 not met) |
| Hardening latency | ~48 s/turn | Median 10.43 s/turn (11.00 s, 9.34 s, 10.43 s) | ~78% lower (target median < 20 s met) |
| Turns required | 3 | 3 | Unchanged; loop still reached the three-turn cap |
| Total hardening time | ~143 s | 32.25 s (32,249 ms) | ~77% lower |

| Turn | Model | Harden latency | Output tokens | Thought tokens | Attempts | Applied / duplicate | Power | Type-I error | Integrity | Failing gates |
| --- | --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | Hydrogen | 11,000 ms | 1,273 | 1,250 | 1 success | false / false | 10.21% | 3.59% | 26/35 | 9 |
| 2 | Hydrogen | 9,339 ms | 1,252 | 335 | 1 success | true / false | 10.21% | 3.59% | 30/35 | 5 |
| 3 | Hydrogen | 10,433 ms | 881 | 954 | 1 success | false / false | 10.21% | 3.59% | 29/35 | 6 |

The hardening status was `limit` with the message "Three turns completed. At least one threshold remains unmet." All three turns re-simulated with 10,000 trials and seed 1944016867, so the statistical estimates were identical. Turn 1 changed all five protocol steps; turn 2 changed all five and was applied; turn 3 changed `layout` and `analysis` and was not applied (its integrity was 29/35 versus 30/35). The Methods compile probe used `gemini-4-hydrogen` in 5,322 ms with 456 output tokens and preserved 12 replicates per group; browser errors were 0.

### Remaining failing gates (final 30/35)

| Gate ID | Criterion still unmet in the final audit |
| --- | --- |
| `allocation_concealed` | Allocation concealment until assignment is not described; the gate fails when allocation is open, predictable, or unmentioned. |
| `power_calculation_present` | The final protocol still lacks an explicit a priori power or sample-size calculation. |
| `effect_size_justified` | The assumed effect size still lacks a stated prior-data or pilot justification. |
| `statistical_power_adequacy` | The planned design does not supply an adequate power estimate; the simulated worker power was 10.21%, well below the 80% threshold. |
| `missing_data_rule_stated` | A prespecified rule for missing or excluded observations is still not stated. |

### Optimized production load

`npm run test:load` was run immediately after the live probe against the same production server. Mode: `configured preset cache` (the preset cache was already warm from the preceding probe); observed model: `gemini-decision-2`; 20 concurrent judge sessions; elapsed 291 ms.

| Phase | Requests | p50 | p95 |
| --- | ---: | ---: | ---: |
| Root `/` | 20 | 112 ms | 116 ms |
| First audit wave | 20 | 78 ms | 79 ms |
| Warm audit wave | 20 | 73 ms | 73 ms |

Cache: 40 hits, 0 misses. Status counts: 61 x 200. HTTP 429 rate: 0; HTTP 500 rate: 0; 40 successful audits. This run measured warm-cache preset traffic only; it did not exercise concurrent live reasoning or cold-cache behavior.

## Power recovery and gate-repair verification

The optimized `b3dec01` run failed power because the model enabled randomization, batch blocking, and edge exclusion but left `replicatesPerGroup` at 4; the worker-simulated prospective plan (48 replicates per group) existed in `protocol-loop.ts`, but `workbench-runtime.ts` did not pass the `plan` dependency, so the live prompt never received that concrete benchmark or an explicit low-power sample-size directive. Gate repair also lacked concrete wording for allocation concealment, an a priori calculation matching the planned sample size, an honest effect-size basis, and missing/excluded-data handling, and the model sometimes dropped protected clauses when rewriting a stage.

The fix adds explicit low-power prompt guidance reporting current `replicatesPerGroup` and empirical power and directing a substantial increase within 2–96 while keeping randomization, batch blocking, and edge exclusion enabled; wires the worker plan into the hardening loop; adds concise gate-specific repair guidance without inventing citations, pilot data, or records; and instructs the model to preserve passing-gate clauses when editing a step. Regression guards, duplicate detection, and the three-turn cap are unchanged.

One live production probe (`node scripts/probe-live-workbench.mjs`) was run against the rebuilt production server on `http://127.0.0.1:3000` (the probe exited 0). The initial audit used `gemini-decision-2` with 35 gates, 0 output tokens, and 3/35 passing. Every hardening turn used `gemini-4-hydrogen`; turns 2 and 3 carried continuation IDs (`continuationRequests`: false, true, true), with one successful model attempt per turn and no retries.

| Metric | Previous optimized (`b3dec01`) | New run | Target / result |
| --- | ---: | ---: | --- |
| Power | 10.21% | 89.87% | >= 80% met |
| Type-I error | 3.59% | 4.43% | <= 5% met |
| Integrity | 30/35 (85.7%) | 32/35 (91.4%) | >= 32/35 met |
| Hardening latency | Median 10.43 s/turn | Median 9.74 s/turn (10.85 s, 6.98 s, 9.74 s) | < 20 s met |
| Turns required | 3 (limit) | 3 (verified) | <= 3 met |
| Total hardening time | 32.25 s (32,249 ms) | 29.14 s (29,143 ms) | Recorded |
| Loop status | `limit` | `verified` | All three thresholds met |

| Turn | Model | Harden latency | Output tokens | Thought tokens | Attempts | Applied / duplicate | Power | Type-I error | Integrity | Failing gates |
| --- | --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | Hydrogen | 10,847 ms | 1,301 | 1,649 | 1 success | false / false | 89.87% | 4.43% | 28/35 | 7 |
| 2 | Hydrogen | 6,981 ms | 563 | 374 | 1 success | true / false | 89.87% | 4.43% | 9/35 | 26 |
| 3 | Hydrogen | 9,743 ms | 1,234 | 878 | 1 success | true / false | 89.87% | 4.43% | 32/35 | 3 |

All three turns re-simulated with 10,000 trials and seed 916706050. Turn 1 was rejected by the protected-gate regression guard; turn 2 was accepted, and turn 3 raised integrity to 32/35 while keeping the verified statistical settings. The loop stopped with `verified`: "This design meets all three modeled thresholds." The Methods compile probe used `gemini-4-hydrogen` in 5,436 ms with 698 output tokens and preserved 12 replicates per group; browser errors were 0.

### Remaining failing gates (final 32/35)

| Gate ID | Criterion still unmet in the final audit |
| --- | --- |
| `power_calculation_present` | The final protocol still lacks an explicitly formatted a priori power/sample-size calculation, even though the modeled design is powered. |
| `effect_size_justified` | The assumed effect size is labeled as a modeling assumption without external prior-data or pilot justification, which the protocol does not fabricate. |
| `replicates_type_distinguished` | The final protocol still does not explicitly distinguish technical from biological replicates. |

### Deployment readiness

Targets met in this live run: all three modeled thresholds (Power 89.87% >= 80%, Type-I error 4.43% <= 5%, Integrity 32/35 >= 32/35), median hardening latency 9.74 s < 20 s, clean lint/Vitest/build/Playwright checks, and zero browser errors. This is a single live probe (`n = 1`) against one preset (cell-viability); three gates still fail, the result sits exactly at the 32/35 integrity floor, hardening still uses all three turns, and concurrent live reasoning workloads and the other two presets were not benchmarked in this run. The build is suitable for a judged demo with these limits, but it is not ready for unrestricted public deployment as a validated preclinical tool until repeated live runs reliably exceed the integrity and power thresholds across presets and concurrent reasoning traffic.

## Live Cloudflare Workers smoke audit

A read-only headless Playwright Chromium audit (`1440×900` desktop + `390×844` mobile) verified the live deployment at `https://falsifylab.arunjagadishsd-843.workers.dev` with `0` console errors, `0` uncaught page errors, and `0` HTTP 4xx/5xx responses.

- **Health & cold load:** `GET /api/health` returned `200 {"configured":true}` with no secret exposure; the workbench opened with zero login or paywall.
- **Presets, controls & DAG:** All 3 presets (*Cell viability*, *PCR amplification*, *Yeast growth curve*), stress sliders/toggles, 8×12 plate heatmap updates, and click + keyboard (`Enter`/`Space`) Causal DAG navigation updated linked protocol steps and gates.
- **Decisions API:** `POST /api/audit-integrity` returned `200` with `modelId: "gemini-decision-2"`, `outputTokens: 0`, and `144–212 ms` uncached (`0 ms` cache hit).
- **Custom Methods → Auto-Harden:** Compiled realistic unblinded two-group Methods prose (`n=6`, `d=0.85`, drift `15%`, pipetting `12%`, `gemini-4-hydrogen`, `7,735 ms`, `1,128` output tokens). Baseline: Power `10.88%`, Type-I `25.89%`, Integrity `4/35 (11.43%)`. Turn 1 of 3 (`gemini-4-hydrogen`, `14,104 ms`, `1,696` output / `2,152` thought tokens; `gemini-decision-2` re-audit `150 ms`, `0` output tokens) converged to `verified` (`modeled-thresholds-met`): Power `83.70%`, Type-I `4.70%` (borderline 95% CI `4.30–5.13%`), Integrity `33/35 (94.29%)`, `n=42/group`, 2 plates.
- **Exports & responsive:** JSON certificate (`falsifylab-custom-hardened-certificate.json`, `106,685` bytes, `consistencyIssues: []`), print comparison view, and `390×844` mobile layout (`scrollWidth: 390`, `0 px` horizontal overflow) all passed.

## Known boundaries

- A certificate records scenario-specific estimates and methodological AI judgments. Real experimental validity requires empirical evidence.
- The simulator covers one two-group endpoint. Preset issues such as survivorship and replicate nesting are addressed by the protocol audit. The heatmap shows the first physical plate.
- Cache and continuation bindings are process-local. A different server instance starts with full contextual input. Hosted Gemma runs statelessly.
- Browser QA includes desktop Chromium and a narrow viewport. ARTEMIS diagnostics found no Android device or installed emulator.
- Live deployment runs on Cloudflare Workers (`vinext`) at https://falsifylab.arunjagadishsd-843.workers.dev. Distributed cache performance and unique concurrent reasoning throughput remain unmeasured.
