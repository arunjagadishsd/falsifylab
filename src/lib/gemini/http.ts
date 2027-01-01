import type { ZodType } from "zod";
import { MAX_BODY_BYTES, noStoreHeaders } from "./config";
import { ApiFailure, statusForCode, type ApiErrorCode } from "./errors";
import type { Telemetry } from "../contracts";

export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new ApiFailure("invalid_request", "Invalid Content-Length header.");
    }
    if (Number(contentLength) > maxBytes) {
      throw new ApiFailure("unsupported_input", "Request body is too large.", 413);
    }
  }

  if (!request.body) {
    throw new ApiFailure("invalid_request", "Request body is required.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiFailure("unsupported_input", "Request body is too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    throw new ApiFailure("invalid_request", "Request body is required.");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ApiFailure("invalid_request", "Request body must be valid UTF-8.");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiFailure("invalid_request", "Request body must be valid JSON.");
  }
}

export function parseRequestBody<T>(schema: ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (!issue) {
    throw new ApiFailure("invalid_request", `${label} is invalid.`);
  }
  const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
  const detail = `${path}: ${issue.message}`.slice(0, 240);
  throw new ApiFailure("invalid_request", `${label} is invalid: ${detail}`);
}

export function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

export function successResponse<T>(data: T, telemetry: Telemetry): Response {
  return Response.json(
    { ok: true, data, telemetry },
    { status: 200, headers: noStoreHeaders() },
  );
}

export function errorResponse(code: ApiErrorCode, message: string, status?: number): Response {
  const resolvedStatus = status ?? statusForCode(code);
  return Response.json(
    { ok: false, code, message },
    { status: resolvedStatus, headers: noStoreHeaders() },
  );
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiFailure) {
    return errorResponse(error.code, error.message, error.status);
  }
  return errorResponse(
    "unavailable",
    "The server could not complete this request. Please retry shortly.",
    500,
  );
}
