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
| 13 | Unit and integration tests | Verified | 48 Vitest tests across four files. SDK doubles are confined to tests. |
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

## Production load

Each mode used 20 concurrent HTTP first visits and two waves of 20 concurrent preset audits. Times are per request and reflect this machine and mix.

| Operating mode | Root p50 / p95 | First audit p50 / p95 | Warm audit p50 / p95 | HTTP results |
| --- | ---: | ---: | ---: | --- |
| Live Decision 2 with preset cache | 141 / 146 ms | 577 / 579 ms | 69 / 70 ms | 61 × 200. 1 miss, 19 shared, 20 hits. |
| Unconfigured deterministic fallback | 137 / 141 ms | 106 / 107 ms | 60 / 60 ms | 21 × 200. 40 intentional AI-unavailable responses (503). |

Both runs had 0% HTTP 429 and 0% HTTP 500. The live run measured repeated preset audit traffic. Unique concurrent reasoning workloads and distributed deployment throughput remain unmeasured.

## Known boundaries

- A certificate records scenario-specific estimates and methodological AI judgments. Real experimental validity requires empirical evidence.
- The simulator covers one two-group endpoint. Preset issues such as survivorship and replicate nesting are addressed by the protocol audit. The heatmap shows the first physical plate.
- Cache and continuation bindings are process-local. A different server instance starts with full contextual input. Hosted Gemma runs statelessly.
- Browser QA includes desktop Chromium and a narrow viewport. ARTEMIS diagnostics found no Android device or installed emulator.
- Deployment and hosted smoke checks are pending authorization.
