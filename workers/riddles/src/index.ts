import { z } from "zod";
import { DraftWorkshop } from "./cells/draft-workshop";
import { GlobalBudget } from "./cells/global-budget";
import { LadderRegistry } from "./cells/ladder-registry";
import { LevelSession } from "./cells/level-session";
import { QuotaGate } from "./cells/quota-gate";
import {
  getTicketSecret,
  hmacSha256Hex,
  LOCATION_HINT,
  normalizeIpPrefix,
  resolveWorkerEnv,
  timingSafeEqual,
  verifyWsTicket,
} from "./shared";
import type { Env, ResolvedEnv } from "./types";

export { DraftWorkshop, GlobalBudget, LadderRegistry, LevelSession, QuotaGate };

const GuessBodySchema = z.object({
  guess: z.string().min(1).max(120),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

const HintBodySchema = z.object({
  question: z.string().min(3).max(280),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

const GenerateBodySchema = z.object({
  theme: z.string().max(120).optional(),
  instruction: z.string().max(280).optional(),
  currentPrompt: z.string().max(600).optional(),
  currentAnswer: z.string().max(60).optional(),
});

const VerifyBodySchema = z.object({
  prompt: z.string().trim().min(10).max(600),
  canonicalAnswer: z.string().trim().min(1).max(60),
});
const ContributionBodySchema = VerifyBodySchema.extend({
  action: z.enum(["check", "review", "publish"]),
  authorContext: z.string().trim().max(400).optional(),
});


function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, private",
    },
  });
}

