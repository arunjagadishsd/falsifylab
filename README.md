# FalsifyLab

**Live Demo (no login required):** https://falsifylab.arunjagadishsd-843.workers.dev

FalsifyLab is a zero-login workbench for stress-testing preclinical experimental designs. Explore how edge drift, batch allocation, pipetting, and sample size change the probability of detection and false positives. A methodological audit evaluates what the protocol documents. The simulation estimates what happens under the workbench's assumptions.

## Deploy on Cloudflare Workers (`vinext`)

```powershell
npm run build:vinext
npm run deploy:vinext
npx cf workers secrets update GEMINI_API_KEY --worker falsifylab --type secret_text --text <YOUR_KEY>
```

## Run locally

Use Node.js 26 and npm from Windows PowerShell. The simulator works immediately with any key configuration.

```powershell
npm ci
if (-not (Test-Path -LiteralPath '.env')) { Copy-Item -LiteralPath '.env.example' -Destination '.env' }
npm run dev
```

Open **http://localhost:3000**. To enable AI workflows, set `GEMINI_API_KEY` in the private `.env` and restart the server. `GET /api/health` reports whether the key is configured. Keep the key in the server environment.

1. Start with the cell-viability plate, then change drift or allocation and compare Power and Type-I error.
2. Select a causal node to find the associated protocol steps and integrity gates.
3. Try the PCR or yeast presets, or compile your own Methods text by pasting it or uploading a `.txt` or `.md` file.
4. Auto-Harden rechecks each AI proposal against a new simulation and an integrity audit. Export the JSON certificate or print the before/after comparison.

Custom Methods and hardening send the submitted descriptions to the Gemini API. The certificate includes the protocol text and recorded evidence.

## Architecture

```mermaid
flowchart LR
  U[Protocol workbench] -->|Validated scenario| W[Browser Web Worker]
  W -->|Power, Type-I error, seed, plate, sampling error| U
  U -->|Protocol text and scientific context| R[Next.js server routes]
  R -->|Identical untouched preset audits| C[In-memory LRU and in-flight sharing]
  R -->|Documented methods| D[Gemini Decision 2]
  R -->|Methods compilation or protocol repair| G[Gemini Interactions]
  D -->|35 gate judgments| R
  G -->|Validated protocol proposal| R
  R -->|Structured evidence and observed telemetry| U
  U -->|Before and after evidence| E[JSON certificate and print view]
```

## Gemini runtime

- `POST /api/audit-integrity` uses the Decisions API and `gemini-decision-2` to evaluate 35 gates for randomization, power, controls, confounders, and data hygiene.
- `POST /api/compile-methods` turns Methods prose into a bounded simulation spec and a structured protocol. `POST /api/harden-protocol` proposes methodological revisions in the same response shape. Both use server-side `@google/genai` at the `v1beta` endpoint.
- Reasoning starts with low-thinking `gemini-4-hydrogen`. Hardening prefers the previous model when a browser-bound continuation is available. Eligible fallback models are `gemini-helium`, `gemini-3.5-flash-lite`, `gemma-4-31b-it`, and `gemma-4-26b-a4b-it`. Hosted Gemma is stateless.
- The browser checks each proposal with another 10,000-trial simulation and requests a fresh audit. A design meets the workbench thresholds at Power ≥80%, Type-I ≤5%, and integrity pass rate ≥90%. The loop stops at three proposals or an interrupted verification. Effect size and stress assumptions stay fixed across the comparison. Alpha can become stricter.
- The audit cache is local to each server process. Model, latency, token counts, cache state, and interaction IDs come from observed responses. Unavailable measurements remain blank or null.

