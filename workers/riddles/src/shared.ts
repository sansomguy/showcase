import type { Env, ResolvedEnv, WsTicketPayload } from "./types";

const LEADING_ARTICLES = /^(a|an|the|my|your|our)\s+/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const LOCATION_HINT: DurableObjectLocationHint = "oc";

export function normalizeGuess(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.replace(LEADING_ARTICLES, "").trim();
}

export function normalizeForLeakCheck(input: string): string {
  return input
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length];
}

export function matchesAnswer(
  guess: string,
  canonical: string,
  aliases: string[],
): boolean {
  const normGuess = normalizeGuess(guess);
  if (!normGuess) return false;

  const candidates = [canonical, ...aliases]
    .map(normalizeGuess)
    .filter(Boolean);

  for (const target of candidates) {
    if (normGuess === target) return true;
    const isSingleWord = !target.includes(" ") && !normGuess.includes(" ");
    const allowTypo =
      (isSingleWord && target.length >= 5) || target.length >= 7;
    if (
      allowTypo &&
      Math.abs(normGuess.length - target.length) <= 1 &&
      levenshtein(normGuess, target) <= 1
    ) {
      return true;
    }
  }
  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function containsAnswerLeak(
  text: string,
  canonical: string,
  aliases: string[],
): boolean {
  const haystack = normalizeForLeakCheck(text);
  if (!haystack) return false;

  const terms = new Set<string>();
  const normCanonical = normalizeGuess(canonical);
  if (normCanonical) {
    terms.add(normCanonical);
    const rawCanonical = normalizeForLeakCheck(canonical);
    if (rawCanonical) terms.add(rawCanonical);
  }
  for (const alias of aliases) {
    const normAlias = normalizeGuess(alias);
    if (normAlias.length >= 3) {
      terms.add(normAlias);
    }
  }

  for (const term of terms) {
    const escaped = escapeRegex(term);
    if (term.length < 3) {
      if (new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(haystack)) return true;
      continue;
    }
    // Catch exact word boundary matches and simple plurals for single-word answers
    if (!term.includes(" ") && term.length >= 4) {
      if (new RegExp(`\\b${escaped}(s|es)?\\b`).test(haystack)) return true;
    } else if (new RegExp(`\\b${escaped}\\b`).test(haystack)) {
      return true;
    }
  }

  return false;
}

export function normalizeIpPrefix(rawIp: string): string {
  let value = rawIp.trim();
  if (!value) return "unknown";

  // CloudFront-Viewer-Address can be "1.2.3.4:54321" or "[2001:db8::1]:54321"
  if (value.startsWith("[")) {
    const closing = value.indexOf("]");
    if (closing !== -1) {
      value = value.slice(1, closing);
    }
  } else if (value.includes(":") && value.indexOf(":") === value.lastIndexOf(":")) {
    value = value.slice(0, value.indexOf(":"));
  }

  // IPv6: normalize to /64 prefix to prevent host-bit rotation bypass
  if (value.includes(":")) {
    const expanded = expandIpv6(value);
    if (expanded) {
      return `${expanded.slice(0, 4).join(":")}::/64`;
    }
  }

  return value.toLowerCase();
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

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function sha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(message));
  return toHex(digest);
}

