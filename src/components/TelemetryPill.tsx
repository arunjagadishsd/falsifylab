import { Cpu, RefreshCw, TriangleAlert } from "lucide-react";
import type { Telemetry } from "@/lib/contracts";
import type { WorkbenchModel } from "./workbench-model";
import { PRIMARY_AUDIT_MODEL, PRIMARY_HARDEN_MODEL } from "./workbench-model";
import { CACHE_LABELS, formatModelRole } from "./workbench-format";

interface TelemetryRowProps {
  label: string;
  primaryModel: string;
  telemetry: Telemetry | null;
  note?: string;
  expectZeroOutput?: boolean;
}

function TelemetryRow({
  label,
  primaryModel,
  telemetry,
  note,
  expectZeroOutput = false,
}: TelemetryRowProps) {
  const role = formatModelRole(telemetry?.modelId ?? null, primaryModel);
  return (
    <div className="telemetry-row">
      <div className="telemetry-row-head">
        <span className="telemetry-row-label">{label}</span>
        {telemetry === null ? (
          <span className="chip chip-quiet">Awaiting call</span>
        ) : role?.isFallback ? (
          <span className="chip chip-warn">Fallback</span>
        ) : (
          <span className="chip chip-cobalt">Observed</span>
        )}
      </div>
      <dl className="telemetry-fields">
        <div>
          <dt>Model</dt>
          <dd>{telemetry?.modelId ?? "—"}</dd>
        </div>
        <div>
          <dt>Latency</dt>
          <dd>{telemetry ? `${telemetry.latencyMs} ms` : "—"}</dd>
        </div>
        <div>
          <dt>Cache</dt>
          <dd>{telemetry ? (CACHE_LABELS[telemetry.cacheStatus] ?? telemetry.cacheStatus) : "—"}</dd>
        </div>
        <div>
          <dt>Output tokens</dt>
          <dd>
            {telemetry === null
              ? "—"
              : telemetry.outputTokens === null
                ? "—"
                : expectZeroOutput && telemetry.outputTokens === 0
                  ? "0 ✓"
                  : `${telemetry.outputTokens}`}
          </dd>
        </div>
        <div className="telemetry-field-wide">
          <dt>Interaction ID</dt>
          <dd>{telemetry?.interactionId ?? "—"}</dd>
        </div>
      </dl>
      {note ? <p className="telemetry-note">{note}</p> : null}
    </div>
  );
}

const SERVICE_LABELS: Record<WorkbenchModel["serviceStatus"]["state"], string> = {
  unknown: "Not checked",
  checking: "Checking…",
  ready: "Service ready",
  degraded: "Degraded",
  unconfigured: "Not configured",
  offline: "Offline",
};

export default function TelemetryPill({ model }: { model: WorkbenchModel }) {
  const { telemetry, serviceStatus, actions } = model;
  const latest = telemetry.audit ?? telemetry.harden ?? telemetry.compile;
  const latestCore = latest
    ? `${latest.modelId} · ${latest.latencyMs} ms`
    : "no call observed";
  const latestExtra = latest
    ? ` · ${CACHE_LABELS[latest.cacheStatus] ?? latest.cacheStatus} · out ${latest.outputTokens ?? "—"}`
    : "";

  const tone =
    serviceStatus.state === "unconfigured" ||
    serviceStatus.state === "offline" ||
    serviceStatus.state === "degraded"
      ? "warn"
      : latest
        ? "live"
        : "idle";

  return (
    <details className="telemetry-pill">
      <summary aria-label="Observed model telemetry and service status">
        <span className={`signal-dot signal-${tone}`} aria-hidden="true" />
        <Cpu size={13} strokeWidth={1.8} aria-hidden="true" />
        <span className="telemetry-summary-label">Telemetry</span>
        <span className="telemetry-summary-value">
          {latestCore}
          {latestExtra ? <span className="telemetry-summary-extra">{latestExtra}</span> : null}
        </span>
      </summary>
      <div className="telemetry-panel" role="region" aria-label="Telemetry details">
        <div className="telemetry-panel-head">
          <span className="eyebrow">Observed runtime telemetry</span>
          <button
            type="button"
            className="icon-button"
            onClick={() => void actions.refreshStatus()}
            disabled={serviceStatus.state === "checking"}
            aria-label="Refresh service status"
            title="Refresh service status"
          >
            <RefreshCw
              size={13}
              aria-hidden="true"
              className={serviceStatus.state === "checking" ? "spin" : undefined}
            />
          </button>
        </div>

        <div className={`service-line service-${serviceStatus.state}`}>
          {serviceStatus.state === "ready" ? (
            <span className="signal-dot signal-live" aria-hidden="true" />
          ) : (
            <TriangleAlert size={13} aria-hidden="true" />
          )}
          <div>
            <strong>{SERVICE_LABELS[serviceStatus.state]}</strong>
            <span className="service-message">
              {serviceStatus.message ?? "Service status has not been reported by the runtime yet."}
            </span>
          </div>
        </div>

        <TelemetryRow
          label="Integrity audit call"
          primaryModel={PRIMARY_AUDIT_MODEL}
          telemetry={telemetry.audit}
          expectZeroOutput
          note="Decision call: probability judgments only."
        />
        <TelemetryRow
          label="Hardening call"
          primaryModel={PRIMARY_HARDEN_MODEL}
          telemetry={telemetry.harden}
        />
        <TelemetryRow
          label="Methods compile call"
          primaryModel={PRIMARY_HARDEN_MODEL}
          telemetry={telemetry.compile}
        />

        <p className="telemetry-footnote">
          Only observed responses from the runtime are shown. A dash means no value has been
          observed yet — no simulated model IDs, latency, or token counts.
        </p>
      </div>
    </details>
  );
}
