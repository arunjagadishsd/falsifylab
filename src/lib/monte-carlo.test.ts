import { describe, expect, it } from "vitest";
import { simulationParamsSchema } from "@/lib/contracts";
import type { SimulationParams, SimulationReply, SimulationRequest, Well } from "@/lib/contracts";
import {
  INTERIOR_WELLS,
  MONTE_CARLO_TRIALS,
  PLATE_COLS,
  PLATE_ROWS,
  PLATE_WELLS,
  canonicalSimulationKey,
  canonicalSimulationSeed,
  clampSimulationParams,
  simulate,
} from "@/lib/monte-carlo";
import { presets } from "@/lib/presets";
import { studentTCritical, studentTTwoSidedPValue, welchTestCore } from "@/lib/statistics";

const presetById = Object.fromEntries(presets.map((preset) => [preset.id, preset]));

function params(overrides: Partial<SimulationParams> = {}): SimulationParams {
  return { ...presetById["cell-viability"].params, ...overrides };
}

// Independent normal CDF (Abramowitz & Stegun 7.1.26) for the analytical
// noncentral-t power reference. Deliberately does not reuse engine statistics.
function erfIndependent(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
    t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

function normalCdfIndependent(x: number): number {
  return 0.5 * (1 + erfIndependent(x / Math.SQRT2));
}

function logGammaIndependent(z: number): number {
  const coefficients = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGammaIndependent(1 - z);
  const shifted = z - 1;
  let series = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) series += coefficients[i] / (shifted + i);
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(series);
}

/**
 * Exact analytical power of the equal-variance two-sample t test:
 * P(|T'_{df=2n-2, ncp=d*sqrt(n/2)}| > tCrit), including both the upper and
 * lower rejection tails, integrated over the chi-square denominator
 * distribution with Simpson quadrature. tCrit is the standard two-sided table
 * value for df = 2n - 2 (for n=41, df=80: 1.990 at alpha 0.05).
 */
function analyticalPooledTPower(n: number, d: number, tCrit: number): number {
  const nu = 2 * n - 2;
  const delta = d * Math.sqrt(n / 2);
  const half = nu / 2;
  const logNorm = half * Math.log(half) - logGammaIndependent(half);
  const integrand = (y: number): number => {
    if (y <= 0) return 0;
    const logDensity = (half - 1) * Math.log(y) + logNorm - half * y;
    const density = Math.exp(logDensity);
    if (!Number.isFinite(density) || density === 0) return 0;
    const root = Math.sqrt(y);
    const upperTail = 1 - normalCdfIndependent(tCrit * root - delta);
    const lowerTail = normalCdfIndependent(-tCrit * root - delta);
    return (upperTail + lowerTail) * density;
  };
  const limit = 3;
  const steps = 4000;
  const h = limit / steps;
  let sum = integrand(0) + integrand(limit);
  for (let i = 1; i < steps; i += 1) {
    sum += integrand(i * h) * (i % 2 === 0 ? 2 : 4);
  }
  return (sum * h) / 3;
}

function countAssignments(matrix: Well[][], assignment: Well["assignment"]): number {
  return matrix.flat().filter((well) => well.assignment === assignment).length;
}

