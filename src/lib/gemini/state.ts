import { auditCache, auditInflight, protocolCache, protocolInflight } from "./cache";
import { resetContinuationRegistry } from "./continuation";

/** Clears in-memory caches, in-flight entries, and continuation bindings. */
export function resetGeminiRuntimeState(): void {
  auditCache.clear();
  protocolCache.clear();
  auditInflight.clear();
  protocolInflight.clear();
  resetContinuationRegistry();
}
