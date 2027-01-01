import { randomBytes } from "node:crypto";

export const SESSION_COOKIE_NAME = "falsifylab_session";
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export interface RequestSession {
  sessionId: string;
  isNew: boolean;
}

function parseCookieHeader(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name && value && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

/**
 * Resolve a browser-bound opaque session token from the HttpOnly cookie, or
 * generate a new random token when absent or malformed.
 */
export function resolveRequestSession(request: Request): RequestSession {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const existing = cookies.get(SESSION_COOKIE_NAME);
  if (existing && SESSION_TOKEN_PATTERN.test(existing)) {
    return { sessionId: existing, isNew: false };
  }
  return {
    sessionId: randomBytes(32).toString("base64url"),
    isNew: true,
  };
}

export function buildSessionCookieHeader(sessionId: string, request: Request): string {
  let secure = false;
  try {
    secure = new URL(request.url).protocol === "https:";
  } catch {
    secure = false;
  }
  return `${SESSION_COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function attachSessionCookie(
  response: Response,
  session: RequestSession,
  request: Request,
): Response {
  if (!session.isNew) return response;
  response.headers.append("set-cookie", buildSessionCookieHeader(session.sessionId, request));
  return response;
}