Official references [Decisions API](https://aistudio.google.com/docs/decisions-api) and [Interactions API](https://aistudio.google.com/docs/interactions-overview).

## What the simulator measures

Each scenario draws a layout, well noise, and a pair of shared processing-batch offsets. The same draw is tested under a zero-effect null and an alternative with the configured true effect. The engine uses a two-sided Welch test with Welch–Satterthwaite degrees of freedom. The H0 and H1 rejection fractions estimate Type-I error and Power, respectively.

- Normalized response has baseline 1 and baseline assay standard deviation 0.15. Cohen's `d` multiplies that baseline deviation. Pipetting adds independent Gaussian noise whose standard deviation is the chosen percentage of baseline. Shared batch offset standard deviation is half the pipetting standard deviation.
- Edge drift is a reduction on perimeter wells as a percentage of baseline. The fixed design places treatments on edges first. Randomized allocation balances edge exposure in expectation. Batch blocking gives both groups the same proportions of the two processing batches.
- The 8×12 heatmap shows the first plate from the first simulated scenario. More plates are allocated when the design exceeds the available wells. Each plate holds 96 wells, or 60 eligible interior wells when edges are excluded.
- The 10,000 trials give a Monte Carlo standard error of `sqrt(p * (1 - p) / 10000)` per estimate. The UI also shows a 95% Wilson interval, including at the zero and one boundaries.
- The simulator models one two-group endpoint at a time. Multiplicity corrections have no additional effect on a single contrast. The audit addresses design features such as survivorship, nesting, and stopping rules through the documented Methods.

The certificate records a simulated scenario and methodological judgments. The results depend on the assumptions and reported protocol.

## Verification commands

```powershell
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
node --env-file=.env scripts/probe-gemini.mjs
```

For the concurrent-user test, start the built server in one PowerShell terminal and leave it running.

```powershell
npm run start -- --hostname 127.0.0.1 --port 3000
```

Run the concurrent-user check in another PowerShell terminal.

```powershell
npm run test:load
```

Set `$env:FALSIFYLAB_URL = 'http://127.0.0.1:3000'` to target a different running origin. The test sends 20 concurrent first visits and two concurrent waves of identical preset audits. It reports observed cache behavior and HTTP statuses separately from model availability. A load run represents the tested request mix and process.

With the configured production server running, use these commands to verify the live browser flow and scan the built files for the exact configured key.

```powershell
node scripts/probe-live-workbench.mjs
node --env-file=.env scripts/check-credentials.mjs
```

To exercise the unconfigured fallback against the same production build, start a separate process with the empty template as its environment.

```powershell
node --env-file=.env.example node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3002
```

In the load-test terminal, set `$env:FALSIFYLAB_URL = 'http://127.0.0.1:3002'` and run `npm run test:load`.

## Optional Vercel deployment

The live deployment runs on Cloudflare Workers (`vinext`) at https://falsifylab.arunjagadishsd-843.workers.dev. Vercel is supported as an optional alternative deployment target:

1. Import the repository into a Vercel project using the Next.js preset and Node.js 26.x.
2. Add the private `GEMINI_API_KEY` under Environment Variables for the intended deployment environments.
3. Deploy the approved revision from the dashboard, or link the local project with `npx vercel@latest link` and deploy with `npx vercel@latest deploy`. Vercel treats a new project's first deployment as production. For a project with an existing production deployment, `npx vercel@latest deploy --prod` promotes an approved change through a new production build.
4. Check the root workbench in an incognito session, confirm the health response, and repeat the load test with `FALSIFYLAB_URL` set to the deployed origin.

See [Vercel deployment commands](https://vercel.com/docs/projects/deploy-from-cli), [environment variable settings](https://vercel.com/docs/environment-variables), and [Node.js runtimes](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

## Verified and pending

See the verification report for the original and optimized live hardening runs, the gate-by-gate diagnosis, and the current regression results.

The live production preset-cache run coalesced 20 first requests into one Decision 2 call. The workbench is live on Cloudflare Workers (`vinext`) at https://falsifylab.arunjagadishsd-843.workers.dev; distributed cache performance and live throughput for unique concurrent reasoning requests remain unmeasured (the in-memory LRU cache is single-instance/process-local).

## Dependencies

FalsifyLab's application code is original. Next.js (MIT), React (MIT), TypeScript (Apache-2.0), Tailwind CSS (MIT), Lucide (ISC), Zod (MIT), and the Google GenAI SDK (Apache-2.0) supply the application framework, UI primitives, schemas, and API transport. ESLint (MIT), Vitest (MIT), and Playwright (Apache-2.0) support verification. See `package-lock.json` for exact versions and transitive packages. Gemini is a hosted third-party API. The live deployment runs on Cloudflare Workers (via `vinext`); Vercel is supported as an optional alternative target.

See [Acceptance verification](VERIFICATION.md) for check results.
