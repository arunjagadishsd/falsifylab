import type { CSSProperties } from "react";
import { Activity, CircleDashed, LoaderCircle, TriangleAlert } from "lucide-react";
import type { WorkbenchModel } from "./workbench-model";
import { HARDENING_TARGETS } from "./workbench-model";
import {
  formatMonteCarloCi,
  formatPercent,
  formatStandardError,
} from "./workbench-format";

interface MeterProps {
  value: number | null;
  standardError: number | null;
  max: number;
  target: number;
  tone: "ok" | "bad" | "idle";
  ariaLabel: string;
}

function Meter({ value, standardError, max, target, tone, ariaLabel }: MeterProps) {
  if (value === null) {
    return (
      <div className="meter meter-idle" role="img" aria-label={ariaLabel}>
        <span className="meter-track" />
        <span className="meter-target" style={{ left: `${(target / max) * 100}%` }} />
      </div>
    );
  }
  const clamped = Math.min(1, Math.max(0, value / max));
  const ciLow = standardError === null ? value : Math.max(0, value - 1.96 * standardError);
  const ciHigh = standardError === null ? value : Math.min(max, value + 1.96 * standardError);
  const ciLeft = Math.min(1, Math.max(0, ciLow / max)) * 100;
  const ciWidth = Math.max(0.8, ((ciHigh - ciLow) / max) * 100);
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

  const powerTone =
    simulation === null ? "idle" : simulation.power >= HARDENING_TARGETS.power ? "ok" : "bad";
  const type1Tone =
    simulation === null ? "idle" : simulation.type1Error <= HARDENING_TARGETS.type1Error ? "ok" : "bad";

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
                {powerTone === "ok" ? "On target" : "Below target"}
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
                  {formatMonteCarloCi(simulation.power, simulation.powerStandardError)}
                </strong>{" "}
                · SE <strong>{formatStandardError(simulation.powerStandardError)}</strong>
              </>
            ) : (
              <>Monte Carlo 95% CI and SE appear after the run.</>
            )}
          </p>

          <Meter
            value={simulation ? simulation.power : null}
            standardError={simulation ? simulation.powerStandardError : null}
            max={1}
            target={HARDENING_TARGETS.power}
            tone={powerTone}
            ariaLabel={
              simulation
                ? `Statistical power ${formatPercent(simulation.power)} with 95 percent Monte Carlo interval ${formatMonteCarloCi(simulation.power, simulation.powerStandardError)}; target ${formatPercent(HARDENING_TARGETS.power, 0)}`
                : "Statistical power not yet simulated"
            }
          />

          <p className="metric-copy">
            Share of {simulation ? simulation.trials.toLocaleString("en-US") : "10,000"} seeded
            experiments that detect a true effect of d = {params.assumedEffectSize.toFixed(2)} at α ={" "}
            {params.alphaThreshold.toFixed(3)}.
          </p>
        </article>

        <article className={`card metric-card metric-${type1Tone}`}>
          <div className="metric-head">
            <span className="eyebrow">
              <TriangleAlert size={13} strokeWidth={1.8} aria-hidden="true" />
              False-positive rate · Type I
            </span>
            <span className="chip chip-quiet">
              ceiling ≤ {formatPercent(HARDENING_TARGETS.type1Error, 2)}
            </span>
          </div>

          <div className="metric-value-row">
            <span className="metric-value">
              {simulation ? formatPercent(simulation.type1Error, 2) : "—"}
            </span>
            {simulation ? (
              <span className={`metric-verdict verdict-${type1Tone}`}>
                {type1Tone === "ok" ? "Within ceiling" : "Exceeds ceiling"}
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
                  {formatMonteCarloCi(simulation.type1Error, simulation.type1StandardError, 2)}
                </strong>{" "}
                · SE <strong>{formatStandardError(simulation.type1StandardError)}</strong>
              </>
            ) : (
              <>Monte Carlo 95% CI and SE appear after the run.</>
            )}
          </p>

          <Meter
            value={simulation ? simulation.type1Error : null}
            standardError={simulation ? simulation.type1StandardError : null}
            max={0.15}
            target={HARDENING_TARGETS.type1Error}
            tone={type1Tone}
            ariaLabel={
              simulation
                ? `Type I error rate ${formatPercent(simulation.type1Error, 2)} with 95 percent Monte Carlo interval ${formatMonteCarloCi(simulation.type1Error, simulation.type1StandardError, 2)}; ceiling ${formatPercent(HARDENING_TARGETS.type1Error, 2)}`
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
          Uncertainty = Monte Carlo standard error, normal 95% interval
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
