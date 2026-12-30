import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { RiddleServerConfig } from "./config.server";

const COOKIE_NAME = "rid_session";
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const WS_TICKET_TTL_MS = 60_000;

export interface RequestIdentity {
  ipHash: string;
  cookieHash: string;
  sessionId: string;
  setCookieHeader: string | null;
}

function hmacHex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function expandIpv6(ip: string): string[] | null {
  const parts = ip.split("::");
  if (parts.length > 2) return null;

  const head = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const tail =
    parts.length === 2 && parts[1] ? parts[1].split(":").filter(Boolean) : [];

  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;

  const full =
    parts.length === 2
      ? [...head, ...new Array<string>(missing).fill("0"), ...tail]
      : head;

  if (full.length !== 8) return null;
  return full.map((segment) => segment.toLowerCase().padStart(4, "0"));
}

export function normalizeIpPrefix(rawIp: string): string {
  let value = rawIp.trim();
  if (!value) return "unknown";

  if (value.startsWith("[")) {
    const closing = value.indexOf("]");
    if (closing !== -1) value = value.slice(1, closing);
  } else if (
    value.includes(":") &&
    value.indexOf(":") === value.lastIndexOf(":")
  ) {
    value = value.slice(0, value.indexOf(":"));
  }

  if (value.includes(":")) {
    const expanded = expandIpv6(value);
    if (expanded) {
      return `${expanded.slice(0, 4).join(":")}::/64`;
    }
  }

  return value.toLowerCase();
}

function extractViewerIp(request: Request): string {
  // CloudFront-Viewer-Address is overwritten at the edge and cannot be spoofed
  const cfViewer = request.headers.get("CloudFront-Viewer-Address");
  if (cfViewer) return cfViewer;

  if (process.env.NODE_ENV !== "production") {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0];
  }

  return "127.0.0.1";
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function resolveRequestIdentity(
  request: Request,
  config: RiddleServerConfig,
): RequestIdentity {
  const viewerIp = normalizeIpPrefix(extractViewerIp(request));
  const ipHash = hmacHex(config.wsTicketSecret, viewerIp);

  const rawCookie = parseCookieValue(request.headers.get("cookie"), COOKIE_NAME);
  let sessionId: string | null = null;
  if (rawCookie) {
    const dot = rawCookie.indexOf(".");
    if (dot > 0) {
      const candidateId = rawCookie.slice(0, dot);
      const candidateSig = rawCookie.slice(dot + 1);
      const expectedSig = hmacHex(config.cookieSecret, candidateId);
      if (safeEqualHex(candidateSig, expectedSig)) {
        sessionId = candidateId;
      }
    }
  }

  let setCookieHeader: string | null = null;
  if (!sessionId) {
    sessionId = randomUUID();
    const sig = hmacHex(config.cookieSecret, sessionId);
    const url = new URL(request.url);
    const secureFlag =
      url.protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https"
        ? "; Secure"
        : "";
    setCookieHeader = `${COOKIE_NAME}=${encodeURIComponent(
      `${sessionId}.${sig}`,
    )}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_SECONDS}${secureFlag}`;
  }

  const cookieHash = hmacHex(config.cookieSecret, sessionId);
  return { ipHash, cookieHash, sessionId, setCookieHeader };
}

export function mintWsTicket(
  config: RiddleServerConfig,
  params: { riddleId: string; ipHash: string; cookieHash: string },
): string {
  const payload = Buffer.from(
    JSON.stringify({
      riddleId: params.riddleId,
      ipHash: params.ipHash,
      cookieHash: params.cookieHash,
      exp: Date.now() + WS_TICKET_TTL_MS,
    }),
    "utf8",
  ).toString("base64url");
  const sig = hmacHex(config.wsTicketSecret, payload);
  return `${payload}.${sig}`;
}