describe("deterministic simulation engine", () => {
  it("is deterministic and hashes experiment + clamped params canonically", () => {
    const base = params();
    const first = simulate("cell-viability", base);
    const second = simulate("cell-viability", base);
    expect(second).toEqual(first);
    expect(first.seed).toBe(canonicalSimulationSeed("cell-viability", base));
    expect(canonicalSimulationKey("cell-viability", base)).toBe(
      canonicalSimulationKey("cell-viability", { ...base }),
    );

    const otherPreset = simulate("pcr-amplification", params());
    expect(otherPreset.seed).not.toBe(first.seed);

    const changed = simulate("cell-viability", { ...base, assumedEffectSize: 0.81 });
    expect(changed.seed).not.toBe(first.seed);

    const outOfRange = params({ replicatesPerGroup: -100, assumedEffectSize: 99, edgeEffectDriftPct: 500, pipettingVariancePct: -4, alphaThreshold: 4 });
    const clamped = clampSimulationParams(outOfRange);
    expect(clamped).toMatchObject({
      replicatesPerGroup: 2,
      assumedEffectSize: 3,
      edgeEffectDriftPct: 60,
      pipettingVariancePct: 0,
      alphaThreshold: 0.1,
    });
    expect(canonicalSimulationSeed("cell-viability", outOfRange)).toBe(
      canonicalSimulationSeed("cell-viability", clamped),
    );
    expect(simulate("cell-viability", outOfRange).seed).toBe(
      simulate("cell-viability", clamped).seed,
    );
  });

  it("sanitizes NaN and non-finite values without emitting NaN metrics", () => {
    const broken: SimulationParams = {
      ...params(),
      replicatesPerGroup: Number.NaN,
      assumedEffectSize: Number.NaN,
      edgeEffectDriftPct: Number.NaN,
      pipettingVariancePct: Number.NaN,
      alphaThreshold: Number.NaN,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: true,
    };
    const sanitized = clampSimulationParams(broken);
    expect(sanitized).toMatchObject({
      replicatesPerGroup: 2,
      assumedEffectSize: 0.1,
      edgeEffectDriftPct: 0,
      pipettingVariancePct: 0,
      alphaThreshold: 0.001,
    });
    const result = simulate("cell-viability", broken);
    expect(Number.isFinite(result.seed)).toBe(true);
    expect(Number.isFinite(result.power)).toBe(true);
    expect(Number.isFinite(result.type1Error)).toBe(true);
    expect(Number.isFinite(result.powerStandardError)).toBe(true);
    expect(Number.isFinite(result.type1StandardError)).toBe(true);
    expect(result.power).toBeGreaterThanOrEqual(0);
    expect(result.power).toBeLessThanOrEqual(1);
    expect(result.type1Error).toBeGreaterThanOrEqual(0);
    expect(result.type1Error).toBeLessThanOrEqual(1);
    for (const well of result.wellMatrix.flat()) {
      expect(Number.isFinite(well.driftPct)).toBe(true);
      expect(Number.isFinite(well.batch)).toBe(true);
    }

    const positiveInfinity = simulate("cell-viability", {
      ...params(),
      edgeEffectDriftPct: Number.POSITIVE_INFINITY,
      alphaThreshold: Number.POSITIVE_INFINITY,
    });
    expect(Number.isFinite(positiveInfinity.power)).toBe(true);
    expect(Number.isFinite(positiveInfinity.type1Error)).toBe(true);

    const negativeInfinity = simulate("cell-viability", {
      ...params(),
      assumedEffectSize: Number.NEGATIVE_INFINITY,
      pipettingVariancePct: Number.NEGATIVE_INFINITY,
    });
    expect(Number.isFinite(negativeInfinity.power)).toBe(true);
    expect(Number.isFinite(negativeInfinity.type1Error)).toBe(true);
  });

  it("reuses shared simulationParamsSchema for finite bounds while preserving normalization and coercion", () => {
    const finite = params({
      replicatesPerGroup: 4.6,
      assumedEffectSize: -2,
      edgeEffectDriftPct: 75,
      pipettingVariancePct: 33.3,
      alphaThreshold: 0.0001,
    });
    expect(clampSimulationParams(finite)).toEqual(simulationParamsSchema.parse(finite));
    expect(clampSimulationParams(finite)).toMatchObject({
      replicatesPerGroup: 5,
      assumedEffectSize: 0.1,
      edgeEffectDriftPct: 60,
      pipettingVariancePct: 33.3,
      alphaThreshold: 0.001,
    });

    const malformed = {
      ...params(),
      randomizedLayout: "yes",
      blockedByBatch: 1,
      excludeEdgeWells: null,
      multipleTestingCorrection: "invalid",
    } as unknown as SimulationParams;
    expect(clampSimulationParams(malformed)).toMatchObject({
      randomizedLayout: false,
      blockedByBatch: false,
      excludeEdgeWells: false,
      multipleTestingCorrection: "none",
    });
  });

  it("returns a valid 8x12 first plate, Monte Carlo standard errors, and plate counts at N boundaries", () => {
    const low = simulate("cell-viability", params({ replicatesPerGroup: 2, edgeEffectDriftPct: 0, pipettingVariancePct: 0, randomizedLayout: true }));
    expect(low.trials).toBe(MONTE_CARLO_TRIALS);
    expect(low.wellMatrix).toHaveLength(PLATE_ROWS);
    for (let row = 0; row < PLATE_ROWS; row += 1) {
      expect(low.wellMatrix[row]).toHaveLength(PLATE_COLS);
      for (let col = 0; col < PLATE_COLS; col += 1) {
        const well = low.wellMatrix[row][col];
        expect(well.row).toBe(row);
        expect(well.col).toBe(col);
        expect(["control", "treatment", "positive_ctrl", "blank", "excluded_edge"]).toContain(well.assignment);
      }
    }
    expect(countAssignments(low.wellMatrix, "control")).toBe(2);
    expect(countAssignments(low.wellMatrix, "treatment")).toBe(2);
    expect(low.plateCount).toBe(1);
    expect(low.powerStandardError).toBeCloseTo(
      Math.sqrt((low.power * (1 - low.power)) / MONTE_CARLO_TRIALS),
      12,
    );
    expect(low.type1StandardError).toBeCloseTo(
      Math.sqrt((low.type1Error * (1 - low.type1Error)) / MONTE_CARLO_TRIALS),
      12,
    );
    expect(countAssignments(low.wellMatrix, "blank")).toBe(PLATE_WELLS - 4);

    const high = simulate("cell-viability", params({ replicatesPerGroup: 96, edgeEffectDriftPct: 0, pipettingVariancePct: 0, randomizedLayout: true }));
    expect(high.plateCount).toBe(2);
    expect(high.wellMatrix).toHaveLength(8);
    expect(high.wellMatrix[0]).toHaveLength(12);
    expect(high.plateCount * PLATE_WELLS).toBeGreaterThanOrEqual(2 * 96);
    expect(Number.isFinite(high.power)).toBe(true);
    expect(Number.isFinite(high.type1Error)).toBe(true);
  });

  it("uses physically feasible extra plates when edge wells are excluded", () => {
    const exact = simulate("cell-viability", params({ replicatesPerGroup: 30, excludeEdgeWells: true, edgeEffectDriftPct: 60, randomizedLayout: true }));
    expect(exact.plateCount).toBe(1);
    expect(exact.plateCount * INTERIOR_WELLS).toBe(2 * 30);
    expect(countAssignments(exact.wellMatrix, "excluded_edge")).toBe(PLATE_WELLS - INTERIOR_WELLS);
    expect(exact.wellMatrix.flat().filter((well) => well.assignment === "control" || well.assignment === "treatment").every((well) => well.row > 0 && well.row < 7 && well.col > 0 && well.col < 11)).toBe(true);

    const over = simulate("cell-viability", params({ replicatesPerGroup: 31, excludeEdgeWells: true, edgeEffectDriftPct: 60, randomizedLayout: true }));
    expect(over.plateCount).toBe(2);
    expect(countAssignments(over.wellMatrix, "excluded_edge")).toBe(36);

    const maxExcluded = simulate("cell-viability", params({ replicatesPerGroup: 96, excludeEdgeWells: true, randomizedLayout: true }));
    expect(maxExcluded.plateCount).toBe(4);
    expect(maxExcluded.plateCount * INTERIOR_WELLS).toBeGreaterThanOrEqual(2 * 96);
    expect((maxExcluded.plateCount - 1) * INTERIOR_WELLS).toBeLessThan(2 * 96);
    expect(maxExcluded.wellMatrix.flat().filter((well) => well.assignment === "control" || well.assignment === "treatment").every((well) => well.row > 0 && well.row < 7 && well.col > 0 && well.col < 11)).toBe(true);
  });

  it("keeps the fixed layout treatment-on-edge bias and removes it with edge exclusion", () => {
    const fixed = simulate("cell-viability", params({ replicatesPerGroup: 8, edgeEffectDriftPct: 25, pipettingVariancePct: 0, randomizedLayout: false, blockedByBatch: true, excludeEdgeWells: false }));
    for (const well of fixed.wellMatrix.flat()) {
      if (well.assignment === "treatment") {
        expect(well.row === 0 || well.row === 7 || well.col === 0 || well.col === 11).toBe(true);
        expect(well.driftPct).toBe(25);
      }
      if (well.assignment === "control") {
        expect(well.row > 0 && well.row < 7 && well.col > 0 && well.col < 11).toBe(true);
        expect(well.driftPct).toBe(0);
      }
    }
    const excluded = simulate("cell-viability", params({ replicatesPerGroup: 8, edgeEffectDriftPct: 25, pipettingVariancePct: 0, randomizedLayout: false, blockedByBatch: true, excludeEdgeWells: true }));
    for (const well of excluded.wellMatrix.flat()) {
      if (well.assignment === "treatment" || well.assignment === "control") {
        expect(well.row > 0 && well.row < 7 && well.col > 0 && well.col < 11).toBe(true);
        expect(well.driftPct).toBe(0);
      }
      if (well.assignment === "excluded_edge") expect(well.driftPct).toBe(25);
    }
  });

  it("matches independent analytical two-sample t-test power and alpha at zero confounders", () => {
    const n = 41;
    const d = 0.8;
    const alpha = 0.05;
    const zeroConfounders = params({
      replicatesPerGroup: n,
      assumedEffectSize: d,
      edgeEffectDriftPct: 0,
      pipettingVariancePct: 0,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: false,
      alphaThreshold: alpha,
      multipleTestingCorrection: "none",
    });
    const result = simulate("cell-viability", zeroConfounders);
    const referencePower = analyticalPooledTPower(n, d, 1.990);
    expect(referencePower).toBeGreaterThan(0.9);
    expect(Math.abs(result.power - referencePower)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(result.type1Error - alpha)).toBeLessThanOrEqual(0.01);
    expect(result.powerStandardError).toBeLessThanOrEqual(0.006);
  });

  it("supports alpha extremes 0.001 and 0.1 at zero confounders", () => {
    const n = 41;
    const d = 0.8;
    const cases: Array<{ alpha: number; tCritical: number }> = [
      { alpha: 0.001, tCritical: 3.416 },
      { alpha: 0.1, tCritical: 1.664 },
    ];
    for (const { alpha, tCritical } of cases) {
      const input = params({
        replicatesPerGroup: n,
        assumedEffectSize: d,
        edgeEffectDriftPct: 0,
        pipettingVariancePct: 0,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: false,
        alphaThreshold: alpha,
        multipleTestingCorrection: "none",
      });
      expect(clampSimulationParams(input).alphaThreshold).toBe(alpha);
      const result = simulate("cell-viability", input);
      const referencePower = analyticalPooledTPower(n, d, tCritical);
      expect(Number.isFinite(result.power)).toBe(true);
      expect(Number.isFinite(result.type1Error)).toBe(true);
      expect(Math.abs(result.power - referencePower)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(result.type1Error - alpha)).toBeLessThanOrEqual(0.01);
    }
  });

  it("meets the calibrated baseline preset 1 power and type-I targets", () => {
    const baseline = simulate("cell-viability", presetById["cell-viability"].params);
    expect(baseline.power).toBeLessThan(0.55);
    expect(baseline.type1Error).toBeGreaterThan(0.12);
    expect(Number.isFinite(baseline.powerStandardError)).toBe(true);
    expect(baseline.seed).toBe(canonicalSimulationSeed("cell-viability", presetById["cell-viability"].params));
  });

  it("shows blocked batches remove systematic batch confounding", () => {
    const base = params({
      replicatesPerGroup: 32,
      assumedEffectSize: 0.1,
      edgeEffectDriftPct: 0,
      pipettingVariancePct: 50,
      randomizedLayout: false,
      excludeEdgeWells: true,
      alphaThreshold: 0.05,
    });
    const unblocked = simulate("cell-viability", { ...base, blockedByBatch: false });
    const blocked = simulate("cell-viability", { ...base, blockedByBatch: true });
    expect(unblocked.type1Error).toBeGreaterThan(0.2);
    expect(blocked.type1Error).toBeLessThan(unblocked.type1Error);
    expect(blocked.type1Error).toBeLessThanOrEqual(0.075);
  });

  it("passes the prospective randomized-blocked edge-excluded hardening target", () => {
    // Analytical planning at baseline d=0.8, pipetting=10%: absolute effect
    // = 0.8 * 0.15 = 0.12, sigma_well = sqrt(0.15^2 + 0.10^2) = 0.1803,
    // realized d = 0.666; N=48 per group gives noncentrality ~3.26 and planned
    // power ~0.88 (above the 0.80 target) before the small blocked-batch
    // variance penalty.
    const hardened = simulate(
      "cell-viability",
      params({
        replicatesPerGroup: 48,
        assumedEffectSize: 0.8,
        edgeEffectDriftPct: 18,
        pipettingVariancePct: 10,
        randomizedLayout: true,
        blockedByBatch: true,
        excludeEdgeWells: true,
        alphaThreshold: 0.05,
        multipleTestingCorrection: "none",
      }),
    );
    expect(hardened.power).toBeGreaterThanOrEqual(0.8);
    expect(hardened.type1Error).toBeLessThanOrEqual(0.05);
    expect(hardened.plateCount).toBe(2);
    expect(hardened.wellMatrix.flat().filter((well) => well.assignment === "excluded_edge")).toHaveLength(36);
  });

  it("keeps seed, power, and Type-I error invariant when multipleTestingCorrection changes", () => {
    const base = params({
      replicatesPerGroup: 32,
      assumedEffectSize: 0.8,
      randomizedLayout: true,
      blockedByBatch: true,
      excludeEdgeWells: true,
      alphaThreshold: 0.05,
    });
    const none = simulate("cell-viability", { ...base, multipleTestingCorrection: "none" });
    const bh = simulate("cell-viability", { ...base, multipleTestingCorrection: "bh-fdr" });
    const bonf = simulate("cell-viability", { ...base, multipleTestingCorrection: "bonferroni" });

    expect(bh.seed).toBe(none.seed);
    expect(bh.power).toBe(none.power);
    expect(bh.type1Error).toBe(none.type1Error);
    expect(bonf.seed).toBe(none.seed);
    expect(bonf.power).toBe(none.power);
    expect(bonf.type1Error).toBe(none.type1Error);
  });

  it("runs all three presets and drift extremes deterministically", () => {
    const seeds = new Set<number>();
    for (const preset of presets) {
      const result = simulate(preset.id, preset.params);
      seeds.add(result.seed);
      expect(result.trials).toBe(MONTE_CARLO_TRIALS);
      expect(result.power).toBeGreaterThanOrEqual(0);
      expect(result.power).toBeLessThanOrEqual(1);
      expect(result.type1Error).toBeGreaterThanOrEqual(0);
      expect(result.type1Error).toBeLessThanOrEqual(1);
      expect(result.wellMatrix).toHaveLength(8);
      expect(result.wellMatrix[0]).toHaveLength(12);
      expect(result.plateCount).toBeGreaterThanOrEqual(1);
      expect(simulate(preset.id, preset.params)).toEqual(result);
    }
    expect(seeds.size).toBe(presets.length);

    const noDrift = simulate("cell-viability", params({ replicatesPerGroup: 16, edgeEffectDriftPct: 0, pipettingVariancePct: 0, randomizedLayout: false, blockedByBatch: true }));
    const maxDrift = simulate("cell-viability", params({ replicatesPerGroup: 16, edgeEffectDriftPct: 60, pipettingVariancePct: 0, randomizedLayout: false, blockedByBatch: true }));
    expect(noDrift.wellMatrix.flat().every((well) => well.driftPct === 0)).toBe(true);
    expect(maxDrift.wellMatrix.flat().some((well) => well.driftPct === 60)).toBe(true);
    expect(maxDrift.type1Error).toBeGreaterThan(noDrift.type1Error);
    expect(maxDrift.type1Error).toBeGreaterThan(0.5);
  });

  it("evaluates accurate Student-t critical values and Welch p-values", () => {
    const criticalCases: Array<[number, number]> = [
      [1, 12.7062],
      [2, 4.30265],
      [10, 2.22814],
      [30, 2.04227],
      [80, 1.99006],
      [100, 1.98397],
    ];
    for (const [df, expected] of criticalCases) {
      expect(Math.abs(studentTCritical(0.05, df) - expected)).toBeLessThan(0.0005);
      expect(Math.abs(studentTTwoSidedPValue(expected, df) - 0.05)).toBeLessThan(0.0005);
    }
    const core = welchTestCore({
      varianceA: 0.04,
      nA: 10,
      varianceB: 0.09,
      nB: 12,
      alpha: 0.05,
    });
    expect(core.standardError).toBeCloseTo(Math.sqrt(0.04 / 10 + 0.09 / 12), 12);
    expect(core.df).toBeGreaterThan(18);
    expect(core.df).toBeLessThan(22);
    const t = (1.3 - 1) / core.standardError;
    expect(Math.abs(t) > core.criticalValue).toBe(true);
    expect(studentTTwoSidedPValue(t, core.df)).toBeLessThan(0.05);
  });

  it("worker accepts SimulationRequest and posts SimulationReply for success and errors", async () => {
    const scope = globalThis as unknown as {
      onmessage?: ((event: { data: unknown }) => void) | null;
      postMessage?: (message: SimulationReply) => void;
    };
    const priorOnMessage = scope.onmessage;
    const priorPostMessage = scope.postMessage;
    const posted: SimulationReply[] = [];
    scope.postMessage = (message: SimulationReply) => {
      posted.push(message);
    };
    try {
      await import("@/workers/sim.worker");
      expect(typeof scope.onmessage).toBe("function");
      const request: SimulationRequest = {
        requestId: 77,
        presetId: "cell-viability",
        params: params({ replicatesPerGroup: 2, edgeEffectDriftPct: 0, pipettingVariancePct: 0, randomizedLayout: true }),
      };
      scope.onmessage?.({ data: request });
      expect(posted).toHaveLength(1);
      expect(posted[0]).toEqual({
        requestId: 77,
        result: simulate("cell-viability", request.params),
      });

      const outOfRangeRequest: SimulationRequest = {
        requestId: 78,
        presetId: "cell-viability",
        params: params({
          replicatesPerGroup: 500,
          edgeEffectDriftPct: -25,
          pipettingVariancePct: 99,
          alphaThreshold: 5,
          randomizedLayout: true,
          blockedByBatch: true,
          excludeEdgeWells: true,
        }),
      };
      scope.onmessage?.({ data: outOfRangeRequest });
      expect(posted).toHaveLength(2);
      expect(posted[1]).toEqual({
        requestId: 78,
        result: simulate("cell-viability", outOfRangeRequest.params),
      });

      scope.onmessage?.({ data: { requestId: 88, presetId: "cell-viability" } });
      expect(posted).toHaveLength(3);
      expect(posted[2]).toMatchObject({ requestId: 88, error: "Malformed simulation request" });
    } finally {
      scope.onmessage = priorOnMessage;
      scope.postMessage = priorPostMessage;
    }
  });
});
