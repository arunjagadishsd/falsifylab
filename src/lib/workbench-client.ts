import {
  auditEnvelopeSchema, protocolEnvelopeSchema,
  type AuditEnvelope, type AuditRequest, type HardenRequest, type ProtocolEnvelope,
} from "./contracts";

type Envelope = AuditEnvelope | ProtocolEnvelope;

async function post<T extends Envelope>(
  route: string,
  body: unknown,
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success || (!response.ok && parsed.data.ok)) {
    throw new Error("The server returned an unreadable response. Retry the request.");
  }
  return parsed.data;
}

export const auditProtocol = (request: AuditRequest, signal?: AbortSignal) =>
  post("/api/audit-integrity", request, auditEnvelopeSchema, signal);

export const proposeHardening = (request: HardenRequest, signal?: AbortSignal) =>
  post("/api/harden-protocol", request, protocolEnvelopeSchema, signal);

export const compileMethods = (methodsText: string, signal?: AbortSignal) =>
  post("/api/compile-methods", { methodsText }, protocolEnvelopeSchema, signal);
