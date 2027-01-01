import { createHash } from "node:crypto";
import type { AuditResult, HardenedProtocolResponse } from "../contracts";
import { AUDIT_CACHE_MAX_ENTRIES, PROTOCOL_CACHE_MAX_ENTRIES } from "./config";

export class ContentLruCache<T> {
  private readonly entries = new Map<string, T>();

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error("maxEntries must be a positive integer");
    }
  }

  get(key: string): T | undefined {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key) as T;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeForCanonicalJson);
  if (value !== null && typeof value === "object") {
    const output: Record<string, unknown> = {};
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) output[key] = normalizeForCanonicalJson(entry);
    }
    return output;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeForCanonicalJson(value));
}

export function contentHash(namespace: string, value: unknown): string {
  return createHash("sha256")
    .update(namespace)
    .update("\n")
    .update(canonicalJson(value))
    .digest("hex");
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface LiveResult<T> {
  data: T;
  modelId: string;
  outputTokens: number | null;
  interactionId: string | null;
}

export interface CacheRecord<T> {
  data: T;
  modelId: string;
  outputTokens: number | null;
}

export type CacheStatus = "miss" | "hit" | "shared" | "bypass";

export interface CacheOutcome<T> {
  result: LiveResult<T>;
  cacheStatus: CacheStatus;
}

interface WithContentCacheOptions<T> {
  cacheable: boolean;
  cacheKey?: string;
  cache: ContentLruCache<CacheRecord<T>>;
  inflight: Map<string, Promise<LiveResult<T>>>;
  compute: () => Promise<LiveResult<T>>;
}

/**
 * Content-addressed LRU cache with in-flight coalescing. Stateful interaction
 * IDs are never stored in the cache and are stripped from shared responses so
 * one user's stored interaction cannot be revealed or continued by another.
 */
export async function withContentCache<T>(
  options: WithContentCacheOptions<T>,
): Promise<CacheOutcome<T>> {
  const { cacheable, cacheKey, cache, inflight, compute } = options;
  if (!cacheable || !cacheKey) {
    return { result: await compute(), cacheStatus: "bypass" };
  }

  const cached = cache.get(cacheKey);
  if (cached) {
    return {
      result: {
        data: cloneJson(cached.data),
        modelId: cached.modelId,
        outputTokens: cached.outputTokens,
        interactionId: null,
      },
      cacheStatus: "hit",
    };
  }

  const existing = inflight.get(cacheKey);
  if (existing) {
    const shared = await existing;
    return {
      result: {
        data: cloneJson(shared.data),
        modelId: shared.modelId,
        outputTokens: shared.outputTokens,
        interactionId: null,
      },
      cacheStatus: "shared",
    };
  }

  const promise = (async () => {
    const live = await compute();
    cache.set(cacheKey, {
      data: cloneJson(live.data),
      modelId: live.modelId,
      outputTokens: live.outputTokens,
    });
    return live;
  })();
  inflight.set(cacheKey, promise);

  try {
    const live = await promise;
    return { result: live, cacheStatus: "miss" };
  } finally {
    inflight.delete(cacheKey);
  }
}

export const auditCache = new ContentLruCache<CacheRecord<AuditResult>>(AUDIT_CACHE_MAX_ENTRIES);
export const protocolCache = new ContentLruCache<CacheRecord<HardenedProtocolResponse>>(
  PROTOCOL_CACHE_MAX_ENTRIES,
);
export const auditInflight = new Map<string, Promise<LiveResult<AuditResult>>>();
export const protocolInflight = new Map<string, Promise<LiveResult<HardenedProtocolResponse>>>();
