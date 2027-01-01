import { MAX_OVERLOAD_RETRIES, RETRY_BASE_DELAY_MS, RETRY_MAX_DELAY_MS } from "./config";

export type ApiErrorCode =
  | "invalid_request"
  | "unconfigured"
  | "unavailable"
  | "invalid_response"
  | "unsupported_input";

export class ApiFailure extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(code: ApiErrorCode, message: string, status = statusForCode(code)) {
    super(message);
    this.name = "ApiFailure";
    this.code = code;
    this.status = status;
  }
}

export function statusForCode(code: ApiErrorCode): number {
  switch (code) {
    case "invalid_request":
      return 400;
    case "unconfigured":
      return 503;
    case "unavailable":
      return 503;
    case "invalid_response":
      return 502;
    case "unsupported_input":
      return 413;
  }
}

export function getErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
  }
  const code = record.code;
  if (typeof code === "number" && Number.isInteger(code)) return code;
  if (typeof code === "string" && /^\d{3}$/.test(code)) return Number(code);

  const nested = record.error;
  if (nested && typeof nested === "object") {
    const nestedRecord = nested as Record<string, unknown>;
    for (const key of ["status", "statusCode", "code"]) {
      const value = nestedRecord[key];
      if (typeof value === "number" && Number.isInteger(value)) return value;
      if (key === "code" && typeof value === "string" && /^\d{3}$/.test(value)) return Number(value);
    }
  }
  const response = record.response;
  if (response && typeof response === "object") {
    const status = (response as Record<string, unknown>).status;
    if (typeof status === "number" && Number.isInteger(status)) return status;
  }
  return null;
}

function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") parts.push(record.message);
    if (typeof record.body === "string") parts.push(record.body.slice(0, 2000));
    if (typeof record.code === "string") parts.push(record.code);
    const nested = record.error;
    if (nested && typeof nested === "object") {
      const nestedRecord = nested as Record<string, unknown>;
      if (typeof nestedRecord.message === "string") parts.push(nestedRecord.message);
      if (typeof nestedRecord.status === "string") parts.push(nestedRecord.status);
      if (typeof nestedRecord.code === "string") parts.push(nestedRecord.code);
    }
  } else if (typeof error === "string") {
    parts.push(error);
  }
  return parts.join(" ").toLowerCase();
}

/**
 * Only a clear unsupported/unavailable model response triggers skipping a tier
 * without quota retries. Generic malformed-request 400s are not misclassified.
 */
export function isClearUnsupportedModelError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 404) return true;
  if (status !== 400) return false;
  const text = collectErrorText(error);
  if (
    /model[_ -]?not[_ -]?found|unsupported[_ -]?model|model[_ -]?not[_ -]?supported/.test(text)
  ) {
    return true;
  }
  if (/\bmodels?\b/.test(text) && /(not found|not supported|unsupported|unavailable|not available|does not exist|unknown|not enabled|invalid)/.test(text)) {
    return true;
  }
  if (/(unsupported|unknown|invalid|not found)\b/.test(text) && /\bmodels?\b/.test(text)) {
    return true;
  }
  return false;
}

export function isRetryableOverload(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 429 || status === 503;
}

export function isAuthError(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 401 || status === 403;
}

export function jitteredBackoffMs(retryNumber: number, random: () => number = Math.random): number {
  const attempt = Math.max(0, retryNumber - 1);
  const ceiling = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** attempt);
  const jittered = Math.floor(ceiling * (0.5 + random() * 0.5));
  return Math.max(1, jittered);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function toOutputTokens(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

export function maxOverloadRetries(): number {
  return MAX_OVERLOAD_RETRIES;
}
