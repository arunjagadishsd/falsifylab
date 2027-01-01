import {
  INTERACTION_BINDING_MAX_ENTRIES,
  INTERACTION_BINDING_TTL_MS,
  REASONING_TIERS,
} from "./config";

interface InteractionBinding {
  model: string;
  ownerSessionId: string;
  createdAt: number;
}

const bindings = new Map<string, InteractionBinding>();

function isStoredReasoningModel(model: string): boolean {
  return REASONING_TIERS.some((tier) => tier.id === model && tier.store);
}

function evictOldestIfNeeded(): void {
  while (bindings.size > INTERACTION_BINDING_MAX_ENTRIES) {
    const oldest = bindings.keys().next();
    if (oldest.done) break;
    bindings.delete(oldest.value);
  }
}

/**
 * Bind a stored Interactions API id to both the model that created it and the
 * opaque browser session that requested it. Only IDs observed in successful
 * server responses enter this registry.
 */
export function registerStoredInteraction(
  id: string,
  model: string,
  ownerSessionId: string,
  now = Date.now(),
): void {
  if (typeof id !== "string" || id.trim().length === 0 || id.length > 512) return;
  if (!ownerSessionId) return;
  if (!isStoredReasoningModel(model)) return;
  if (bindings.has(id)) bindings.delete(id);
  bindings.set(id, { model, ownerSessionId, createdAt: now });
  evictOldestIfNeeded();
}

/**
 * Return the raw interaction id only when the client presents an id previously
 * issued by this server to the same browser session for the same stored model
 * that is about to be called. Arbitrary, copied, or cross-model IDs are never
 * forwarded to the SDK.
 */
export function resolveStoredContinuation(
  previousInteractionId: string | undefined,
  previousModel: string | undefined,
  currentModel: string,
  currentStore: boolean,
  currentSessionId: string,
  now = Date.now(),
): string | null {
  if (!previousInteractionId || !previousModel || !currentSessionId) return null;
  if (!currentStore) return null;
  if (!isStoredReasoningModel(previousModel)) return null;
  if (previousModel !== currentModel) return null;
  const binding = bindings.get(previousInteractionId);
  if (!binding) return null;
  if (binding.model !== previousModel || binding.model !== currentModel) return null;
  if (binding.ownerSessionId !== currentSessionId) return null;
  if (now - binding.createdAt > INTERACTION_BINDING_TTL_MS || binding.createdAt > now + 60_000) {
    bindings.delete(previousInteractionId);
    return null;
  }
  return previousInteractionId;
}

export function resetContinuationRegistry(): void {
  bindings.clear();
}
