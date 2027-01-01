"use client";

import {
  ArrowRight,
  Download,
  FileJson,
  LoaderCircle,
  Printer,
  TriangleAlert,
} from "lucide-react";
import type { WorkbenchModel } from "./workbench-model";
import { getFinalHardenedTurn, makeHardeningSnapshot } from "./workbench-model";
import { buildComparisonRows } from "./verification-rows";
import { formatTimestamp } from "./workbench-format";

export default function VerificationRecord({ model }: { model: WorkbenchModel }) {
  const { hardening, audit, simulation, params, exportState, actions, designLocked } = model;
  const running = hardening.status === "running";
  const finalTurn = getFinalHardenedTurn(hardening);
  const currentSnapshot = simulation
    ? makeHardeningSnapshot(params, simulation, audit.result)
    : null;
  const before = hardening.baseline ?? currentSnapshot;
  const after = finalTurn?.after ?? null;
  const rows = buildComparisonRows(before, after);

  const exporting = exportState.status === "exporting";
  const exportDisabled = !exportState.canExport || exporting || running || designLocked;
  const exportTitle = running
    ? "Wait for the hardening loop to finish"
    : designLocked
      ? (model.designLockReason ?? "Applying proposal — export locked")
      : exporting
        ? "Preparing certificate…"
        : (exportState.disabledReason ?? "Download verification certificate JSON");

  const recordTimestamp =
    hardening.finishedAt ?? hardening.startedAt ?? audit.lastRunAt ?? exportState.lastExportedAt;
  const verifiedTurns = hardening.turns.filter(
    (turn) => turn.status === "verified" || turn.status === "failed",
  ).length;

  return (
    <section className="card record-card" aria-labelledby="record-title">
      <div className="record-head">
        <div className="record-copy">
          <span className="eyebrow">
            <FileJson size={13} strokeWidth={1.8} aria-hidden="true" />
            Verification record
          </span>
          <h2 id="record-title" className="record-title">
            Before / after, traceable to real runs.
          </h2>
          <p className="record-description">
            {finalTurn
              ? `Latest verified proposal: turn ${finalTurn.turn} of ${hardening.maxTurns}. ${
                  finalTurn.after.integrity
                    ? "Every figure below comes from a worker re-simulation and an observed Decision 2 audit."
                    : "The Decision 2 audit was unavailable for this turn and is labelled as not audited."
                }`
              : "Start Auto-harden protocol to populate the before/after comparison, turn trace, and hardened protocol diff."}
          </p>
        </div>

        <div className="record-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => void actions.exportCertificate()}
            disabled={exportDisabled}
            title={exportTitle}
          >
            {exporting ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <FileJson size={15} aria-hidden="true" />
            )}
            {exporting ? "Exporting…" : "Export certificate .json"}
            <Download size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => actions.printCertificate()}
            title="Print verification record, turn trace, and protocol diff"
          >
            <Printer size={14} aria-hidden="true" />
            Print comparison
          </button>
        </div>
      </div>

      {!exportState.canExport && exportState.disabledReason && !running ? (
        <p className="record-disabled-reason">{exportState.disabledReason}</p>
      ) : null}

      {exportState.error ? (
        <p className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          {exportState.error}
        </p>
      ) : null}

      {exportState.lastFilename ? (
        <p className="record-export-note" role="status">
          Last export: <strong>{exportState.lastFilename}</strong>
          {exportState.lastExportedAt
            ? ` · ${formatTimestamp(exportState.lastExportedAt)}`
            : ""}
        </p>
      ) : null}

      <div className="record-grid">
        <div className="compare-wrap">
          <table className="compare-table">
            <caption className="sr-only">
              Baseline and hardened protocol comparison with convergence targets
            </caption>
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Before</th>
                <th scope="col">After hardening</th>
                <th scope="col">Change</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={`compare-row compare-${row.tone}`}>
                  <th scope="row">
                    <span className="compare-label">{row.label}</span>
                    <span className="compare-note">{row.note}</span>
                  </th>
                  <td className="compare-before">{row.before}</td>
                  <td className="compare-after">
                    <ArrowRight size={12} aria-hidden="true" />
                    {row.after}
                  </td>
                  <td className="compare-delta">{row.delta}</td>
                  <td className="compare-target">{row.target}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="record-facts">
          <div>
            <dt>Protocol</dt>
            <dd>{model.experiment.title}</dd>
          </div>
          <div>
            <dt>Hardening turns verified</dt>
            <dd>
              {verifiedTurns} / {hardening.maxTurns}
            </dd>
          </div>
          <div>
            <dt>Latest interaction ID</dt>
            <dd className="mono-break">{finalTurn?.interactionId ?? "—"}</dd>
          </div>
          <div>
            <dt>Latest serving model</dt>
            <dd className="mono-break">{finalTurn?.modelId ?? "—"}</dd>
          </div>
          <div>
            <dt>Record timestamp</dt>
            <dd>{formatTimestamp(recordTimestamp)}</dd>
          </div>
        </dl>
      </div>

      <p className="record-disclaimer">
        Preclinical methodology stress test only. Monte Carlo estimates are deterministic for the
        recorded seed and spec; integrity judgments are model-reported gate decisions. Not medical,
        clinical, or regulatory advice.
      </p>
    </section>
  );
}
