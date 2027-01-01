import { parameterBounds, presetIds, simulationParamsSchema } from "./contracts";
import type { ExperimentId, SimulationParams, SimulationResult, Well } from "./contracts";
import { welchTestCore } from "./statistics";

/**
 * FalsifyLab deterministic Monte Carlo engine.
 *
 * MODEL (normalized assay response, baseline = 1.0)
 * -------------------------------------------------
 * Each simulated experiment is a two-group comparison with N = replicatesPerGroup
 * wells per group on standard 96-well plates (8 rows x 12 columns, 60 interior
 * wells, 36 perimeter edge wells).
 *
 * For experimental well i in group g (control or treatment):
 *
 *   y_i = baseline + effect_g + edgeOffset_i + batchOffset_{b(i)} + eps_i
 *
 *   baseline        = 1.0 (normalized response units; only differences enter
 *                     the Welch test, so this is a normalization convention)
 *   effect_g        = 0 for control; for treatment = d * sigma_assay, where
 *                     d = assumedEffectSize is Cohen's d defined on the
 *                     baseline assay SD sigma_assay = 0.15 * baseline (15% CV)
 *                     and sigma_assay is fixed independently of pipetting.
 *                     The absolute true difference is therefore d * 0.15 *
 *                     baseline and does not grow when pipetting noise rises;
 *                     additional pipetting noise only lowers the realized
 *                     standardized effect and power.
 *   edgeOffset_i    = -baseline * (edgeEffectDriftPct / 100) for perimeter
 *                     wells, 0 for interior wells. A positive drift percentage
 *                     models an edge reduction (e.g., evaporation); a fixed
 *                     layout that places treatment on edge wells therefore
 *                     produces a systematic bias that can oppose the positive
 *                     treatment effect. Edge wells are removed from the
 *                     experimental design when excludeEdgeWells is true.
 *                     Well.driftPct in wellMatrix is the nonnegative magnitude
 *                     of this spatial reduction (0 interior, edgeEffectDriftPct
 *                     on the perimeter), while the response offset is negative.
 *   batchOffset_b   ~ Normal(0, sigma_batch^2), shared by all wells in
 *                     processing batch b (two batches). No separate batch slider
 *                     exists in SimulationParams, so sigma_batch is tied to the
 *                     pipetting noise scale: sigma_batch = 0.5 * baseline *
 *                     pipettingVariancePct / 100 (zero when pipetting is zero).
 *                     blockedByBatch balances both groups across the two
 *                     batches (identical batch composition), so batch offsets
 *                     cancel in the group-mean difference. An unblocked fixed
 *                     layout assigns all controls to batch 0 and all treatments
 *                     to batch 1 (confounded). An unblocked randomized layout
 *                     flips an independent fair coin per well, which leaves
 *                     residual random imbalance instead of complete confounding.
 *   eps_i           ~ Normal(0, sigma_well^2) independent per well, where
 *                     sigma_well^2 = sigma_assay^2 +
 *                     (baseline * pipettingVariancePct / 100)^2 (base assay
 *                     noise plus pipetting noise in quadrature).
 *
 * Layout:
 *   - Fixed layout (randomizedLayout = false) places treatment replicates on
 *     perimeter (edge) wells first and controls on interior wells first. This
 *     is the deterministic flawed plate map that exposes treatment to edge
 *     drift. If edge wells are excluded, only interior slots are available.
 *   - Randomized layout shuffles the available physical well positions each
 *     scenario (Fisher-Yates) and assigns N to control and N to treatment, so
 *     edge exposure is balanced in expectation.
 *   - A plate has 96 usable wells without edge exclusion and 60 interior wells
 *     with edge exclusion. When 2N exceeds one plate's usable capacity, extra
 *     physically feasible plates are added; wellMatrix reports the first 8x12
 *     plate and plateCount reports the total number of plates used.
 *
 * Inference (identical for H0 and H1, paired scenarios):
 *   - Every one of 10,000 scenarios draws one latent experiment (layout, batch
 *     offsets, well noise) and evaluates both H0 (treatment effect = 0) and H1
 *     (treatment effect = d * sigma_residual) on the same draws.
 *   - Each hypothesis is tested with a real two-sided Welch unequal-variance
 *     t test using Welch-Satterthwaite degrees of freedom and Student-t
 *     critical values from the incomplete beta function. Sample variances are
 *     unchanged by adding the constant treatment effect, so H0/H1 share the
 *     same standard error, df, and critical value; only the mean difference
 *     shifts.
 *   - alphaThreshold is the two-sided family/primary alpha. Scope is one
 *     pre-specified two-group comparison per experiment, so
 *     multipleTestingCorrection has no additional multiplicity to correct
 *     (bonferroni and bh-fdr with one hypothesis reduce to alphaThreshold).
 *   - power = H1 rejection rate; type1Error = H0 rejection rate. Monte Carlo
 *     standard errors are reported as sqrt(p * (1 - p) / trials).
 *
 * Parameters are validated and clamped to the shared contract bounds before
 * hashing; NaN falls back to the lower bound, +Infinity to the upper bound,
 * and -Infinity to the lower bound, so malformed numeric input can never emit
 * NaN metrics.
 */

