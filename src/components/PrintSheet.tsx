"use client";

import { gateIdGroups } from "@/lib/contracts";
import type {
  AuditResult,
  GateId,
  GateGroup,
  IntegrityGate,
  ProtocolStep,
  Telemetry,
} from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import {
  getFinalHardenedTurn,
  makeHardeningSnapshot,
  summarizeAuditGates,
} from "./workbench-model";
import { buildComparisonRows } from "./verification-rows";
import {
  STEP_DIFF_LABELS,
  buildBaselineToFinalDiff,
  type StepDiffKind,
  type StepDiffRow,
} from "./print-diff";
import {
  CACHE_LABELS,
  GATE_GROUP_META,
  GATE_GROUP_ORDER,
  STAGE_META,
  formatGateId,
  formatPercent,
  formatTimestamp,
} from "./workbench-format";

function telemetrySummary(label: string, telemetry: Telemetry | null) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{telemetry?.modelId ?? "—"}</td>
      <td>{telemetry ? `${telemetry.latencyMs} ms` : "—"}</td>
      <td>{telemetry ? (CACHE_LABELS[telemetry.cacheStatus] ?? telemetry.cacheStatus) : "—"}</td>
      <td>{telemetry?.outputTokens ?? "—"}</td>
      <td>{telemetry?.interactionId ?? "—"}</td>
    </tr>
  );
}

