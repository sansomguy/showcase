import { createFileRoute } from "@tanstack/react-router";
import {
  issueWsTicketResponse,
  proxyRiddleRequest,
} from "~/utils/riddles/client.server";
import {
  ContributionBodySchema,
  GuessBodySchema,
  HintBodySchema,
} from "~/utils/riddles/schemas";

function badRequest(message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: "bad_request", message }), {
    status: 400,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, private",
    },
  });
}

function notFound(): Response {
  return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, private",
    },
  });
}

function normalizeSplat(raw: string | undefined): string {
  return (raw ?? "").replace(/^\/+|\/+$/g, "");
}

async function parseBody<T>(
  request: Request,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: badRequest("Expected JSON request body.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, response: badRequest("Request payload failed validation.") };
  }
  return { ok: true, data: parsed.data };
}

export const Route = createFileRoute("/api/riddles/$")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const splat = normalizeSplat(params._splat);

        if (splat === "bootstrap") {
          return proxyRiddleRequest(request, "bootstrap", {
            method: "GET",
            attachWsFor: "bootstrap",
          });
        }

        return notFound();
      },
      POST: async ({ request, params }) => {
        const splat = normalizeSplat(params._splat);

        const guessMatch = splat.match(/^levels\/([A-Za-z0-9-]+)\/guess$/);
        if (guessMatch) {
          const parsed = await parseBody(request, GuessBodySchema);
          if (!parsed.ok) return parsed.response;
          return proxyRiddleRequest(request, `levels/${guessMatch[1]}/guess`, {
            method: "POST",
            body: parsed.data,
          });
        }

        const hintMatch = splat.match(/^levels\/([A-Za-z0-9-]+)\/hint$/);
        if (hintMatch) {
          const parsed = await parseBody(request, HintBodySchema);
          if (!parsed.ok) return parsed.response;
          return proxyRiddleRequest(request, `levels/${hintMatch[1]}/hint`, {
            method: "POST",
            body: parsed.data,
          });
        }

        const ticketMatch = splat.match(/^levels\/([A-Za-z0-9-]+)\/ticket$/);
        if (ticketMatch) {
          return issueWsTicketResponse(request, ticketMatch[1]);
        }

        const resultAction = splat.match(
          /^levels\/([A-Za-z0-9-]+)\/(give-up|continue|contribute)$/,
        );
        if (resultAction) {
          if (resultAction[2] !== "contribute") {
            return proxyRiddleRequest(request, splat, { method: "POST" });
          }
          const parsed = await parseBody(request, ContributionBodySchema);
          if (!parsed.ok) return parsed.response;
          return proxyRiddleRequest(request, splat, {
            method: "POST",
            body: parsed.data,
          });
        }

        return notFound();
      },
    },
  },
});
