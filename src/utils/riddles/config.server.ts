import { Resource } from "sst";

export interface RiddleServerConfig {
  configured: boolean;
  workerUrl: string;
  wsBaseUrl: string;
  internalSecret: string;
  cookieSecret: string;
  wsTicketSecret: string;
}

function readResourceField(
  resourceName: string,
  field: "url" | "value",
): string | undefined {
  try {
    const bag = Resource as unknown as Record<
      string,
      Record<string, unknown> | undefined
    >;
    const entry = bag[resourceName];
    const value = entry?.[field];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

export function getRiddleConfig(): RiddleServerConfig {
  const isProd = process.env.NODE_ENV === "production";

  const rawWorkerUrl =
    readResourceField("RiddleWorker", "url") ??
    process.env.RIDDLE_WORKER_URL ??
    (isProd ? "" : "http://127.0.0.1:8787");

  const internalSecret =
    readResourceField("RiddleInternalSecret", "value") ??
    process.env.RIDDLE_INTERNAL_SECRET ??
    (isProd ? "" : "dev-riddle-internal-secret");

  const cookieSecret =
    readResourceField("RiddleCookieSecret", "value") ??
    process.env.RIDDLE_COOKIE_SECRET ??
    (isProd ? "" : "dev-riddle-cookie-secret");

  const wsTicketSecret =
    readResourceField("RiddleWsTicketSecret", "value") ??
    process.env.RIDDLE_WS_TICKET_SECRET ??
    internalSecret;

  const workerUrl = rawWorkerUrl.replace(/\/+$/, "");
  const configured = Boolean(workerUrl && internalSecret && cookieSecret);

  let wsBaseUrl = "";
  if (workerUrl) {
    try {
      const parsed = new URL(workerUrl);
      parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
      wsBaseUrl = parsed.origin;
    } catch {
      wsBaseUrl = "";
    }
  }

  return {
    configured,
    workerUrl,
    wsBaseUrl,
    internalSecret,
    cookieSecret,
    wsTicketSecret,
  };
}
