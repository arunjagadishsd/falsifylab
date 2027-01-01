import type { CSSProperties } from "react";
import { Activity, CircleDashed, LoaderCircle, TriangleAlert } from "lucide-react";
import { effectiveType1Ceiling } from "@/lib/protocol-loop";
import type { WorkbenchModel } from "./workbench-model";
import { HARDENING_TARGETS } from "./workbench-model";
import {
  formatMonteCarloCi,
  formatPercent,
  formatStandardError,
  monteCarloInterval,
  type MonteCarloInterval,
} from "./workbench-format";

interface MeterProps {
  value: number | null;
  interval: MonteCarloInterval | null;
  max: number;
  target: number;
  tone: "ok" | "bad" | "idle";
  ariaLabel: string;
}

function Meter({ value, interval, max, target, tone, ariaLabel }: MeterProps) {
  if (value === null) {
    return (
      <div className="meter meter-idle" role="img" aria-label={ariaLabel}>
        <span className="meter-track" />
        <span className="meter-target" style={{ left: `${(target / max) * 100}%` }} />
      </div>
    );
  }
  const clamped = Math.min(1, Math.max(0, value / max));
  const [ciLow, ciHigh] = interval ?? [value, value];
  const ciLeft = Math.min(1, ciLow / max) * 100;
  const ciWidth = Math.min(1, ciHigh / max) * 100 - ciLeft;
  const style = { "--meter-fill": `${clamped * 100}%` } as CSSProperties;

  return (
    <div className={`meter meter-${tone}`} role="img" aria-label={ariaLabel} style={style}>
      <span className="meter-track">
        <span className="meter-fill" />
        <span
          className="meter-ci"
          style={{ left: `${ciLeft}%`, width: `${ciWidth}%` }}
        />
      </span>
      <span className="meter-target" style={{ left: `${(target / max) * 100}%` }}>
        <span className="sr-only">Target</span>
      </span>
    </div>
  );
}

