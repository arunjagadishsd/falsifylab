# FalsifyLab — Codex Kickoff Spec (`Build the future with the Gemini API`)

Build **FalsifyLab**, a zero-login, public web app that compiles preclinical experimental Methods prose into live **10,000-trial Monte Carlo stress tests**, ~143ms **Gemini Decision 2** integrity gates, and closed-loop **Gemini Helium** protocol hardening.

---

## 1. Hackathon Constraints & Judging Rubric
- **Event:** Build the future with the Gemini API (New Year Virtual Hackathon, Dec 31, 2026 – Jan 10, 2027).
- **Theme:** "Build something to benefit humanity."
- **Role:** Solo developer, **Next.js (App Router + TypeScript + Tailwind CSS)** deployed to **Vercel** (zero login, zero paywall, must work immediately in an incognito browser for 20 simultaneous judges).
- **Rubric (1–5 scale, tie-break order):**
  1. **Technical Execution (40% — #1 tie-breaker):** Reliable working app, real runtime Gemini API use, deterministic verification loop.
  2. **Potential Impact (25%):** Real-world usefulness (preclinical experimental reproducibility — ~$28B/year wasted in irreproducible research).
  3. **Innovation & Wow Factor (20%):** Original non-chatbox interaction visible within the first 20 seconds.
  4. **Presentation & Demo (15%):** Clear problem, instant live demo, clean README, remixability.
- **Strictly Avoid (Banned / Disqualifying):**
  - No chatbox UI, no analytics dashboard as the main feature, no basic RAG app, no Streamlit.
  - **No medical or clinical advice.** Frame strictly as *preclinical experimental reproducibility and statistical methodology* (assay design, randomization, sample size, batch drift, controls).
  - Do NOT reuse pre-existing projects; write everything cleanly inside `d:\hackathon\deepmind\falsifylab`.

---

## 2. Exact Dec 2026 Gemini API Stack (`@google/genai@latest`, v3.12+)
Use the official `@google/genai` SDK with `v1beta` API version and **server-only** Route Handlers (`process.env.GEMINI_API_KEY`).

> **Mandatory check after `npm install`:** Inspect `node_modules/@google/genai` `.d.ts` files immediately to verify exact constructor options (`apiVersion: "v1beta"` vs `httpOptions: { apiVersion: "v1beta" }`) and response field types (`response.answers`, `turn.output_text`, `turn.id`).

### Required Runtime Models
1. **`gemini-decision-2` (Decisions API — `ai.decisions.create`)**
   - Evaluates **35 atomic preclinical methodological integrity gates** (`noul` + `score`) in a single zero-output-token pass (~143ms).
   - **TPM safety:** Cap payload strictly to **≤ 800 input tokens** (compact causal DAG + protocol delta) to stay comfortably under the 50,000 Free TPM ceiling (200 RPM / 10,000 RPD free).
2. **`gemini-helium` (Interactions API — `ai.interactions.create`)**
   - Params: `store: true`, `previous_interaction_id`, `thinking_level: "high"`, structured JSON simulation spec + hardened protocol diff output.
   - Compiles custom Methods text/PDF into executable simulation specs and iteratively repairs flawed protocols in a closed loop against the deterministic Monte Carlo engine.
3. **Zero-429 Server-Side Cascade (for reasoning calls)**
   - Cascade on HTTP 429/503 with bounded jittered backoff:
     `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite` → hosted `gemma-4-31b-it` → `gemma-4-26b-a4b-it`
   - Trim prompts to **≤ 2,500 tokens** when falling back to hosted Gemma 4 models.
   - Use an in-memory LRU content-hash cache for untouched preset requests so simultaneous judges never burn duplicate quota, while live edits/custom inputs always hit the live API.

### Hard API Rules
- **NEVER use deprecated models:** `gemini-4-argon`, `gemini-2.5-flash`, `gemini-2.5-pro`.
- **NEVER rely on unbilled Search/Maps Grounding** (returns HTTP 429 on unbilled Free Tier).
- **NEVER expose `GEMINI_API_KEY` to client bundles or commit `.env*` files** (provide `.env.example` only).

### Verified `@google/genai` (v3.12+, `v1beta`) TypeScript Reference Snippets

#### Decisions API (`gemini-decision-2`)
```typescript
import { GoogleGenAI } from "@google/genai";

// Verify against node_modules/@google/genai .d.ts after install
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { apiVersion: "v1beta" },
});

const response = await ai.decisions.create({
  model: "gemini-decision-2",
  input: compactProtocolDeltaText, // Keep strictly <= 800 tokens
  questions: {
    has_randomization: {
      type: "noul",
      instructions: "Does the protocol explicitly randomize sample or well positions?",
      criteria: {
        true_description: "Explicit randomized or block-randomized assignment is specified.",
        false_description: "Layout is fixed, sequential, or unmentioned.",
      },
    },
    control_balance_choice: {
      type: "choice",
      instructions: "Which control design best describes the protocol?",
      criteria: {
        full_balanced: "Both positive and negative controls balanced across batches/plates",
        partial: "Only one control type or unbalanced across batches",
        missing: "Controls omitted or ambiguous",
      },
    },
    confounder_isolation: {
      type: "score",
      instructions: "Rate how well the protocol isolates batch, edge-effect, and operator confounders.",
      criteria: [
        "0: Major unmitigated confounders",
        "1: Partial awareness, no mitigation steps",
        "2: Mitigation present for some confounders",
        "3: Explicit blocking, randomization, and blinding across confounders",
      ],
    },
  },
});

const rand = response.answers?.["has_randomization"];
if (rand?.type === "noul") {
  // rand.noul is P(true) in [0, 1]; rand.confidence is confidence score
  console.log(rand.noul, rand.confidence);
}
const ctrl = response.answers?.["control_balance_choice"];
if (ctrl?.type === "choice") {
  console.log(ctrl.choice, ctrl.probabilities);
}
const iso = response.answers?.["confounder_isolation"];
if (iso?.type === "score") {
  console.log(iso.score, iso.confidence);
}
```

#### Multimodal Input Block Format (Optional)
```typescript
input: [
  { type: "text", text: "Evaluate this preclinical protocol figure and methods summary." },
  { type: "image", uri: "https://example.com/plate.png", mime_type: "image/png" },
  { type: "pdf", uri: "https://example.com/methods.pdf", mime_type: "application/pdf" },
]
```

#### Interactions API (`gemini-helium`, stateful `previous_interaction_id`)
```typescript
const turn1 = await ai.interactions.create({
  model: "gemini-helium",
  input: JSON.stringify({ methodsText, simFailureReport, failingGates }),
  store: true, // Enables server-side state lookup for Turn 2+
});

console.log(turn1.id, turn1.output_text);

// Closed-loop self-correction after deterministic Monte Carlo re-simulation
const turn2 = await ai.interactions.create({
  model: "gemini-helium",
  previous_interaction_id: turn1.id,
  input: JSON.stringify({
    status: "re-simulation_failed",
    newPower: 0.71,
    newType1Error: 0.08,
    remainingGates: ["power_justified", "edge_wells_excluded"],
  }),
});
```

---

## 3. Concrete Rubric Gate Groups (35 Atomic Gates) & Structured Repair Schema

### 35 Preclinical Integrity Gates (`gemini-decision-2`)
Define all 35 gates in `src/lib/integrity-gates.ts` across 5 groups:
1. **Randomization & Blinding (7 gates):** `noul` — `has_randomization`, `plate_edge_randomized`, `treatment_order_randomized`, `operator_blinded`, `analysis_blinded`, `allocation_concealed`; `score` (0–3) — `blinding_rigor_score`.
2. **Sample Size & Power (7 gates):** `noul` — `sample_size_stated`, `power_calculation_present`, `alpha_threshold_stated`, `effect_size_justified`, `replicates_type_distinguished`, `attrition_margin_included`; `score` (0–3) — `statistical_power_adequacy`.
3. **Controls & Reagents (7 gates):** `noul` — `negative_control_present`, `positive_control_present`, `vehicle_control_matched`, `reagent_catalog_listed`, `reagent_lot_authenticated`, `cell_or_strain_verified`; `score` (0–3) — `reagent_traceability_score`.
4. **Confounders & Stopping Rules (7 gates):** `noul` — `edge_wells_mitigated`, `batch_effect_blocked`, `incubator_position_rotated`, `pipetting_order_varied`, `stopping_rule_prespecified`, `outlier_criteria_prespecified`; `score` (0–3) — `confounder_isolation_score`.
5. **Data & Bias Hygiene (7 gates):** `noul` — `multiple_testing_corrected`, `missing_data_rule_stated`, `raw_data_plan_stated`, `exclusion_logging_required`, `units_normalized`, `replicate_nesting_respected`; `score` (0–3) — `reproducibility_readiness_score`.

### Structured JSON Schema Returned by `gemini-helium`
Validate with `zod` before passing to the deterministic Monte Carlo Web Worker:
```typescript
export interface HardenedProtocolResponse {
  summary: string;
  turnRationale: string;
  simulationSpec: {
    replicatesPerGroup: number;       // clamped [2, 96]
    assumedEffectSize: number;        // Cohen's d, clamped [0.1, 3.0]
    edgeEffectDriftPct: number;       // clamped [0, 60]
    pipettingVariancePct: number;     // clamped [0, 50]
    randomizedLayout: boolean;
    blockedByBatch: boolean;
    excludeEdgeWells: boolean;
    alphaThreshold: number;           // clamped [0.001, 0.1]
    multipleTestingCorrection: "none" | "bonferroni" | "bh-fdr";
  };
  plateLayout?: {
    rows: number;                     // 8 for 96-well
    cols: number;                     // 12 for 96-well
    assignments: Array<"control" | "treatment" | "positive_ctrl" | "blank" | "excluded_edge">;
  };
  protocolSteps: Array<{
    stepId: string;
    stage: "prep" | "layout" | "treatment" | "readout" | "analysis";
    action: "keep" | "modify" | "insert";
    originalText?: string;
    hardenedText: string;
    mitigatesGateIds: string[];
  }>;
  residualRisks: string[];
}
```

---

## 4. Core UX & Architecture (Zero-Chatbox Causal Protocol Workbench)
1. **Seconds 0–3 (Instant Incognito Load):**
   - Loads directly into **Preset 1: 96-Well Cell-Viability Assay** with 3 planted reproducibility flaws: unrandomized plate layout exposed to incubator edge-effect drift, underpowered `N=4`, and unauthenticated reagent step lacking lot/catalog controls.
   - Include **3 curated preclinical presets** total:
     1. *96-Well Cell-Viability Assay* (edge-effect drift + underpowered `N=4` + unauthenticated reagent)
     2. *PCR Amplification Protocol* (batch confounder + missing negative control + no blinding)
     3. *Yeast Growth-Curve Dose-Response Assay* (survivorship bias + unbalanced replicates + no stopping rule)
2. **Seconds 3–12 (Tactile Adversarial Stress Testing):**
   - Drag sliders (**Edge-Effect Drift %**, **Pipetting Variance ±%**, **Replicates N**, **Randomization toggle**).
   - Runs an instant **10,000-trial in-browser Monte Carlo engine inside a TypeScript Web Worker** (faster and lighter cold start in incognito than Pyodide!).
   - Live updates: **Statistical Power curve**, **False-Positive (Type-I) Rate**, **96-well plate spatial drift heatmap**, and **Causal Protocol DAG** with ~143ms `gemini-decision-2` pass/fail probability badges.
3. **Seconds 12–20 ("Auto-Harden Protocol" Closed Loop):**
   - One click invokes `gemini-helium` (`POST /api/harden-protocol`) over the stateful Interactions API.
   - Deterministic Web Worker re-simulates the proposed hardened protocol (randomized block plate layout, power-verified `N`, explicit blinding, reagent controls).
   - Loops automatically via `previous_interaction_id` until **Power ≥ 0.80**, **Type-I error ≤ 0.05**, and **Decision 2 integrity ≥ 0.90** (max 3 turns).
4. **Custom Mode & Export:**
   - **Paste Methods Text** mode (plus optional PDF text extraction) to compile custom experimental protocols into stress-testable specs.
   - **Export Verification Certificate** (`.json` + printable hardened protocol diff showing Interactions API turn trace, before/after Power & Type-I rates, and Decision 2 scores).
5. **Subtle Telemetry Pill:**
   - Shows active model IDs, latency, `total_output_tokens === 0` for Decision 2, and fallback status.

---

## 5. 7-Day Solo Execution Plan
- **Day 1:** Scaffold Next.js App Router + TypeScript + Tailwind in `d:\hackathon\deepmind\falsifylab`. Build deterministic TypeScript Web Worker 10,000-trial Monte Carlo simulator, 3 preclinical presets, interactive 96-well plate heatmap, Causal DAG view, and stress sliders. Verify with `npm run lint` and `npm run build`.
- **Day 2:** Wire `POST /api/audit-integrity` with `gemini-decision-2` (35 atomic gates, ≤800 input tokens, LRU preset cache). Confirm `<500ms` latency and `0` output tokens.
- **Day 3:** Wire `POST /api/harden-protocol` with `gemini-helium` Interactions API (`previous_interaction_id`, `thinking_level: "high"`), `zod` schema validation, and closed-loop Monte Carlo re-verification.
- **Day 4:** Add Paste Custom Methods mode with strict schema sanity clamping so arbitrary text never crashes the simulator.
- **Day 5:** Add Hardened Protocol diff view + downloadable Verification Certificate JSON + print view.
- **Day 6:** Implement full zero-429 cascade (`helium` → `hydrogen` → `3.5-flash-lite` → `gemma-4`), jittered backoff, and run a 20-concurrent-user synthetic load test (0% 429/500).
- **Day 7:** UI/UX polish, incognito cold-start check (<1.5s), clean README with architecture diagram, deploy to Vercel, and prepare 90-second demo video.

---

## 6. Windows Environment & Final Submission Checklist

### Windows PowerShell 5.1 Rules
- Shell is **Windows PowerShell 5.1** (NOT bash, NOT PowerShell 7+).
- Do NOT use `&&` or `||` command chaining — use `;` and check `$LASTEXITCODE`.
- Do NOT use POSIX utilities (`rm -rf`, `grep`, `head`, `tail`) — use PowerShell cmdlets (`Remove-Item`, `Select-String`, `Get-Content`).

### 8-Point Hackathon Submission Checklist
1. **Incognito live URL check:** Open live Vercel URL, public GitHub repo, and demo video in a fresh incognito window — zero paywalls, zero logins, zero private permissions.
2. **60–120s demo video:** English (or subtitled) on YouTube/Vimeo/Loom; **working app visible within 20 seconds** (judges stop watching at 2:00).
3. **Runtime Gemini API verified:** Calls current non-deprecated models (`gemini-decision-2`, `gemini-helium`) via `@google/genai` at runtime — no mocks, no `gemini-2.5-*`, no `gemini-4-argon`.
4. **Zero leaked API keys:** Scan repo and `.next`/client bundle for hardcoded keys; keep `GEMINI_API_KEY` server-side only; include `.env.example` and ensure `.gitignore` ignores `.env*` (except `.env.example`).
5. **Uptime through judging:** Keep Vercel app and video live through **Friday, January 15, 2027** (or Monday, January 18 if judging extends).
6. **Deploy early:** Test Vercel production deploy at least 24 hours before **Sunday, January 10, 2027 at 11:59 PM PT (Jan 11, 1:29 PM IST)**.
7. **Gemini API write-up (150–300 words):** Clearly explain runtime `gemini-decision-2` + `gemini-helium` Interactions API integration and disclose open-source libs / starter templates / third-party APIs.
8. **Clean `README.md`:** Include problem summary, architecture diagram, live URL, and exact one-step local setup (`npm install; npm run dev`).

---

## 7. Immediate First Step for Codex
Start **Day 1** now in `d:\hackathon\deepmind\falsifylab`:
1. Scaffold Next.js (App Router, TS, Tailwind, ESLint, `src/` dir) and install `@google/genai@latest`, `lucide-react`, `zod`.
2. Inspect `node_modules/@google/genai` `.d.ts` files to confirm exact `v1beta` client, `decisions.create`, and `interactions.create` types.
3. Build `src/lib/monte-carlo.ts` + Web Worker (`src/workers/sim.worker.ts`) for 10,000-trial two-group + edge-effect drift simulation with deterministic seeded PRNG.
4. Build `src/lib/presets.ts` with all 3 preclinical assay presets and `src/lib/integrity-gates.ts` with all 35 gate definitions.
5. Build the interactive **Causal Protocol Workbench** (`src/components/FalsifyLabWorkbench.tsx`) with live sliders, 96-well plate heatmap, Power / Type-I gauges, and clickable DAG nodes.
6. Add `.env.example` and server-only `src/lib/gemini/client.ts` stub matching installed `@google/genai` types.
7. Run `npm run lint` and `npm run build` and confirm exit code 0.
