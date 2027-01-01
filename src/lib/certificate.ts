import type { AuditRequest, AuditResult, SimulationResult, Telemetry } from "./contracts";
import { validateCrossStepConsistency } from "./protocol-consistency";
import {
  effectiveType1Ceiling,
  hardeningThresholds,
  meetsThresholds,
  type HardeningHistory,
} from "./protocol-loop";

interface CertificateEvidence {
  request: AuditRequest;
  result: SimulationResult;
  audit: AuditResult | null;
  auditTelemetry: Telemetry | null;
  compileTelemetry: Telemetry | null;
  history: HardeningHistory | null;
}

export function makeCertificate(evidence: CertificateEvidence) {
  const consistencyIssues = validateCrossStepConsistency(
    evidence.request.params,
    evidence.request.protocolSteps,
  );
  return {
    format: "falsifylab-verification-certificate",
    version: 1,
    issuedAt: new Date().toISOString(),
    scope:
      "Generalized two-group 96-well plate Monte Carlo model (independent biological units per group; does not model nested technical sub-replicates or assay-specific kinetics) and AI judgments about documented methodology when available. Proposed safeguards describe procedures for a future study. Experimental validity requires empirical evidence.",
    criteria: {
      ...hardeningThresholds,
      maxType1Error: effectiveType1Ceiling(evidence.request.params.alphaThreshold),
      alphaThreshold: evidence.request.params.alphaThreshold,
    },
    consistencyIssues,
    outcome: evidence.audit
      ? consistencyIssues.length === 0 &&
        meetsThresholds(evidence.result, evidence.audit, evidence.request.params)
        ? "modeled-thresholds-met"
        : "modeled-thresholds-unmet"
      : "simulation-only",
    ...evidence,
  };
}

export function downloadCertificate(evidence: CertificateEvidence) {
  const certificate = makeCertificate(evidence);
  const url = URL.createObjectURL(new Blob([JSON.stringify(certificate, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  const phase =
    evidence.history && evidence.history.turns.length > 0 ? "hardened" : "baseline";
  link.download = `falsifylab-${evidence.request.presetId}-${phase}-certificate.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return link.download;
}
