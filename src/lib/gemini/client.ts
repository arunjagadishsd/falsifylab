import "server-only";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_API_VERSION, SDK_REQUEST_TIMEOUT_MS } from "./config";
import { ApiFailure } from "./errors";

export function isGeminiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.GEMINI_API_KEY;
  return typeof value === "string" && value.trim().length > 0;
}

export function requireGeminiApiKey(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.GEMINI_API_KEY;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ApiFailure(
      "unconfigured",
      "Gemini API is not configured on the server. Set GEMINI_API_KEY and restart.",
      503,
    );
  }
  return value.trim();
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: GEMINI_API_VERSION,
    httpOptions: { timeout: SDK_REQUEST_TIMEOUT_MS },
  });
}

export interface SdkAttemptOptions {
  timeout_ms: number;
  maxRetries: number;
  signal: AbortSignal;
}

export interface SdkAttempt {
  options: SdkAttemptOptions;
  run: <T>(operation: Promise<T>) => Promise<T>;
  clear: () => void;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (
    typeof timer === "object" &&
    timer !== null &&
    "unref" in timer &&
    typeof (timer as { unref?: unknown }).unref === "function"
  ) {
    (timer as { unref: () => void }).unref();
  }
}

/**
 * Finite per-call timeout signal plus a hard race guard so even a transport that
 * ignores AbortSignal cannot exceed the allotted time slice. SDK-internal
 * retries are disabled so retry and cascade behavior stays bounded and local.
 */
export function createSdkAttempt(timeoutMs: number): SdkAttempt {
  const boundedTimeout = Math.max(1, Math.floor(timeoutMs));
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        Object.assign(new Error("Gemini request timed out."), {
          name: "TimeoutError",
        }),
      );
    }, boundedTimeout);
    unrefTimer(timer);
  });
  return {
    options: {
      timeout_ms: boundedTimeout,
      maxRetries: 0,
      signal: controller.signal,
    },
    run: <T>(operation: Promise<T>) => Promise.race([operation, guard]),
    clear: () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
