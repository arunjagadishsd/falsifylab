/**
 * Small, dependency-free statistics helpers used by the deterministic Monte
 * Carlo engine and its tests.
 *
 * Scope: two-sided Welch (unequal-variance) t test with Welch-Satterthwaite
 * degrees of freedom, Student-t CDF / critical values from the regularized
 * incomplete beta function, and a normal quantile for Newton initialisation.
 */

const LANCZOS_G = 7;
const LANCZOS_COEFFICIENTS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
] as const;

export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let series = LANCZOS_COEFFICIENTS[0];
  for (let i = 1; i < LANCZOS_COEFFICIENTS.length; i += 1) {
    series += LANCZOS_COEFFICIENTS[i] / (shifted + i);
  }
  const t = shifted + LANCZOS_G + 0.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(t) -
    t +
    Math.log(series)
  );
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 300;
  const epsilon = 3e-14;
  const tiny = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < epsilon) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b), for x in [0, 1]. */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (Number.isNaN(x) || Number.isNaN(a) || Number.isNaN(b) || a <= 0 || b <= 0) {
    return Number.NaN;
  }
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const logBeta =
    logGamma(a + b) -
    logGamma(a) -
    logGamma(b) +
    a * Math.log(x) +
    b * Math.log1p(-x);
  const front = Math.exp(logBeta);

  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (front * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Two-sided p-value P(|T_df| >= |t|). */
export function studentTTwoSidedPValue(t: number, df: number): number {
  if (df <= 0 || Number.isNaN(df)) return Number.NaN;
  if (!Number.isFinite(t)) return 0;
  if (t === 0) return 1;
  const x = df / (df + t * t);
  return regularizedIncompleteBeta(x, df / 2, 0.5);
}

function logStudentTPdf(t: number, df: number): number {
  return (
    logGamma((df + 1) / 2) -
    logGamma(df / 2) -
    0.5 * Math.log(df * Math.PI) -
    ((df + 1) / 2) * Math.log1p((t * t) / df)
  );
}

const NORMAL_QUANTILE_A = [
  -3.969683028665376e1,
  2.209460984245205e2,
  -2.759285104469687e2,
  1.38357751867269e2,
  -3.066479806614716e1,
  2.506628277459239e0,
] as const;
const NORMAL_QUANTILE_B = [
  -5.447609879822406e1,
  1.615858368580409e2,
  -1.556989798598866e2,
  6.680131188771972e1,
  -1.328068155288572e1,
] as const;
const NORMAL_QUANTILE_C = [
  -7.784894002430293e-3,
  -3.223964580411365e-1,
  -2.400758277161838e0,
  -2.549732539343734e0,
  4.374664141464968e0,
  2.938163982698783e0,
] as const;
const NORMAL_QUANTILE_D = [
  7.784695709041462e-3,
  3.224671290700398e-1,
  2.445134137142996e0,
  3.754408661907416e0,
] as const;

/** Acklam rational approximation to the standard normal quantile. */
export function normalQuantile(probability: number): number {
  const p = Math.min(1 - 1e-15, Math.max(1e-15, probability));
  const low = 0.02425;
  const high = 1 - low;

  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((NORMAL_QUANTILE_C[0] * q + NORMAL_QUANTILE_C[1]) * q + NORMAL_QUANTILE_C[2]) * q +
        NORMAL_QUANTILE_C[3]) * q +
        NORMAL_QUANTILE_C[4]) * q +
        NORMAL_QUANTILE_C[5]) /
      ((((NORMAL_QUANTILE_D[0] * q + NORMAL_QUANTILE_D[1]) * q + NORMAL_QUANTILE_D[2]) * q +
        NORMAL_QUANTILE_D[3]) * q +
        1)
    );
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((NORMAL_QUANTILE_C[0] * q + NORMAL_QUANTILE_C[1]) * q + NORMAL_QUANTILE_C[2]) * q +
        NORMAL_QUANTILE_C[3]) * q +
        NORMAL_QUANTILE_C[4]) * q +
        NORMAL_QUANTILE_C[5]) /
      ((((NORMAL_QUANTILE_D[0] * q + NORMAL_QUANTILE_D[1]) * q + NORMAL_QUANTILE_D[2]) * q +
        NORMAL_QUANTILE_D[3]) * q +
        1)
    );
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    (((((NORMAL_QUANTILE_A[0] * r + NORMAL_QUANTILE_A[1]) * r + NORMAL_QUANTILE_A[2]) * r +
      NORMAL_QUANTILE_A[3]) * r +
      NORMAL_QUANTILE_A[4]) * r +
      NORMAL_QUANTILE_A[5]) *
    q /
    (((((NORMAL_QUANTILE_B[0] * r + NORMAL_QUANTILE_B[1]) * r + NORMAL_QUANTILE_B[2]) * r +
      NORMAL_QUANTILE_B[3]) * r +
      NORMAL_QUANTILE_B[4]) * r +
      1)
  );
}

