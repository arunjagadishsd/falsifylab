"use client";

import { useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  CircleCheck,
  FileText,
  LoaderCircle,
  TriangleAlert,
  Upload,
} from "lucide-react";
import type { WorkbenchModel } from "./workbench-model";
import { PRIMARY_HARDEN_MODEL } from "./workbench-model";
import { formatModelRole } from "./workbench-format";

const MIN_CHARS = 20;
const MAX_CHARS = 12_000;

export default function MethodsIntake({ model }: { model: WorkbenchModel }) {
  const { compile, actions, designLocked, designLockReason, mode } = model;
  const [methodsText, setMethodsText] = useState("");
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const trimmedLength = methodsText.trim().length;
  const compiling = compile.status === "loading";
  const disabled = designLocked || compiling;

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".txt") && !lower.endsWith(".md")) {
      setLocalError("Only .txt and .md Methods files are supported. For a PDF, paste the extracted text.");
      event.target.value = "";
      return;
    }
    if (file.size > 250_000) {
      setLocalError("File is larger than 250 KB. Trim to 12,000 characters of Methods prose.");
      event.target.value = "";
      return;
    }
    try {
      const text = await file.text();
      setMethodsText(text);
      setSourceName(file.name);
      setLocalError(null);
    } catch {
      setLocalError("Could not read that file as text. Paste the Methods prose instead.");
      event.target.value = "";
    }
  }

  function handleCompile() {
    const trimmed = methodsText.trim();
    if (trimmed.length < MIN_CHARS) {
      setLocalError(`Paste at least ${MIN_CHARS} characters of Methods prose (currently ${trimmed.length}).`);
      return;
    }
    if (trimmed.length > MAX_CHARS) {
      setLocalError(`Methods text is ${trimmed.length.toLocaleString("en-US")} characters; trim to ${MAX_CHARS.toLocaleString("en-US")} or fewer.`);
      return;
    }
    setLocalError(null);
    void actions.compileMethods({ methodsText: trimmed, sourceName });
  }

  function clearInput() {
    setMethodsText("");
    setSourceName(null);
    setLocalError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const charTone =
    trimmedLength > MAX_CHARS ? "over" : trimmedLength >= MIN_CHARS ? "ok" : "under";
  const compileTelemetry = compile.telemetry;
  const compileRole = formatModelRole(compileTelemetry?.modelId ?? null, PRIMARY_HARDEN_MODEL);

  return (
    <section className="card methods-card" aria-labelledby="methods-intake-title">
      <div className="card-topline">
        <span className="eyebrow" id="methods-intake-title">
          <FileText size={13} strokeWidth={1.8} aria-hidden="true" />
          Custom Methods intake
        </span>
        <span className="chip chip-quiet">paste · .txt · .md</span>
      </div>

      <p className="methods-intro">
        {mode === "custom"
          ? "A custom protocol is loaded. Paste or upload different Methods to replace it."
          : "Compile your own Methods prose into a clamped simulation spec, then stress-test it like a preset."}
      </p>

      {designLocked ? (
        <p className="lock-banner" role="status">
          {designLockReason ?? "Applying hardened proposal — Methods intake is locked."}
        </p>
      ) : null}

      <fieldset className="methods-fieldset" disabled={designLocked}>
        <legend className="sr-only">Paste or upload Methods prose</legend>

        <label className="sr-only" htmlFor="methods-textarea">
          Methods prose
        </label>
        <textarea
          id="methods-textarea"
          className="methods-textarea"
          rows={5}
          value={methodsText}
          spellCheck={false}
          placeholder="Paste preclinical Methods: plate layout, replicates per group, controls, randomization, blinding, readout, and analysis plan…"
          aria-describedby="methods-char-count methods-file-hint"
          onChange={(event) => {
            setMethodsText(event.target.value);
            if (localError) setLocalError(null);
          }}
        />

        <div className="methods-meta-row">
          <span id="methods-char-count" className={`char-count char-${charTone}`}>
            {methodsText.length.toLocaleString("en-US")} / {MAX_CHARS.toLocaleString("en-US")} chars
          </span>
          {sourceName ? (
            <button type="button" className="text-button" onClick={clearInput} disabled={compiling}>
              Clear {sourceName}
            </button>
          ) : (
            <span className="methods-source">
              {sourceName ?? (mode === "custom" ? "Unsaved edit" : "No file attached")}
            </span>
          )}
        </div>

        <div className="methods-actions">
          <label className="file-picker">
            <Upload size={13} aria-hidden="true" />
            <span>Upload .txt / .md</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              onChange={(event) => void handleFile(event)}
              aria-describedby="methods-file-hint"
            />
          </label>
          <button
            type="button"
            className="primary-button primary-button-compact"
            onClick={handleCompile}
            disabled={disabled}
          >
            {compiling ? (
              <LoaderCircle size={14} className="spin" aria-hidden="true" />
            ) : (
              <FileText size={14} aria-hidden="true" />
            )}
            {compiling ? "Compiling…" : "Compile methods"}
          </button>
        </div>
        <p className="methods-hint" id="methods-file-hint">
          20–12,000 characters. UTF-8 text or Markdown only; PDFs are not parsed here. Out-of-range
          values are clamped before the local engine runs.
        </p>
      </fieldset>

      {localError ? (
        <p className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          {localError}
        </p>
      ) : null}

      {compile.error && compile.status === "error" ? (
        <div className="inline-alert inline-alert-coral" role="alert">
          <TriangleAlert size={13} aria-hidden="true" />
          <div>
            <strong>
              {compile.errorCode === "unconfigured"
                ? "Compile unavailable: model not configured."
                : "Methods compile failed."}
            </strong>
            <span>{compile.error}</span>
          </div>
        </div>
      ) : null}

      {compile.status === "success" && compile.summary ? (
        <div className="compile-result" role="status">
          <div className="compile-result-head">
            <span className="eyebrow eyebrow-cobalt">
              <CircleCheck size={12} aria-hidden="true" />
              Compiled{compile.sourceName ? ` · ${compile.sourceName}` : ""}
              {compile.sourceChars ? ` · ${compile.sourceChars.toLocaleString("en-US")} chars` : ""}
            </span>
            {compileRole ? (
              <span className={`chip ${compileRole.isFallback ? "chip-warn" : "chip-cobalt"}`}>
                {compileRole.isFallback ? "Fallback" : "Primary"}
              </span>
            ) : null}
          </div>
          <p className="compile-summary">{compile.summary}</p>
          {compile.warnings.length > 0 ? (
            <ul className="compile-warnings">
              {compile.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {compileTelemetry ? (
            <p className="compile-telemetry">
              {compileTelemetry.modelId} · {compileTelemetry.latencyMs} ms ·{" "}
              {compileTelemetry.outputTokens === null ? "—" : `${compileTelemetry.outputTokens} out`}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