export const MONTE_CARLO_TRIALS = 10_000;
export const BASELINE_RESPONSE = 1;
export const RESIDUAL_CV = 0.15;
export const BATCH_NOISE_RATIO = 0.5;
export const PLATE_ROWS = 8;
export const PLATE_COLS = 12;
export const PLATE_WELLS = PLATE_ROWS * PLATE_COLS;
export const INTERIOR_WELLS = (PLATE_ROWS - 2) * (PLATE_COLS - 2);

const CANONICAL_VERSION = "falsifylab-mc-v1";
const DEFAULT_CORRECTION: SimulationParams["multipleTestingCorrection"] = "none";

export function clampSimulationParams(params: SimulationParams): SimulationParams {
  // Shared simulationParamsSchema owns finite numeric bounds and N rounding.
  // Non-finite values are normalized to contract endpoints first so malformed
  // worker input stays deterministic; boolean/enum coercion behavior is kept.
  const normalizeBoundInput = (
    value: unknown,
    [min, max]: readonly [number, number],
  ): number => {
    if (typeof value !== "number" || Number.isNaN(value)) return min;
    if (value === Number.POSITIVE_INFINITY) return max;
    if (value === Number.NEGATIVE_INFINITY) return min;
    return value;
  };

  const correction = params.multipleTestingCorrection;
  const multipleTestingCorrection: SimulationParams["multipleTestingCorrection"] =
    correction === "bonferroni" || correction === "bh-fdr" || correction === "none"
      ? correction
      : DEFAULT_CORRECTION;

  const candidate = {
    replicatesPerGroup: normalizeBoundInput(
      params.replicatesPerGroup,
      parameterBounds.replicatesPerGroup,
    ),
    assumedEffectSize: normalizeBoundInput(
      params.assumedEffectSize,
      parameterBounds.assumedEffectSize,
    ),
    edgeEffectDriftPct: normalizeBoundInput(
      params.edgeEffectDriftPct,
      parameterBounds.edgeEffectDriftPct,
    ),
    pipettingVariancePct: normalizeBoundInput(
      params.pipettingVariancePct,
      parameterBounds.pipettingVariancePct,
    ),
    randomizedLayout: params.randomizedLayout === true,
    blockedByBatch: params.blockedByBatch === true,
    excludeEdgeWells: params.excludeEdgeWells === true,
    alphaThreshold: normalizeBoundInput(params.alphaThreshold, parameterBounds.alphaThreshold),
    multipleTestingCorrection,
  };

  return simulationParamsSchema.parse(candidate);
}

function canonicalNumber(value: number): string {
  return Object.is(value, -0) ? "0" : String(value);
}