export default function MetricsPanel({ model }: { model: WorkbenchModel }) {
  const { simulation, simulationStatus, params } = model;
  const loading = simulationStatus === "loading";
  const error = simulationStatus === "error";
  const powerInterval = simulation ? monteCarloInterval(simulation.power, simulation.trials) : null;
  const type1Interval = simulation ? monteCarloInterval(simulation.type1Error, simulation.trials) : null;
  const powerCi = powerInterval && formatMonteCarloCi(powerInterval);
  const type1Ci = type1Interval && formatMonteCarloCi(type1Interval);

  const type1Ceiling = effectiveType1Ceiling(params.alphaThreshold);
  const type1CeilingLabel =
    params.alphaThreshold < HARDENING_TARGETS.type1Error
      ? `≤ ${formatPercent(type1Ceiling, 2)} (α ${params.alphaThreshold.toFixed(2)})`
      : `≤ ${formatPercent(type1Ceiling, 2)}`;

  const powerTone =
    simulation === null ? "idle" : simulation.power >= HARDENING_TARGETS.power ? "ok" : "bad";
  const type1Tone =
    simulation === null ? "idle" : simulation.type1Error <= type1Ceiling ? "ok" : "bad";
  const powerBorderline = Boolean(
    simulation &&
      powerInterval &&
      simulation.power >= HARDENING_TARGETS.power &&
      powerInterval[0] < HARDENING_TARGETS.power,
  );
  const type1Borderline = Boolean(
    simulation &&
      type1Interval &&
      simulation.type1Error <= type1Ceiling &&
      type1Interval[1] > type1Ceiling,
  );

  return (
    <section className="metrics-section" aria-label="Live Monte Carlo metrics" aria-busy={loading}>
      <div className="metrics-grid">
        <article className={`card metric-card metric-${powerTone}`}>
          <div className="metric-head">
            <span className="eyebrow">
              <Activity size={13} strokeWidth={1.8} aria-hidden="true" />
              Statistical power
            </span>
            <span className="chip chip-quiet">target ≥ {formatPercent(HARDENING_TARGETS.power, 0)}</span>
          </div>

          <div className="metric-value-row">
            <span className="metric-value">
              {simulation ? formatPercent(simulation.power, 1) : "—"}
            </span>
            {simulation ? (
              <span className={`metric-verdict verdict-${powerTone}`}>
                {powerTone === "ok"
                  ? powerBorderline
                    ? "Borderline (CI crosses 80%)"
                    : "On target"
                  : "Below target"}
              </span>
            ) : (
              <span className="metric-verdict verdict-idle">
                {loading ? "Running…" : error ? "Unavailable" : "Awaiting result"}
              </span>
            )}
          </div>

          <p className="metric-uncertainty">
            {simulation ? (
              <>
                MC 95% CI{" "}
                <strong>
                  {powerCi}
                </strong>{" "}
                · SE <strong>{formatStandardError(simulation.powerStandardError)}</strong>
              </>
            ) : (
              <>Monte Carlo 95% CI and SE appear after the run.</>
            )}
          </p>

          <Meter
            value={simulation ? simulation.power : null}
            interval={powerInterval}
            max={1}
            target={HARDENING_TARGETS.power}
            tone={powerTone}
            ariaLabel={
              simulation
                ? `Statistical power ${formatPercent(simulation.power)} with 95 percent Monte Carlo interval ${powerCi}, target ${formatPercent(HARDENING_TARGETS.power, 0)}`
                : "Statistical power not yet simulated"
            }
          />

          <p className="metric-copy">
            Two-sided rejections when d = {params.assumedEffectSize.toFixed(2)} at α ={" "}
            {params.alphaThreshold.toFixed(3)}. Confounding can raise both rates.
          </p>
        </article>

        <article className={`card metric-card metric-${type1Tone}`}>
          <div className="metric-head">
            <span className="eyebrow">
              <TriangleAlert size={13} strokeWidth={1.8} aria-hidden="true" />
              False-positive rate · Type I
            </span>
            <span className="chip chip-quiet">
              ceiling {type1CeilingLabel}
            </span>
          </div>

          <div className="metric-value-row">
            <span className="metric-value">
              {simulation ? formatPercent(simulation.type1Error, 2) : "—"}
            </span>
            {simulation ? (
              <span className={`metric-verdict verdict-${type1Tone}`}>
                {type1Tone === "ok"
                  ? type1Borderline
                    ? "Borderline (CI crosses ceiling)"
                    : "Within ceiling"
                  : "Exceeds ceiling"}
              </span>
            ) : (
              <span className="metric-verdict verdict-idle">
                {loading ? "Running…" : error ? "Unavailable" : "Awaiting result"}
              </span>
            )}
          </div>

          <p className="metric-uncertainty">
            {simulation ? (
              <>
                MC 95% CI{" "}
                <strong>
                  {type1Ci}
                </strong>{" "}
                · SE <strong>{formatStandardError(simulation.type1StandardError)}</strong>
              </>
            ) : (
              <>Monte Carlo 95% CI and SE appear after the run.</>
            )}
          </p>

          <Meter
            value={simulation ? simulation.type1Error : null}
            interval={type1Interval}
            max={0.15}
            target={type1Ceiling}
            tone={type1Tone}
            ariaLabel={
              simulation
                ? `Type I error rate ${formatPercent(simulation.type1Error, 2)} with 95 percent Monte Carlo interval ${type1Ci}, ceiling ${formatPercent(type1Ceiling, 2)}`
                : "Type I error rate not yet simulated"
            }
          />

          <p className="metric-copy">
            Share of null-effect experiments falsely declared significant. Higher alpha, edge drift,
            or unblocked batches inflate this rate.
          </p>
        </article>
      </div>

      <div className="metrics-meta">
        <span className="metrics-meta-item">
          <CircleDashed size={12} aria-hidden="true" />
          Deterministic engine · 10,000 trials · {simulation ? `seed ${simulation.seed}` : "seed —"}
        </span>
        <span className="metrics-meta-item">
          Sampling uncertainty · 95% Wilson interval
        </span>
        <span className="metrics-meta-item">
          Generalized two-group 96-well plate model (independent biological units; no nested sub-replicates)
        </span>
        {loading ? (
          <span className="chip chip-warn">
            <LoaderCircle size={11} className="spin" aria-hidden="true" />
            {simulation ? "Showing last completed run" : "Simulating…"}
          </span>
        ) : null}
      </div>
    </section>
  );
}