/**
 * Two-sided critical value t such that P(|T_df| >= t) = alpha.
 * Uses safeguarded Newton iterations on the exact Student-t p-value.
 */
export function studentTCritical(alpha: number, df: number): number {
  if (df <= 0 || Number.isNaN(df)) return Number.NaN;
  if (alpha <= 0) return Number.POSITIVE_INFINITY;
  if (alpha >= 1) return 0;

  const z = normalQuantile(1 - alpha / 2);
  let hi = Math.max(1, z);
  while (studentTTwoSidedPValue(hi, df) > alpha) {
    hi *= 2;
  }
  let lo = 0;

  // Cornish-Fisher style start; fall back to midpoint of the bracket.
  let t = z + (z * z * z + z) / (4 * df);
  if (!(t > lo && t < hi) || !Number.isFinite(t)) t = (lo + hi) / 2;

  for (let iteration = 0; iteration < 60; iteration += 1) {
    const pValue = studentTTwoSidedPValue(t, df);
    const error = pValue - alpha;
    if (Math.abs(error) < 1e-13) return t;
    if (error > 0) lo = t;
    else hi = t;

    const pdf = Math.exp(logStudentTPdf(t, df));
    const derivative = -2 * pdf;
    let next = derivative === 0 ? Number.NaN : t - error / derivative;
    if (!Number.isFinite(next) || next <= lo || next >= hi) {
      next = (lo + hi) / 2;
    }
    if (Math.abs(next - t) < 1e-12 * (1 + Math.abs(t))) return next;
    t = next;
  }
  return t;
}

export interface WelchMomentsInput {
  meanA: number;
  varianceA: number;
  nA: number;
  meanB: number;
  varianceB: number;
  nB: number;
  alpha: number;
}

export interface WelchTestResult {
  t: number;
  df: number;
  criticalValue: number;
  pValue: number;
  significant: boolean;
}

/** Two-sided Welch t test from sufficient group moments (unbiased variances). */
export function welchTestFromMoments(input: WelchMomentsInput): WelchTestResult {
  const { meanA, varianceA, nA, meanB, varianceB, nB, alpha } = input;
  if (nA < 2 || nB < 2) {
    throw new Error("Welch test requires at least two observations per group");
  }
  const termA = varianceA / nA;
  const termB = varianceB / nB;
  const se = Math.sqrt(termA + termB);
  const df =
    (termA + termB) ** 2 /
    ((termA ** 2) / (nA - 1) + (termB ** 2) / (nB - 1));

  if (!(se > 0)) {
    const t = meanA === meanB ? 0 : meanA > meanB ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    const criticalValue = studentTCritical(alpha, df);
    return {
      t,
      df,
      criticalValue,
      pValue: t === 0 ? 1 : 0,
      significant: Math.abs(t) > criticalValue,
    };
  }

  const t = (meanA - meanB) / se;
  const criticalValue = studentTCritical(alpha, df);
  return {
    t,
    df,
    criticalValue,
    pValue: studentTTwoSidedPValue(t, df),
    significant: Math.abs(t) > criticalValue,
  };
}