export default function PrintSheet({ model }: { model: WorkbenchModel }) {
  const { experiment, hardening, audit, simulation, params, telemetry, gates, protocolSteps, mode } =
    model;

  const finalTurn = getFinalHardenedTurn(hardening);
  const currentSnapshot = simulation
    ? makeHardeningSnapshot(params, simulation, audit.result)
    : null;
  const before = hardening.baseline ?? currentSnapshot;
  const after = finalTurn?.after ?? null;
  const rows = buildComparisonRows(before, after);

  const sortedTurns = [...hardening.turns]
    .filter((turn) => turn.turn <= hardening.maxTurns)
    .sort((a, b) => a.turn - b.turn);

  const auditForPrint: AuditResult | null = finalTurn?.gateAudit ?? audit.result;
  const auditSourceLabel = finalTurn
    ? finalTurn.gateAudit
      ? `Final hardened turn ${finalTurn.turn} audit`
      : "Final hardened turn audit unavailable — not scored"
    : audit.result
      ? "Current workbench audit"
      : "No Decision 2 audit recorded";

  const gateLiteList: {
    id: GateId;
    group: GateGroup;
    label: string;
    kind: IntegrityGate["kind"] | null;
  }[] =
    gates.length > 0
      ? gates.map((gate: IntegrityGate) => ({
          id: gate.id,
          group: gate.group,
          label: gate.label,
          kind: gate.kind,
        }))
      : GATE_GROUP_ORDER.flatMap((group) =>
          (gateIdGroups[group] as readonly GateId[]).map((id) => ({
            id,
            group,
            label: formatGateId(id),
            kind: null,
          })),
        );
  const gateLabelMap = new Map<GateId, string>();
  for (const gate of gateLiteList) gateLabelMap.set(gate.id, gate.label);

  const auditSummary = auditForPrint ? summarizeAuditGates(auditForPrint) : null;
  const auditResultMap = new Map<GateId, { passed: boolean; value: number; applicable: boolean }>();
  if (auditForPrint) {
    for (const gate of auditForPrint.gates) {
      auditResultMap.set(gate.gateId, {
        passed: gate.passed,
        value: gate.value,
        applicable: gate.applicable !== false,
      });
    }
  }

  const groupStats = GATE_GROUP_ORDER.map((group) => {
    const groupGates = gateLiteList.filter((gate) => gate.group === group);
    const scored = groupGates.filter((gate) => {
      const entry = auditResultMap.get(gate.id);
      return entry !== undefined && entry.applicable;
    });
    const passed = scored.filter((gate) => auditResultMap.get(gate.id)?.passed).length;
    return { group, total: groupGates.length, scored: scored.length, passed };
  });

  const baselineSteps: readonly ProtocolStep[] = experiment.protocolSteps;
  const diffRows: StepDiffRow[] = finalTurn
    ? buildBaselineToFinalDiff(baselineSteps, finalTurn.protocolSteps)
    : [];
  const diffCounts: Record<StepDiffKind, number> = {
    inserted: 0,
    changed: 0,
    unchanged: 0,
    removed: 0,
  };
  for (const row of diffRows) diffCounts[row.kind] += 1;
  const referenceSteps: readonly ProtocolStep[] = protocolSteps;

  const recordTimestamp =
    hardening.finishedAt ?? hardening.startedAt ?? audit.lastRunAt ?? null;

  return (
    <article className="print-sheet" aria-label="Printable verification record">
      <header className="print-header">
        <div className="print-brand">
          <span className="print-logo" aria-hidden="true">
            FL
          </span>
          <div>
            <p className="print-kicker">FalsifyLab · Preclinical protocol falsification</p>
            <h1>Verification record &amp; hardened protocol diff</h1>
          </div>
        </div>
        <div className="print-record-meta">
          <span>Record timestamp: {formatTimestamp(recordTimestamp)}</span>
          <span>Source: {mode === "custom" ? "Custom Methods" : "Curated preset"}</span>
        </div>
      </header>

      {!finalTurn ? (
        <p className="print-notice">
          No verified hardening turn is recorded in this session. The comparison and protocol steps
          below reflect the current workbench state only; the “After hardening” column is empty on
          purpose.
        </p>
      ) : null}

      <section className="print-section">
        <h2>1 · Protocol under test</h2>
        <dl className="print-facts">
          <div>
            <dt>Title</dt>
            <dd>{experiment.title}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{experiment.sourceName ?? (mode === "custom" ? "Pasted / uploaded Methods" : "Curated preset")}</dd>
          </div>
          <div>
            <dt>Planted / catalogued flaws</dt>
            <dd>{experiment.flaws.length > 0 ? experiment.flaws.join("; ") : "None catalogued; see gate audit."}</dd>
          </div>
          <div>
            <dt>Baseline simulation</dt>
            <dd>
              {before
                ? `${before.trials.toLocaleString("en-US")} trials · seed ${before.seed} · d = ${before.params.assumedEffectSize.toFixed(2)} · n = ${before.params.replicatesPerGroup}/group · α = ${before.params.alphaThreshold.toFixed(3)} · edge drift ${before.params.edgeEffectDriftPct}% · pipetting ±${before.params.pipettingVariancePct}% · randomized ${before.params.randomizedLayout ? "yes" : "no"} · blocked ${before.params.blockedByBatch ? "yes" : "no"} · exclude edge ${before.params.excludeEdgeWells ? "yes" : "no"} · correction ${before.params.multipleTestingCorrection}`
                : "No completed baseline simulation recorded."}
            </dd>
          </div>
          {finalTurn?.after ? (
            <div>
              <dt>Final hardened simulation</dt>
              <dd>
                Turn {finalTurn.turn} · {finalTurn.after.trials.toLocaleString("en-US")} trials · seed{" "}
                {finalTurn.after.seed} · d = {finalTurn.after.params.assumedEffectSize.toFixed(2)} · n ={" "}
                {finalTurn.after.params.replicatesPerGroup}/group · α ={" "}
                {finalTurn.after.params.alphaThreshold.toFixed(3)} · edge drift{" "}
                {finalTurn.after.params.edgeEffectDriftPct}% · pipetting ±
                {finalTurn.after.params.pipettingVariancePct}% · randomized{" "}
                {finalTurn.after.params.randomizedLayout ? "yes" : "no"} · blocked{" "}
                {finalTurn.after.params.blockedByBatch ? "yes" : "no"} · exclude edge{" "}
                {finalTurn.after.params.excludeEdgeWells ? "yes" : "no"} · correction{" "}
                {finalTurn.after.params.multipleTestingCorrection}
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="print-section">
        <h2>2 · Before / after verification summary</h2>
        <table className="print-table print-compare">
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col">Before</th>
              <th scope="col">After hardening</th>
              <th scope="col">Change</th>
              <th scope="col">Target</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{row.before}</td>
                <td>{row.after}</td>
                <td>{row.delta}</td>
                <td>{row.target}</td>
                <td>{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="print-section">
        <h2>3 · Decision 2 integrity scores</h2>
        <p className="print-sub">
          Audit source: {auditSourceLabel}.{" "}
          {auditSummary
            ? auditSummary.notApplicableGates > 0
              ? `Overall ${formatPercent(auditSummary.passRate, 1)} (${auditSummary.passedGates}/${auditSummary.totalApplicable} applicable gates passed · ${auditSummary.failedGates} failed · ${auditSummary.notApplicableGates} N/A).`
              : `Overall ${formatPercent(auditSummary.passRate, 1)} (${auditSummary.passedGates}/${auditSummary.totalApplicable} gates passed · ${auditSummary.failedGates} failed).`
            : "No gate pass rate is reported for the selected audit; missing audits are labelled, not scored as zero."}
        </p>
        <table className="print-table">
          <thead>
            <tr>
              <th scope="col">Gate group</th>
              <th scope="col">Passing</th>
              <th scope="col">Scored</th>
              <th scope="col">Group total</th>
            </tr>
          </thead>
          <tbody>
            {groupStats.map((stat) => (
              <tr key={stat.group}>
                <th scope="row">{GATE_GROUP_META[stat.group].label}</th>
                <td>{stat.scored > 0 ? stat.passed : "Not audited"}</td>
                <td>{stat.scored > 0 ? stat.scored : "—"}</td>
                <td>{stat.total}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {auditForPrint ? (
          <ul className="print-gate-grid">
            {gateLiteList.map((gate) => {
              const result = auditResultMap.get(gate.id);
              return (
                <li key={gate.id} className={result ? (result.passed ? "gate-pass" : "gate-fail") : "gate-pending"}>
                  <span className="print-gate-mark" aria-hidden="true">
                    {result ? (result.passed ? "PASS" : "FAIL") : "—"}
                  </span>
                  <span className="print-gate-label">{gate.label}</span>
                  <span className="print-gate-value">
                    {result
                      ? gate.kind === "score"
                        ? `${result.value.toFixed(1)}/3`
                        : gate.kind === "noul"
                          ? `${Math.round(result.value * 100)}%`
                          : result.value <= 1
                            ? `${Math.round(result.value * 100)}%`
                            : `${result.value.toFixed(1)}/3`
                      : "not audited"}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="print-muted">No gate-level Decision 2 results were recorded for this record.</p>
        )}
      </section>

      <section className="print-section">
        <h2>4 · Interactions API turn trace</h2>
        {sortedTurns.length === 0 ? (
          <p className="print-muted">
            No hardening turns recorded. Auto-harden protocol has not produced a verified turn in this
            session.
          </p>
        ) : (
          <table className="print-table print-turns">
            <thead>
              <tr>
                <th scope="col">Turn</th>
                <th scope="col">Model</th>
                <th scope="col">Latency</th>
                <th scope="col">Tokens out</th>
                <th scope="col">Cache</th>
                <th scope="col">Power</th>
                <th scope="col">Type-I</th>
                <th scope="col">Integrity</th>
                <th scope="col">Outcome</th>
                <th scope="col">Interaction ID</th>
              </tr>
            </thead>
            <tbody>
              {sortedTurns.map((turn) => (
                <tr key={turn.turn}>
                  <th scope="row">{turn.turn}</th>
                  <td>{turn.modelId ?? "—"}</td>
                  <td>{turn.latencyMs !== null ? `${turn.latencyMs} ms` : "—"}</td>
                  <td>{turn.outputTokens ?? "—"}</td>
                  <td>{turn.cacheStatus ? (CACHE_LABELS[turn.cacheStatus] ?? turn.cacheStatus) : "—"}</td>
                  <td>{turn.after ? formatPercent(turn.after.power, 1) : "Pending"}</td>
                  <td>{turn.after ? formatPercent(turn.after.type1Error, 2) : "Pending"}</td>
                  <td>
                    {!turn.after
                      ? "Pending"
                      : turn.after.integrity
                        ? `${formatPercent(turn.after.integrity.passRate, 0)} (${turn.after.integrity.passedGates}/${turn.after.integrity.totalGates})`
                        : "Not audited"}
                  </td>
                  <td>
                    {turn.status === "error"
                      ? `Error${turn.error ? `: ${turn.error}` : ""}`
                      : turn.status === "running"
                        ? "Running"
                        : turn.status === "rejected"
                          ? turn.duplicate
                            ? "Duplicate — not applied"
                            : "Not applied — passing gates lost"
                          : turn.convergence?.converged
                            ? "Converged"
                            : "Targets not all met"}
                  </td>
                  <td className="print-mono-break">{turn.interactionId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sortedTurns.some((turn) => turn.notes.length > 0) ? (
          <ul className="print-notes">
            {sortedTurns.flatMap((turn) =>
              turn.notes.map((note, index) => (
                <li key={`${turn.turn}-${index}`}>
                  Turn {turn.turn}: {note}
                </li>
              )),
            )}
          </ul>
        ) : null}
        {hardening.stopReason ? <p className="print-sub">{hardening.stopReason}</p> : null}
      </section>

      <section className="print-section">
        <h2>
          5 ·{" "}
          {finalTurn
            ? "Hardened protocol diff (original baseline → final proposal)"
            : "Current protocol steps"}
        </h2>
        {!finalTurn ? (
          <p className="print-muted">
            No hardened proposal is recorded; showing the baseline/current protocol steps for
            reference.
          </p>
        ) : (
          <>
            <p className="print-sub">
              <strong>
                Baseline → final (turn {finalTurn.turn}), matched by stepId:
              </strong>{" "}
              {baselineSteps.length} baseline step{baselineSteps.length === 1 ? "" : "s"} compared
              against {finalTurn.protocolSteps.length} final step
              {finalTurn.protocolSteps.length === 1 ? "" : "s"} — {diffCounts.changed} changed ·{" "}
              {diffCounts.inserted} inserted · {diffCounts.unchanged} unchanged ·{" "}
              {diffCounts.removed} removed. Baseline wording is taken from the original protocol (
              {experiment.sourceName ?? (mode === "custom" ? "compiled Methods" : "curated preset")}
              ); final wording is taken from turn {finalTurn.turn}.
            </p>
            {finalTurn.after ? (
              <p className="print-sub">
                <strong>Verified simulation metrics (turn {finalTurn.turn}, authoritative):</strong>{" "}
                Power {formatPercent(finalTurn.after.power, 1)} · Type-I{" "}
                {formatPercent(finalTurn.after.type1Error, 2)} · n ={" "}
                {finalTurn.after.params.replicatesPerGroup}/group · Integrity{" "}
                {finalTurn.after.integrity
                  ? `${formatPercent(finalTurn.after.integrity.passRate, 0)} (${finalTurn.after.integrity.passedGates}/${finalTurn.after.integrity.totalGates})`
                  : "Not audited"}
              </p>
            ) : null}
            {finalTurn.summary ? (
              <p className="print-sub">
                <strong>AI proposal note (unverified narrative — authoritative metrics are in Section 2):</strong>{" "}
                {finalTurn.summary}
                {finalTurn.turnRationale ? ` Rationale: ${finalTurn.turnRationale}` : ""}
              </p>
            ) : null}
          </>
        )}

        {finalTurn ? (
          diffRows.length === 0 ? (
            <p className="print-muted">No protocol steps recorded for the baseline or final protocol.</p>
          ) : (
            <ol className="print-diff">
              {diffRows.map((row, index) => (
                <li
                  key={`${row.kind}-${row.stepId}-${index}`}
                  className="print-diff-step"
                  data-diff-kind={row.kind}
                >
                  <div className="print-diff-head">
                    <span>
                      {STAGE_META[row.stage].index} · {STAGE_META[row.stage].label} · stepId{" "}
                      {row.stepId}
                    </span>
                    <span className="print-diff-action">{STEP_DIFF_LABELS[row.kind]}</span>
                  </div>

                  {row.kind === "changed" ? (
                    <>
                      <p className="print-diff-before">
                        <strong>Baseline wording:</strong> {row.baselineText}
                      </p>
                      <p className="print-diff-after">
                        <strong>Final wording (turn {finalTurn.turn}):</strong> {row.finalText}
                      </p>
                    </>
                  ) : null}

                  {row.kind === "unchanged" ? (
                    <p className="print-diff-after">
                      <strong>Unchanged wording (baseline = final):</strong> {row.baselineText}
                    </p>
                  ) : null}

                  {row.kind === "inserted" ? (
                    <p className="print-diff-after">
                      <strong>Inserted in final (no baseline step with this stepId):</strong>{" "}
                      {row.finalText}
                    </p>
                  ) : null}

                  {row.kind === "removed" ? (
                    <p className="print-diff-before">
                      <strong>Removed in final — baseline wording:</strong> {row.baselineText}
                    </p>
                  ) : null}

                  {row.mitigatesGateIds.length > 0 ? (
                    <p className="print-diff-gates">
                      Mitigates:{" "}
                      {row.mitigatesGateIds
                        .map((gateId) => gateLabelMap.get(gateId) ?? formatGateId(gateId))
                        .join(" · ")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )
        ) : referenceSteps.length === 0 ? (
          <p className="print-muted">No protocol steps recorded for this protocol.</p>
        ) : (
          <ol className="print-diff">
            {referenceSteps.map((step, index) => (
              <li key={`${step.stepId}-${index}`} className="print-diff-step">
                <div className="print-diff-head">
                  <span>
                    {STAGE_META[step.stage].index} · {STAGE_META[step.stage].label} · stepId{" "}
                    {step.stepId}
                  </span>
                  <span className="print-diff-action">Baseline reference</span>
                </div>
                <p className="print-diff-after">
                  <strong>Baseline wording:</strong> {step.hardenedText}
                </p>
                {step.mitigatesGateIds.length > 0 ? (
                  <p className="print-diff-gates">
                    Mitigates:{" "}
                    {step.mitigatesGateIds
                      .map((gateId) => gateLabelMap.get(gateId) ?? formatGateId(gateId))
                      .join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}

        {finalTurn && finalTurn.residualRisks.length > 0 ? (
          <div className="print-risks">
            <h3>Residual risks noted by the hardening model</h3>
            <ul>
              {finalTurn.residualRisks.map((risk, index) => (
                <li key={index}>{risk}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="print-section">
        <h2>6 · Observed runtime telemetry</h2>
        <table className="print-table print-telemetry">
          <thead>
            <tr>
              <th scope="col">Call</th>
              <th scope="col">Model observed</th>
              <th scope="col">Latency</th>
              <th scope="col">Cache</th>
              <th scope="col">Tokens out</th>
              <th scope="col">Interaction ID</th>
            </tr>
          </thead>
          <tbody>
            {telemetrySummary("Integrity audit", telemetry.audit)}
            {telemetrySummary("Hardening", telemetry.harden)}
            {telemetrySummary("Methods compile", telemetry.compile)}
          </tbody>
        </table>
        <p className="print-muted">
          Dashes indicate no observed response; no latency, model ID, or token count is simulated.
        </p>
      </section>

      <footer className="print-footer">
        <p>
          Preclinical methodology stress test only. Monte Carlo estimates are deterministic for the
          recorded spec and seed; integrity judgments are model-reported gate decisions. Not medical,
          clinical, or regulatory advice.
        </p>
        <p>Generated by FalsifyLab · zero-login preclinical reproducibility workbench</p>
      </footer>
    </article>
  );
}