/** Canonical, versioned string for experiment + clamped simulation parameters. */
export function canonicalSimulationKey(presetId: ExperimentId, params: SimulationParams): string {
  const clamped = clampSimulationParams(params);
  return [
    CANONICAL_VERSION,
    presetId,
    `n=${clamped.replicatesPerGroup}`,
    `d=${canonicalNumber(clamped.assumedEffectSize)}`,
    `edge=${canonicalNumber(clamped.edgeEffectDriftPct)}`,
    `pip=${canonicalNumber(clamped.pipettingVariancePct)}`,
    `rand=${clamped.randomizedLayout ? 1 : 0}`,
    `block=${clamped.blockedByBatch ? 1 : 0}`,
    `exclude=${clamped.excludeEdgeWells ? 1 : 0}`,
    `alpha=${canonicalNumber(clamped.alphaThreshold)}`,
    `mtc=${clamped.multipleTestingCorrection}`,
  ].join("|");
}

function fmix32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic 32-bit seed from canonical experiment + clamped parameters. */
export function canonicalSimulationSeed(presetId: ExperimentId, params: SimulationParams): number {
  const input = canonicalSimulationKey(presetId, params);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return fmix32(hash);
}

/** Mulberry32 PRNG returning uniforms in [0, 1). */
export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller standard normal sampler backed by a uniform generator. */
export function createNormalSampler(uniform: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    let u1 = uniform();
    if (!(u1 > 0)) u1 = Number.MIN_VALUE;
    const u2 = uniform();
    const radius = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

interface PlateSlot {
  plate: number;
  row: number;
  col: number;
  edge: boolean;
  driftPct: number;
}

function buildPlateSlots(
  plateCount: number,
  excludeEdgeWells: boolean,
  edgeEffectDriftPct: number,
): { slots: PlateSlot[]; edgeIndices: number[]; interiorIndices: number[] } {
  const slots: PlateSlot[] = [];
  const edgeIndices: number[] = [];
  const interiorIndices: number[] = [];

  for (let plate = 0; plate < plateCount; plate += 1) {
    for (let row = 0; row < PLATE_ROWS; row += 1) {
      for (let col = 0; col < PLATE_COLS; col += 1) {
        const edge =
          row === 0 || row === PLATE_ROWS - 1 || col === 0 || col === PLATE_COLS - 1;
        if (excludeEdgeWells && edge) continue;
        const index = slots.length;
        slots.push({
          plate,
          row,
          col,
          edge,
          driftPct: edge ? edgeEffectDriftPct : 0,
        });
        if (edge && !excludeEdgeWells) edgeIndices.push(index);
        else interiorIndices.push(index);
      }
    }
  }
  return { slots, edgeIndices, interiorIndices };
}

function fixedLayoutIndices(
  slots: PlateSlot[],
  edgeIndices: number[],
  interiorIndices: number[],
  n: number,
): { control: number[]; treatment: number[] } {
  const used = new Uint8Array(slots.length);
  const treatment: number[] = [];
  const control: number[] = [];

  for (let k = 0; k < edgeIndices.length && treatment.length < n; k += 1) {
    const index = edgeIndices[k];
    treatment.push(index);
    used[index] = 1;
  }
  for (let k = 0; k < interiorIndices.length && treatment.length < n; k += 1) {
    const index = interiorIndices[k];
    if (used[index] === 0) {
      treatment.push(index);
      used[index] = 1;
    }
  }
  for (let k = 0; k < interiorIndices.length && control.length < n; k += 1) {
    const index = interiorIndices[k];
    if (used[index] === 0) {
      control.push(index);
      used[index] = 1;
    }
  }
  for (let k = 0; k < edgeIndices.length && control.length < n; k += 1) {
    const index = edgeIndices[k];
    if (used[index] === 0) {
      control.push(index);
      used[index] = 1;
    }
  }
  return { control, treatment };
}

function isSupportedExperimentId(presetId: ExperimentId): boolean {
  return presetId === "custom" || (presetIds as readonly string[]).includes(presetId);
}

export function simulate(presetId: ExperimentId, params: SimulationParams): SimulationResult {
  if (!isSupportedExperimentId(presetId)) {
    throw new Error(`Unsupported experiment id: ${String(presetId)}`);
  }
  const clamped = clampSimulationParams(params);
  const seed = canonicalSimulationSeed(presetId, clamped);
  const uniform = createMulberry32(seed);
  const normal = createNormalSampler(uniform);

  const n = clamped.replicatesPerGroup;
  const totalWells = 2 * n;
  const capacityPerPlate = clamped.excludeEdgeWells ? INTERIOR_WELLS : PLATE_WELLS;
  const plateCount = Math.max(1, Math.ceil(totalWells / capacityPerPlate));

  const { slots, edgeIndices, interiorIndices } = buildPlateSlots(
    plateCount,
    clamped.excludeEdgeWells,
    clamped.edgeEffectDriftPct,
  );

  const fixed =
    clamped.randomizedLayout
      ? null
      : fixedLayoutIndices(slots, edgeIndices, interiorIndices, n);

  const availableIndices = slots.map((_, index) => index);
  const shuffleOrder = new Int32Array(availableIndices.length);
  const totalAvailable = availableIndices.length;

  const baseAssaySd = BASELINE_RESPONSE * RESIDUAL_CV;
  const pipettingSd = (clamped.pipettingVariancePct / 100) * BASELINE_RESPONSE;
  const sigmaWell = Math.hypot(baseAssaySd, pipettingSd);
  // Cohen's d is anchored to the baseline assay SD; pipetting noise does not
  // inflate the absolute true effect, it only lowers realized power.
  const effect = clamped.assumedEffectSize * baseAssaySd;
  const sigmaBatch = pipettingSd * BATCH_NOISE_RATIO;
  const alpha = clamped.alphaThreshold;

  const firstPlateAssignments: Array<"control" | "treatment" | null> = new Array(
    PLATE_WELLS,
  ).fill(null);
  const firstPlateBatches: number[] = new Array(PLATE_WELLS).fill(-1);

  let h0Rejections = 0;
  let h1Rejections = 0;

  for (let trial = 0; trial < MONTE_CARLO_TRIALS; trial += 1) {
    let controlSource: ArrayLike<number>;
    let treatmentSource: ArrayLike<number>;
    let treatmentOffset = 0;

    if (fixed) {
      controlSource = fixed.control;
      treatmentSource = fixed.treatment;
    } else {
      shuffleOrder.set(availableIndices);
      for (let i = 0; i < totalWells; i += 1) {
        const j = i + Math.floor(uniform() * (totalAvailable - i));
        const swap = shuffleOrder[i];
        shuffleOrder[i] = shuffleOrder[j];
        shuffleOrder[j] = swap;
      }
      controlSource = shuffleOrder;
      treatmentSource = shuffleOrder;
      treatmentOffset = n;
    }

    let batch0 = 0;
    let batch1 = 0;
    if (sigmaBatch > 0) {
      batch0 = normal() * sigmaBatch;
      batch1 = normal() * sigmaBatch;
    }

    let controlCount = 0;
    let controlMean = 0;
    let controlM2 = 0;
    for (let i = 0; i < n; i += 1) {
      const slot = slots[controlSource[i]];
      let batch: number;
      if (clamped.blockedByBatch) {
        batch = i % 2;
      } else if (!clamped.randomizedLayout) {
        batch = 0;
      } else {
        batch = uniform() < 0.5 ? 0 : 1;
      }
      const noise = normal() * sigmaWell;
      const y =
        BASELINE_RESPONSE -
        (slot.driftPct / 100) * BASELINE_RESPONSE +
        (batch === 0 ? batch0 : batch1) +
        noise;
      controlCount += 1;
      const delta = y - controlMean;
      controlMean += delta / controlCount;
      controlM2 += delta * (y - controlMean);

      if (trial === 0 && slot.plate === 0) {
        const cell = slot.row * PLATE_COLS + slot.col;
        firstPlateAssignments[cell] = "control";
        firstPlateBatches[cell] = batch;
      }
    }

    let treatmentCount = 0;
    let treatmentMean = 0;
    let treatmentM2 = 0;
    for (let i = 0; i < n; i += 1) {
      const slot = slots[treatmentSource[treatmentOffset + i]];
      let batch: number;
      if (clamped.blockedByBatch) {
        batch = i % 2;
      } else if (!clamped.randomizedLayout) {
        batch = 1;
      } else {
        batch = uniform() < 0.5 ? 0 : 1;
      }
      const noise = normal() * sigmaWell;
      const y =
        BASELINE_RESPONSE -
        (slot.driftPct / 100) * BASELINE_RESPONSE +
        (batch === 0 ? batch0 : batch1) +
        noise;
      treatmentCount += 1;
      const delta = y - treatmentMean;
      treatmentMean += delta / treatmentCount;
      treatmentM2 += delta * (y - treatmentMean);

      if (trial === 0 && slot.plate === 0) {
        const cell = slot.row * PLATE_COLS + slot.col;
        firstPlateAssignments[cell] = "treatment";
        firstPlateBatches[cell] = batch;
      }
    }

    const controlVariance = controlM2 / (controlCount - 1);
    const treatmentVariance = treatmentM2 / (treatmentCount - 1);
    const { standardError, criticalValue } = welchTestCore({
      varianceA: treatmentVariance,
      nA: treatmentCount,
      varianceB: controlVariance,
      nB: controlCount,
      alpha,
    });

    if (!(standardError > 0)) {
      const diff0 = treatmentMean - controlMean;
      const diff1 = diff0 + effect;
      if (diff0 !== 0) h0Rejections += 1;
      if (diff1 !== 0) h1Rejections += 1;
      continue;
    }

    const diff0 = treatmentMean - controlMean;
    const diff1 = diff0 + effect;

    if (Math.abs(diff0 / standardError) > criticalValue) h0Rejections += 1;
    if (Math.abs(diff1 / standardError) > criticalValue) h1Rejections += 1;
  }

  const power = h1Rejections / MONTE_CARLO_TRIALS;
  const type1Error = h0Rejections / MONTE_CARLO_TRIALS;
  const powerStandardError = Math.sqrt(
    (power * (1 - power)) / MONTE_CARLO_TRIALS,
  );
  const type1StandardError = Math.sqrt(
    (type1Error * (1 - type1Error)) / MONTE_CARLO_TRIALS,
  );

  const wellMatrix: Well[][] = [];
  for (let row = 0; row < PLATE_ROWS; row += 1) {
    const rowWells: Well[] = [];
    for (let col = 0; col < PLATE_COLS; col += 1) {
      const edge =
        row === 0 || row === PLATE_ROWS - 1 || col === 0 || col === PLATE_COLS - 1;
      const cell = row * PLATE_COLS + col;
      const experimental = firstPlateAssignments[cell];
      const assignment =
        experimental ??
        (clamped.excludeEdgeWells && edge ? "excluded_edge" : "blank");
      rowWells.push({
        row,
        col,
        assignment,
        // Nonnegative drift magnitude; the modeled response reduction is
        // -driftPct / 100 * baseline on perimeter wells.
        driftPct: edge ? clamped.edgeEffectDriftPct : 0,
        batch: experimental ? firstPlateBatches[cell] : -1,
      });
    }
    wellMatrix.push(rowWells);
  }

  return {
    seed,
    trials: MONTE_CARLO_TRIALS,
    power,
    type1Error,
    powerStandardError,
    type1StandardError,
    wellMatrix,
    plateCount,
  };
}