async function readJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: json({ error: "Invalid JSON body." }, 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: json(
        { error: "Invalid request payload.", issues: parsed.error.issues },
        400,
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

function getRegistry(env: ResolvedEnv) {
  return env.LADDER_REGISTRY.getByName("registry:global", {
    locationHint: LOCATION_HINT,
  });
}

function getLevel(env: ResolvedEnv, riddleId: string) {
  return env.LEVEL_SESSION.getByName(`level:${riddleId}`, {
    locationHint: LOCATION_HINT,
  });
}

function getQuota(env: ResolvedEnv, ipHash: string) {
  return env.QUOTA_GATE.getByName(`ip:${ipHash}`, {
    locationHint: LOCATION_HINT,
  });
}

function getDraft(env: ResolvedEnv, cookieHash: string) {
  return env.DRAFT_WORKSHOP.getByName(`draft:${cookieHash}`, {
    locationHint: LOCATION_HINT,
  });
}

function getBudget(env: ResolvedEnv) {
  return env.GLOBAL_BUDGET.getByName("budget:global", {
    locationHint: LOCATION_HINT,
  });
}

async function handleWsUpgrade(
  request: Request,
  env: ResolvedEnv,
  riddleId: string,
  url: URL,
): Promise<Response> {
  const secret = getTicketSecret(env);
  if (!secret) {
    return json({ error: "Worker secrets are not configured." }, 500);
  }

  const rawIp = request.headers.get("CF-Connecting-IP") || "127.0.0.1";
  const ipHash = await hmacSha256Hex(secret, normalizeIpPrefix(rawIp));

  if (env.RIDDLE_EDGE_LIMIT) {
    const allowed = await env.RIDDLE_EDGE_LIMIT.limit({ key: ipHash });
    if (!allowed.success) {
      return json({ error: "Too many connection attempts." }, 429);
    }
  }

  const ticket = url.searchParams.get("ticket");
  const verification = await verifyWsTicket(ticket, secret, riddleId, ipHash);
  if (!verification.ok) {
    return json(
      { error: verification.reason },
      verification.status,
    );
  }

  const allowedLevel = await getRegistry(env).canAccessLevel(
    verification.payload.cookieHash,
    riddleId,
  );
  if (!allowedLevel) {
    return json(
      {
        error: "level_locked",
        message: "Complete the current level before advancing.",
      },
      403,
    );
  }

  const headers = new Headers(request.headers);
  headers.set("x-ws-cookie-hash", verification.payload.cookieHash);
  headers.set("x-ws-ip-hash", verification.payload.ipHash);
  const forwarded = new Request(request.url, {
    method: request.method,
    headers,
  });
  return getLevel(env, riddleId).fetch(forwarded);
}

export default {
  async fetch(request: Request, rawEnv: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/health") {
      return json({ ok: true });
    }

    const env = resolveWorkerEnv(rawEnv);

    // Direct WebSocket upgrade path from browser -> Cloudflare Edge -> LevelSession DO
    const wsMatch = path.match(/^\/ws\/level\/([A-Za-z0-9-]+)$/);
    if (wsMatch && request.method === "GET") {
      return handleWsUpgrade(request, env, wsMatch[1], url);
    }

    // All /internal/* routes require the shared BFF secret
    if (!path.startsWith("/internal/")) {
      return json({ error: "Not found" }, 404);
    }

    const authHeader = request.headers.get("x-internal-auth") ?? "";
    if (
      !env.RIDDLE_INTERNAL_SECRET ||
      !timingSafeEqual(authHeader, env.RIDDLE_INTERNAL_SECRET)
    ) {
      return json({ error: "Forbidden" }, 403);
    }

    const ipHash = request.headers.get("x-ip-hash") ?? "";
    const cookieHash = request.headers.get("x-cookie-hash") ?? "";
    if (!ipHash || !cookieHash) {
      return json({ error: "Missing identity headers." }, 400);
    }

    if (env.RIDDLE_EDGE_LIMIT) {
      const allowed = await env.RIDDLE_EDGE_LIMIT.limit({ key: ipHash });
      if (!allowed.success) {
        return json({ error: "Edge rate limit exceeded." }, 429);
      }
    }

    if (path === "/internal/bootstrap" && request.method === "GET") {
      const registry = getRegistry(env);
      const { activeRiddleId, progress } =
        await registry.getPlayerProgress(cookieHash);
      const level = activeRiddleId ? getLevel(env, activeRiddleId) : null;
      const [activeLevel, quota, globalBudget, completion, leaderboard, draft] =
        await Promise.all([
          level?.getSnapshot(cookieHash) ?? null,
          getQuota(env, ipHash).getStatus(cookieHash),
          getBudget(env).getStatus(),
          level?.getPendingResult(cookieHash) ?? null,
          registry.getSpeedLeaderboard(cookieHash),
          getDraft(env, cookieHash).getDraft(),
        ]);
      return json({
        activeLevel,
        progress,
        quota,
        globalBudget,
        completion,
        leaderboard,
        draft,
        aiMockMode: env.OPENCODE_GO_MOCK === "1",
      });
    }

    const resultAction = path.match(
      /^\/internal\/levels\/([A-Za-z0-9-]+)\/(give-up|continue|contribute)$/,
    );
    if (resultAction && request.method === "POST") {
      const [, riddleId, action] = resultAction;
      const registry = getRegistry(env);
      if (action === "continue") {
        await registry.dismissContribution(cookieHash, riddleId);
        return json({ ok: true });
      }
      if (action === "contribute") {
        const parsed = await readJsonBody(request, ContributionBodySchema);
        if (!parsed.ok) return parsed.response;
        const result = await getDraft(env, cookieHash).contribute(
          cookieHash,
          ipHash,
          riddleId,
          parsed.data,
        );
        const [quota, globalBudget] = await Promise.all([
          getQuota(env, ipHash).getStatus(cookieHash),
          getBudget(env).getStatus(),
        ]);
        return json(
          { ...result, quota, globalBudget },
          result.ok ? 200 : result.status,
        );
      }
      if (!(await registry.canAccessLevel(cookieHash, riddleId))) {
        return json({ ok: false, message: "This level is locked." }, 403);
      }
      const completion = await getLevel(env, riddleId).giveUp(cookieHash);
      if (!completion)
        return json(
          { ok: false, message: "This level is no longer active." },
          409,
        );
      const { progress } = await registry.getPlayerProgress(cookieHash);
      const leaderboard = await registry.getSpeedLeaderboard(cookieHash);
      return json({ ok: true, completion, progress, leaderboard });
    }

    const guessMatch = path.match(/^\/internal\/levels\/([A-Za-z0-9-]+)\/guess$/);
    if (guessMatch && request.method === "POST") {
      const parsed = await readJsonBody(request, GuessBodySchema);
      if (!parsed.ok) return parsed.response;
      const registry = getRegistry(env);
      const allowed = await registry.canAccessLevel(cookieHash, guessMatch[1]);
      if (!allowed) {
        return json(
          {
            ok: false,
            error: "level_locked",
            message: "Complete the current level before advancing.",
          },
          403,
        );
      }
      const result = await getLevel(env, guessMatch[1]).submitGuess(
        cookieHash,
        parsed.data.guess,
        parsed.data.elapsedMs,
      );
      if (!result.ok) {
        const status =
          result.error === "level_not_found"
            ? 404
            : result.error === "level_locked"
              ? 403
            : result.error === "rate_limited"
              ? 429
              : 400;
        return json(result, status);
      }
      const { progress } = await registry.getPlayerProgress(cookieHash);
      const leaderboard =
        result.completion && (await registry.getSpeedLeaderboard(cookieHash));
      return json({
        ...result,
        progress,
        ...(leaderboard ? { leaderboard } : {}),
      });
    }

    const hintMatch = path.match(/^\/internal\/levels\/([A-Za-z0-9-]+)\/hint$/);
    if (hintMatch && request.method === "POST") {
      const parsed = await readJsonBody(request, HintBodySchema);
      if (!parsed.ok) return parsed.response;
      const allowed = await getRegistry(env).canAccessLevel(
        cookieHash,
        hintMatch[1],
      );
      if (!allowed) {
        return json(
          {
            ok: false,
            error: "level_locked",
            message: "Complete the current level before advancing.",
          },
          403,
        );
      }
      const result = await getLevel(env, hintMatch[1]).askOracle(
        cookieHash,
        ipHash,
        parsed.data.question,
        parsed.data.elapsedMs,
      );
      if (!result.ok) {
        const status =
          result.error === "level_not_found"
            ? 404
            : result.error === "invalid_question"
              ? 400
              : result.error === "ai_unavailable"
                ? 503
                : 429;
        return json(result, status);
      }
      return json(result);
    }

    if (path === "/internal/draft" && request.method === "GET") {
      const [draft, quota, globalBudget] = await Promise.all([
        getDraft(env, cookieHash).getDraft(),
        getQuota(env, ipHash).getStatus(cookieHash),
        getBudget(env).getStatus(),
      ]);
      return json({ draft, quota, globalBudget });
    }

    if (path === "/internal/draft/generate" && request.method === "POST") {
      const parsed = await readJsonBody(request, GenerateBodySchema);
      if (!parsed.ok) return parsed.response;
      const result = await getDraft(env, cookieHash).generateTurn(
        cookieHash,
        ipHash,
        parsed.data,
      );
      if (!result.ok) {
        const status =
          result.error === "invalid_input"
            ? 400
            : result.error === "ai_unavailable"
              ? 503
              : 429;
        return json(result, status);
      }
      return json(result);
    }

    if (path === "/internal/draft/verify" && request.method === "POST") {
      const parsed = await readJsonBody(request, VerifyBodySchema);
      if (!parsed.ok) return parsed.response;
      const result = await getDraft(env, cookieHash).verifyTurn(
        cookieHash,
        ipHash,
        parsed.data,
      );
      if (!result.ok) {
        const status =
          result.error === "invalid_input"
            ? 400
            : result.error === "ai_unavailable"
              ? 503
              : 429;
        return json(result, status);
      }
      return json(result);
    }

    if (path === "/internal/draft/publish" && request.method === "POST") {
      const parsed = await readJsonBody(request, VerifyBodySchema);
      if (!parsed.ok) return parsed.response;
      const result = await getDraft(env, cookieHash).publishDraft(
        cookieHash,
        ipHash,
        parsed.data,
      );
      if (!result.ok) {
        const status =
          result.error === "invalid_input" || result.error === "needs_verification"
            ? 400
            : result.error === "publish_failed"
              ? 500
              : 429;
        return json(result, status);
      }
      const { progress } = await getRegistry(env).getPlayerProgress(cookieHash);
      return json({ ...result, progress });
    }

    if (path === "/internal/draft/reset" && request.method === "POST") {
      const [draft, quota] = await Promise.all([
        getDraft(env, cookieHash).resetDraft(),
        getQuota(env, ipHash).getStatus(cookieHash),
      ]);
      return json({ ok: true, draft, quota });
    }

    return json({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
