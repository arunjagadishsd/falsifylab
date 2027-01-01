# FalsifyLab — Agent Guide

## Project
- Build a zero-login, public preclinical experimental reproducibility workbench for the Gemini API hackathon.
- `CODEX_PROMPT.md` is the detailed product brief, architecture, milestones, and submission checklist. Read relevant sections before implementation; do not duplicate the spec here.
- Optimize for technical execution, real runtime AI integration, reproducible statistics, and a compelling first-20-second demo. No chatbox, generic dashboard, basic RAG, or clinical/medical advice.

## Stack and architecture
- Next.js App Router, TypeScript, Tailwind CSS, `src/`, Vercel; `@google/genai`, Zod, Lucide.
- Deterministic seeded 10,000-trial Monte Carlo engine in `src/lib/monte-carlo.ts`, run through `src/workers/sim.worker.ts`. Separate statistical computation from UI and AI judgments.
- Three presets, 35 integrity gates, interactive plate heatmap, causal DAG, stress controls, and power/type-I metrics. Validate and clamp all model-generated simulation inputs.
- Server-only Gemini routes for audit and protocol hardening; never expose keys. Verify installed SDK types and actual model/API availability rather than assuming the draft API examples are valid.
- Re-simulate every proposed change, record actual results, and stop hardening after at most three turns. Never fabricate model calls, scores, latency, or verification certificates.
- Use bounded retries, quota-aware caching, honest fallback/error states, and only supported runtime models. Keep `.env.example`; ignore private `.env*` files.

## Workflow
- Work in this directory. Preserve the existing brief and unrelated user changes.
- Start with Day 1 of `CODEX_PROMPT.md` unless the user requests a different milestone.
- Use PowerShell-compatible commands. Check failures explicitly; avoid shell-specific chaining and destructive operations.
- After scaffolding: `npm install`, `npm run dev`; verify with `npm run lint` and `npm run build` (ensure the scripts exist). Add tests for deterministic simulation, parameter bounds, and statistical behavior.
- Keep changes focused, document important assumptions, and report unresolved defects or unverified API claims.

## Initial state
- At initialization, only `CODEX_PROMPT.md` existed; no application scaffold, dependencies, or Git repository were present.