export async function hmacSha256Hex(
  secret: string,
  message: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function base64UrlDecodeToString(input: string): string | null {
  try {
    const padded = input
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(input.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

export function parseSstSecret(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { value?: unknown };
    return typeof parsed.value === "string" && parsed.value.length > 0
      ? parsed.value
      : undefined;
  } catch {
    return undefined;
  }
}

function requireNamespace<T extends Rpc.DurableObjectBranded>(
  primary: DurableObjectNamespace<T> | undefined,
  fallback: DurableObjectNamespace<T> | undefined,
  label: string,
): DurableObjectNamespace<T> {
  const ns = primary ?? fallback;
  if (!ns) {
    throw new Error(`Missing Durable Object binding: ${label}`);
  }
  return ns;
}

export function resolveWorkerEnv(env: Env): ResolvedEnv {
  return {
    LEVEL_SESSION: requireNamespace(
      env.LEVEL_SESSION,
      env.LevelSession,
      "LEVEL_SESSION / LevelSession",
    ),
    LADDER_REGISTRY: requireNamespace(
      env.LADDER_REGISTRY,
      env.LadderRegistry,
      "LADDER_REGISTRY / LadderRegistry",
    ),
    QUOTA_GATE: requireNamespace(
      env.QUOTA_GATE,
      env.QuotaGate,
      "QUOTA_GATE / QuotaGate",
    ),
    DRAFT_WORKSHOP: requireNamespace(
      env.DRAFT_WORKSHOP,
      env.DraftWorkshop,
      "DRAFT_WORKSHOP / DraftWorkshop",
    ),
    GLOBAL_BUDGET: requireNamespace(
      env.GLOBAL_BUDGET,
      env.GlobalBudget,
      "GLOBAL_BUDGET / GlobalBudget",
    ),
    RIDDLE_EDGE_LIMIT: env.RIDDLE_EDGE_LIMIT ?? env.RiddleEdgeLimit,
    OPENCODE_GO_API_KEY:
      env.OPENCODE_GO_API_KEY ||
      parseSstSecret(env.SST_RESOURCE_OpencodeGoApiKey),
    OPENCODE_GO_MODEL: env.OPENCODE_GO_MODEL,
    OPENCODE_GO_BASE_URL: env.OPENCODE_GO_BASE_URL,
    OPENCODE_GO_MOCK: env.OPENCODE_GO_MOCK,
    RIDDLE_INTERNAL_SECRET:
      env.RIDDLE_INTERNAL_SECRET ||
      parseSstSecret(env.SST_RESOURCE_RiddleInternalSecret) ||
      "",
    RIDDLE_WS_TICKET_SECRET:
      env.RIDDLE_WS_TICKET_SECRET ||
      parseSstSecret(env.SST_RESOURCE_RiddleWsTicketSecret),
    GLOBAL_LIMIT_5H: env.GLOBAL_LIMIT_5H,
    GLOBAL_LIMIT_24H: env.GLOBAL_LIMIT_24H,
  };
}

export function getTicketSecret(env: Env | ResolvedEnv): string {
  const raw = env as Env;
  const ticketSecret =
    raw.RIDDLE_WS_TICKET_SECRET ||
    parseSstSecret(raw.SST_RESOURCE_RiddleWsTicketSecret);
  if (ticketSecret) return ticketSecret;
  return (
    raw.RIDDLE_INTERNAL_SECRET ||
    parseSstSecret(raw.SST_RESOURCE_RiddleInternalSecret) ||
    ""
  );
}

export async function verifyWsTicket(
  ticket: string | null,
  secret: string,
  expectedRiddleId: string,
  expectedIpHash: string,
  now = Date.now(),
): Promise<{ ok: true; payload: WsTicketPayload } | { ok: false; status: 401 | 403; reason: string }> {
  if (!ticket) {
    return { ok: false, status: 401, reason: "missing_ticket" };
  }
  const parts = ticket.split(".");
  if (parts.length !== 2) {
    return { ok: false, status: 401, reason: "malformed_ticket" };
  }

  const [payloadB64, providedSig] = parts;
  const expectedSig = await hmacSha256Hex(secret, payloadB64);
  if (!timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, status: 401, reason: "invalid_signature" };
  }

  const rawJson = base64UrlDecodeToString(payloadB64);
  if (!rawJson) {
    return { ok: false, status: 401, reason: "invalid_payload" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, status: 401, reason: "invalid_json" };
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as WsTicketPayload).riddleId !== "string" ||
    typeof (parsed as WsTicketPayload).ipHash !== "string" ||
    typeof (parsed as WsTicketPayload).cookieHash !== "string" ||
    typeof (parsed as WsTicketPayload).exp !== "number"
  ) {
    return { ok: false, status: 401, reason: "invalid_claims" };
  }

  const payload = parsed as WsTicketPayload;
  if (payload.exp <= now) {
    return { ok: false, status: 401, reason: "expired_ticket" };
  }
  if (payload.riddleId !== expectedRiddleId) {
    return { ok: false, status: 403, reason: "riddle_mismatch" };
  }
  if (!timingSafeEqual(payload.ipHash, expectedIpHash)) {
    return { ok: false, status: 403, reason: "ip_mismatch" };
  }

  return { ok: true, payload };
}

export async function hashDraftKey(
  prompt: string,
  canonicalAnswer: string,
): Promise<string> {
  const canonical = `${prompt.trim().replace(/\s+/g, " ").toLowerCase()}::${normalizeGuess(canonicalAnswer)}`;
  return sha256Hex(canonical);
}

export function buildTitlePreview(prompt: string): string {
  const compact = prompt.replace(/\s+/g, " ").trim();
  if (compact.length <= 54) return compact;
  return `${compact.slice(0, 51).trimEnd()}…`;
}

export function formatAuthorHandle(cookieHash: string): string {
  const suffix = cookieHash.slice(0, 4).toUpperCase();
  return `Author #${suffix}`;
}

export function formatShadeHandle(index: number): string {
  return `Shade #${String(index).padStart(2, "0")}`;
}
