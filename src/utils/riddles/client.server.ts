import { mintWsTicket, resolveRequestIdentity } from "./auth.server";
import { getRiddleConfig } from "./config.server";
import type { BootstrapPayload, WsConnectionInfo } from "./schemas";

function buildHeaders(setCookieHeader: string | null): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
  });
  if (setCookieHeader) {
    headers.append("Set-Cookie", setCookieHeader);
  }
  return headers;
}

export function buildNotConfiguredResponse(
  setCookieHeader: string | null = null,
): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: "not_configured",
      message:
        "The Riddle Chamber Worker is not connected yet. Run `pnpm dev:riddles-worker` locally or complete the Cloudflare deploy.",
    }),
    { status: 503, headers: buildHeaders(setCookieHeader) },
  );
}

export async function proxyRiddleRequest(
  request: Request,
  workerPath: string,
  opts: {
    method: "GET" | "POST";
    body?: unknown;
    search?: string;
    attachWsFor?: "bootstrap";
  },
): Promise<Response> {
  const config = getRiddleConfig();
  if (!config.configured) {
    return buildNotConfiguredResponse();
  }

  const identity = resolveRequestIdentity(request, config);
  const query = opts.search ? `?${opts.search}` : "";
  const targetUrl = `${config.workerUrl}/internal/${workerPath}${query}`;

  const upstreamHeaders = new Headers({
    "x-internal-auth": config.internalSecret,
    "x-ip-hash": identity.ipHash,
    "x-cookie-hash": identity.cookieHash,
  });

  let serializedBody: string | undefined;
  if (opts.method === "POST" && opts.body !== undefined) {
    upstreamHeaders.set("Content-Type", "application/json");
    serializedBody = JSON.stringify(opts.body);
  }

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method: opts.method,
      headers: upstreamHeaders,
      body: serializedBody,
      signal: AbortSignal.timeout(workerPath.endsWith("/contribute") ? 55_000 : 18_000),
    });
  } catch {
    return new Response(
      JSON.stringify({
        ok: false,
        error: "worker_unreachable",
        message:
          "Cannot reach the Riddle Chamber Worker. Make sure `pnpm dev:riddles-worker` is running on port 8787.",
      }),
      { status: 503, headers: buildHeaders(identity.setCookieHeader) },
    );
  }

  const text = await upstream.text();
  if (upstream.ok && opts.attachWsFor && config.wsBaseUrl) {
    try {
      const data = JSON.parse(text) as BootstrapPayload;
      const riddleId = data.activeLevel?.riddleId;
      if (riddleId) {
        const ws: WsConnectionInfo = {
          wsUrl: `${config.wsBaseUrl}/ws/level/${encodeURIComponent(riddleId)}`,
          wsTicket: mintWsTicket(config, {
            riddleId,
            ipHash: identity.ipHash,
            cookieHash: identity.cookieHash,
          }),
        };
        return new Response(JSON.stringify({ ...data, ws }), {
          status: upstream.status,
          headers: buildHeaders(identity.setCookieHeader),
        });
      }
    } catch {
      // Fall through with original response body
    }
  }

  return new Response(text, {
    status: upstream.status,
    headers: buildHeaders(identity.setCookieHeader),
  });
}

export function issueWsTicketResponse(
  request: Request,
  riddleId: string,
): Response {
  const config = getRiddleConfig();
  if (!config.configured || !config.wsBaseUrl) {
    return buildNotConfiguredResponse();
  }
  const identity = resolveRequestIdentity(request, config);
  const ws: WsConnectionInfo = {
    wsUrl: `${config.wsBaseUrl}/ws/level/${encodeURIComponent(riddleId)}`,
    wsTicket: mintWsTicket(config, {
      riddleId,
      ipHash: identity.ipHash,
      cookieHash: identity.cookieHash,
    }),
  };
  return new Response(JSON.stringify(ws), {
    status: 200,
    headers: buildHeaders(identity.setCookieHeader),
  });
}
