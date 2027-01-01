# Development status

| Phase | Status | Evidence |
| --- | --- | --- |
| 0. Preflight | Complete | Node 26.3.0, npm 11.16.0, Git 2.55.0. Private environment files ignored and scanned staged diff matched no configured key. Exact model in local OpenCode Go catalog and selected in all three T3 threads. |
| 1. Foundation | Complete | Baseline `a22bde7`, shared schemas and preset inputs, TypeScript check passed. GenAI 3.12.0 exposes Decisions, Interactions, and model metadata methods. Chromium installed. |
| 2. Core | Complete | Three T3 workers selected `opencode-go/deepseek-v4.1-flash` in isolated worktrees. Statistics, frontend and server changes reviewed and integrated. All 14 statistical tests and 30 mocked server-route tests passed. |
| 3. Integration | Complete | Browser worker, stateful loop, custom Methods, certificate and first-to-final print diff are connected. The live Decision route returned 35 answers and reported zero output tokens. The provider response schema was simplified after the live server rejected the original constraint size. The local Zod contracts stayed strict. |
| 4. Independent QA | Complete | Lint, 48 Vitest tests, the production build, four Playwright checks, and both production load modes passed. Live Chromium verified Methods compilation and three genuine hardening turns. Exact key scan found zero matches and npm audit reported zero known dependency vulnerabilities. |
| 5. Local delivery | Complete | 17 of 17 items have local verification evidence in [VERIFICATION.md](VERIFICATION.md). Production is running at http://127.0.0.1:3000. Hosted deployment remains pending authorization. |

## Dependencies and verification

Baseline → shared contracts and presets → statistics, UI, and server in parallel → statistics and server integrated into the UI → browser exploration → E2E, lint, build, unit tests, concurrent load, credential scan → report.

- Statistics verification covers deterministic inputs, an independent analytical reference, boundary tests, weak and hardened configurations.
- UI verification covers presets, sliders, paired metrics, plate, DAG, Methods file intake, status and export.
- Server verification covers the live capability probe, strict schemas, all gates, bounded cascade, in-flight sharing, and fallback.
- Integration verification checks that each proposal receives a fresh worker run and audit. The loop stops at thresholds or three turns.
- Browser verification targets desktop Chromium. ARTEMIS reported no attached device or installed Android emulator after its ADB self-heal.

## Live SDK probe

`node --env-file=.env scripts/probe-gemini.mjs` verified `gemini-decision-2` (321 ms for a one-question smoke check), `gemini-helium`, `gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemma-4-31b-it` and `gemma-4-26b-a4b-it`. Helium successfully continued a stored interaction. The two Gemma probes used `store: false` and returned no interaction IDs. Probe latency describes only these individual calls.

## Simulation calibration

| 10,000-trial case | Power | Type-I error |
| --- | --- | --- |
| Fixed preset 1, four wells per group | 7.70% | 21.85% |
| Zero confounders, 41 per group, d = 0.8, alpha = 0.05 | 94.51% (analytical 94.72%) | 5.02% |
| Randomized and blocked, 48 per group, edges excluded, same preset stress | 89.08% | 4.82% |

## Worker records

T3 recorded the exact selected `opencode-go/deepseek-v4.1-flash` model for each initial and follow-up run. Each worker used an isolated Git worktree.

- [FalsifyLab statistics engine](t3-thread://v2/3834a641-4204-4105-99e9-73c4149cd6e9/thread:delegated-task:command%3Amcp%3Ab51b076f-5368-419f-b334-4aab833c41b7%3Adelegate-task%3A1d1ab695-a0f8-4d28-a69b-2dab46ba160f) integrated in `74bd5a4` and `01d14b1`.
- [FalsifyLab scientific workbench](t3-thread://v2/3834a641-4204-4105-99e9-73c4149cd6e9/thread:delegated-task:command%3Amcp%3Ab51b076f-5368-419f-b334-4aab833c41b7%3Adelegate-task%3Aa42303f4-9180-4754-bfb2-76dc79ea8d88) integrated in `9d0dd69` and `e04bed8`.
- [FalsifyLab Gemini routes](t3-thread://v2/3834a641-4204-4105-99e9-73c4149cd6e9/thread:delegated-task:command%3Amcp%3Ab51b076f-5368-419f-b334-4aab833c41b7%3Adelegate-task%3A325e83cf-8053-4ed9-afd2-61197d8de663) integrated in `9893216` and `0bad284`.
