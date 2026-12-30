import {
  env as rawEnv,
  reset,
  runDurableObjectAlarm,
  SELF,
} from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hmacSha256Hex,
  normalizeIpPrefix,
  parseSstSecret,
  resolveWorkerEnv,
} from "../src/shared";
import type {
  DraftState,
  Env,
  GuessResult,
  HintResult,
  LevelSnapshot,
  PlayerProgress,
  QuotaStatus,
} from "../src/types";

const env = rawEnv as unknown as Env;
const INTERNAL_SECRET = "test-internal-secret";

function base64UrlEncode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function mintTicket(
  riddleId: string,
  ip: string,
  cookieHash: string,
  expOffsetMs = 60_000,
): Promise<string> {
  const ipHash = await hmacSha256Hex(INTERNAL_SECRET, normalizeIpPrefix(ip));
  const payload = base64UrlEncode(
    JSON.stringify({ riddleId, ipHash, cookieHash, exp: Date.now() + expOffsetMs }),
  );
  const sig = await hmacSha256Hex(INTERNAL_SECRET, payload);
  return `${payload}.${sig}`;
}

async function bffFetch(
  path: string,
  opts: {
    method?: string;
    ipHash?: string;
    cookieHash?: string;
    body?: unknown;
    secret?: string;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "x-internal-auth": opts.secret ?? INTERNAL_SECRET,
    "x-ip-hash": opts.ipHash ?? "ip-alpha",
    "x-cookie-hash": opts.cookieHash ?? "cookie-a",
  };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  return SELF.fetch(`https://worker.test${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
}

interface CapturedRequest {
  url: string;
  headers: Headers;
  body: {
    model: string;
    reasoning_effort?: string;
    max_tokens: number;
    messages: Array<{ role: string; content: string }>;
  };
}

let capturedAiRequests: CapturedRequest[] = [];
let nextAiHandler: (req: CapturedRequest) => Response;

function defaultAiResponse(req: CapturedRequest): Response {
  const sys = req.body.messages[0]?.content ?? "";
  if (sys.includes("co-creating")) {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                prompt:
                  "I sit beneath your heel by day and vanish once the lantern fades, carrying your shape with no weight to hold.",
                canonicalAnswer: "silhouette",
                acceptedAliases: ["shadow form", "outline"],
                valid: true,
                clarityScore: 9,
                feedback: "Crisp monochrome imagery with one clear solution.",
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  if (sys.includes("verifying player-submitted riddles")) {
    const userMsg = req.body.messages[1]?.content ?? "";
    const bad = userMsg.toLowerCase().includes("too vague");
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                valid: !bad,
                clarityScore: bad ? 3 : 8,
                feedback: bad
                  ? "Needs a stronger clue."
                  : "Fair and well-constructed.",
                acceptedAliases: bad ? [] : ["ink mark", "quill"],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content:
              "Notice what the earlier challengers missed—test something born from light yet completely weightless.",
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

beforeEach(async () => {
  await reset();
  capturedAiRequests = [];
  nextAiHandler = defaultAiResponse;

  vi.restoreAllMocks();
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://opencode.test/")) {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as CapturedRequest["body"];
      const headers = new Headers(init?.headers);
      const captured: CapturedRequest = { url, headers, body: parsedBody };
      capturedAiRequests.push(captured);
      return nextAiHandler(captured);
    }
    return realFetch(input, init);
  });
});

describe("Riddle Chamber Worker & Durable Objects", () => {
  it("rejects missing/invalid internal auth and forged/expired/IP-mismatched WS tickets", async () => {
    const badAuth = await bffFetch("/internal/bootstrap", { secret: "wrong" });
    expect(badAuth.status).toBe(403);

    const missingAuth = await SELF.fetch("https://worker.test/internal/bootstrap");
    expect(missingAuth.status).toBe(403);

    // Seed ladder first
    const boot = await bffFetch("/internal/bootstrap");
    expect(boot.status).toBe(200);

    const noTicket = await SELF.fetch("https://worker.test/ws/level/seed-1", {
      headers: { Upgrade: "websocket", "CF-Connecting-IP": "1.2.3.4" },
    });
    expect(noTicket.status).toBe(401);

    const expiredTicket = await mintTicket("seed-1", "1.2.3.4", "cookie-a", -1000);
    const expiredRes = await SELF.fetch(
      `https://worker.test/ws/level/seed-1?ticket=${expiredTicket}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "1.2.3.4" } },
    );
    expect(expiredRes.status).toBe(401);

    const validTicket = await mintTicket("seed-1", "1.2.3.4", "cookie-a", 60_000);
    const wrongIpRes = await SELF.fetch(
      `https://worker.test/ws/level/seed-1?ticket=${validTicket}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "9.9.9.9" } },
    );
    expect(wrongIpRes.status).toBe(403);

    const wrongRiddleRes = await SELF.fetch(
      `https://worker.test/ws/level/seed-2?ticket=${validTicket}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "1.2.3.4" } },
    );
    expect(wrongRiddleRes.status).toBe(403);
  });

  it("enforces linear progression, locks future levels, and returns seeded multi-modal timelines", async () => {
    const bootRes = await bffFetch("/internal/bootstrap");
    const boot = (await bootRes.json()) as {
      activeLevel: LevelSnapshot;
      progress: PlayerProgress;
      quota: QuotaStatus;
    };

    expect(boot.activeLevel.riddleId).toBe("seed-1");
    expect(boot.progress.currentRank).toBe(1);
    expect(boot.progress.completedCount).toBe(0);
    expect(boot.progress.totalLevels).toBe(6);
    expect(boot.progress.allCompleted).toBe(false);
    expect(boot.activeLevel.events.some((e) => e.elapsedMs > 0 && e.kind === "guess_wrong")).toBe(true);
    expect(boot.activeLevel.events.some((e) => e.elapsedMs > 0 && e.kind === "hint_a")).toBe(true);
    expect(boot.activeLevel.events.some((e) => e.elapsedMs > 0 && e.kind === "solved")).toBe(true);
    expect(JSON.stringify(boot.activeLevel).toLowerCase()).not.toContain(
      '"canonicalanswer"',
    );
    expect(boot.quota.cookieTokensRemaining).toBe(3);

    // Refresh before solving still returns Level 1
    const refreshRes = await (await bffFetch("/internal/bootstrap")).json() as {
      activeLevel: LevelSnapshot;
    };
    expect(refreshRes.activeLevel.riddleId).toBe("seed-1");

    // Attempting to jump ahead to locked Level 2 is rejected
    const lockedGuess = await bffFetch("/internal/levels/seed-2/guess", {
      method: "POST",
      body: { guess: "mirror", elapsedMs: 5000 },
    });
    expect(lockedGuess.status).toBe(403);

    const lockedTicket = await mintTicket("seed-2", "1.2.3.4", "cookie-a", 60_000);
    const lockedWs = await SELF.fetch(
      `https://worker.test/ws/level/seed-2?ticket=${lockedTicket}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "1.2.3.4" } },
    );
    expect(lockedWs.status).toBe(403);

    for (let i = 0; i < 12; i++) {
      const guessRes = await bffFetch("/internal/levels/seed-1/guess", {
        method: "POST",
        body: { guess: `wrong-guess-${i}`, elapsedMs: 12_000 + i * 250 },
      });
      expect(guessRes.status).toBe(200);
      const data = (await guessRes.json()) as GuessResult;
      expect(data.ok && !data.correct).toBe(true);
    }

    // Still has all 3 AI tokens after 12 guesses
    const afterWrong = (await (await bffFetch("/internal/bootstrap")).json()) as {
      quota: QuotaStatus;
      activeLevel: LevelSnapshot;
    };
    expect(afterWrong.quota.cookieTokensRemaining).toBe(3);
    expect(
      afterWrong.activeLevel.events.some(
        (e) => e.body === "wrong-guess-0" && e.elapsedMs === 12_000,
      ),
    ).toBe(true);

    // Leading article + tiny typo ("the shadoe") still matches "shadow"
    const winRes = await bffFetch("/internal/levels/seed-1/guess", {
      method: "POST",
      body: { guess: "The shadoe!", elapsedMs: 28_400 },
    });
    const win = (await winRes.json()) as GuessResult;
    expect(win.ok && win.correct && !win.alreadySolved).toBe(true);

    // Next bootstrap automatically advances to Level 2
    const nextBoot = (await (await bffFetch("/internal/bootstrap")).json()) as {
      activeLevel: LevelSnapshot;
      progress: PlayerProgress;
    };
    expect(nextBoot.activeLevel.riddleId).toBe("seed-2");
    expect(nextBoot.progress.completedCount).toBe(1);
    expect(nextBoot.progress.currentRank).toBe(2);

    // Public transcript on seed-1 must NOT leak the winning answer text
    const snapshot = await resolveWorkerEnv(env)
      .LEVEL_SESSION.getByName("level:seed-1")
      .getSnapshot("cookie-b");
    const solvedEvent = snapshot?.events.find(
      (e) => e.kind === "solved" && e.elapsedMs === 28_400,
    );
    expect(solvedEvent).toBeDefined();
    expect(solvedEvent?.body.toLowerCase()).not.toContain("shadow");
    expect(solvedEvent?.body.toLowerCase()).not.toContain("shadoe");
  });

  it("enforces atomic 3/cookie and 30/IP quotas, handles bursts, and refunds on 5xx", async () => {
    await bffFetch("/internal/bootstrap?level=1");

    // Burst of 6 parallel AI requests from a single cookie -> at most 3 succeed
    const burst = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        bffFetch("/internal/levels/seed-1/hint", {
          method: "POST",
          ipHash: "ip-burst",
          cookieHash: "cookie-burst",
          body: { question: `Give me hint number ${i + 1}?` },
        }),
      ),
    );
    const statuses = burst.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(3);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);

    // 10 distinct cookies from the same IP burn 30 tokens; 11th cookie hits ip_limit
    for (let c = 0; c < 10; c++) {
      for (let t = 0; t < 3; t++) {
        const res = await bffFetch("/internal/levels/seed-1/hint", {
          method: "POST",
          ipHash: "ip-shared",
          cookieHash: `c-${c}`,
          body: { question: `Hint ${t + 1} for player ${c}?` },
        });
        expect(res.status).toBe(200);
      }
    }
    const eleventh = await bffFetch("/internal/levels/seed-1/hint", {
      method: "POST",
      ipHash: "ip-shared",
      cookieHash: "c-10",
      body: { question: "Can I get just one more hint?" },
    });
    expect(eleventh.status).toBe(429);
    const eleventhData = (await eleventh.json()) as HintResult;
    expect(!eleventhData.ok && eleventhData.error).toBe("ip_limit");

    // Upstream 500 refunds reserved token
    nextAiHandler = () => new Response("upstream boom", { status: 500 });
    const failRes = await bffFetch("/internal/levels/seed-1/hint", {
      method: "POST",
      ipHash: "ip-refund",
      cookieHash: "cookie-refund",
      body: { question: "Will this refund my token?" },
    });
    expect(failRes.status).toBe(503);
    const failData = (await failRes.json()) as HintResult;
    expect(!failData.ok && failData.quota?.cookieTokensRemaining).toBe(3);
  });

  it("grounds Oracle hints in prior challengers' session history and blocks answer leaks", async () => {
    await bffFetch("/internal/bootstrap?level=1");

    // Player A tries a wrong guess and asks the Oracle
    await bffFetch("/internal/levels/seed-1/guess", {
      method: "POST",
      cookieHash: "player-a",
      body: { guess: "lantern" },
    });
    const firstHint = await bffFetch("/internal/levels/seed-1/hint", {
      method: "POST",
      ipHash: "ip-a",
      cookieHash: "player-a",
      body: { question: "Is it something warm?" },
    });
    expect(firstHint.status).toBe(200);

    // Player B asks next; the OpenCode Go prompt must include Player A's guess & prior exchange
    nextAiHandler = () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: "The secret is definitely a shadow on the wall.",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const secondHint = await bffFetch("/internal/levels/seed-1/hint", {
      method: "POST",
      ipHash: "ip-b",
      cookieHash: "player-b",
      body: { question: "What should I rule out next?" },
    });
    expect(secondHint.status).toBe(200);
    const secondData = (await secondHint.json()) as HintResult;
    expect(secondData.ok).toBe(true);

    // Verify grounding & OpenCode Go session headers in the captured request
    // (seed-1 already contains Echo #01..#06 seed traces; player-a gets Shade #02)
    const lastReq = capturedAiRequests.at(-1);
    const lastPrompt = lastReq?.body.messages[1]?.content ?? "";
    expect(lastReq?.headers.get("x-opencode-session")).toBe(
      "riddles-level-seed-1",
    );
    expect(lastReq?.headers.get("x-opencode-request")).toBeTruthy();
    expect(lastReq?.body.reasoning_effort).toBe("low");
    expect(lastPrompt).toContain("Shade #02");
    expect(lastPrompt).toContain("lantern");
    expect(lastPrompt).toContain("Is it something warm?");
    expect(lastPrompt).toContain("Shade #03");

    // Anti-leak guard intercepted "shadow"
    if (secondData.ok) {
      expect(secondData.answerEvent.body.toLowerCase()).not.toContain("shadow");
    }
  });

  it("supports 3-turn riddle forging, edit invalidation, 0-extra-token publish, and 1/day cap", async () => {
    await bffFetch("/internal/bootstrap");

    // Turn 1: Generate
    const gen1 = (await (
      await bffFetch("/internal/draft/generate", {
        method: "POST",
        ipHash: "ip-forge",
        cookieHash: "cookie-forge",
        body: { theme: "shadow" },
      })
    ).json()) as { ok: boolean; draft: DraftState; quota: QuotaStatus };
    expect(gen1.ok).toBe(true);
    expect(gen1.draft.turnCount).toBe(1);
    expect(gen1.draft.isVerified).toBe(true);
    expect(gen1.quota.cookieTokensRemaining).toBe(2);
    expect(
      capturedAiRequests.at(-1)?.headers.get("x-opencode-session"),
    ).toMatch(/^riddles-draft-/);
    expect(capturedAiRequests.at(-1)?.body.reasoning_effort).toBe("low");

    // Turn 2: Manual edit invalidates verified hash -> publish blocked until verified
    const unverifiedPub = await bffFetch("/internal/draft/publish", {
      method: "POST",
      ipHash: "ip-forge",
      cookieHash: "cookie-forge",
      body: {
        prompt: `${gen1.draft.prompt} Edited manually with extra prose.`,
        canonicalAnswer: gen1.draft.canonicalAnswer,
      },
    });
    expect(unverifiedPub.status).toBe(400);

    // Turn 2: Verify the manually edited version
    const editedPrompt = `${gen1.draft.prompt} Edited manually with extra prose.`;
    const ver2 = (await (
      await bffFetch("/internal/draft/verify", {
        method: "POST",
        ipHash: "ip-forge",
        cookieHash: "cookie-forge",
        body: {
          prompt: editedPrompt,
          canonicalAnswer: gen1.draft.canonicalAnswer,
        },
      })
    ).json()) as { ok: boolean; draft: DraftState; quota: QuotaStatus };
    expect(ver2.ok).toBe(true);
    expect(ver2.draft.turnCount).toBe(2);
    expect(ver2.draft.isVerified).toBe(true);

    // Turn 3: Refine one more time (all 3 tokens spent)
    const gen3 = (await (
      await bffFetch("/internal/draft/generate", {
        method: "POST",
        ipHash: "ip-forge",
        cookieHash: "cookie-forge",
        body: { instruction: "Make it sharper" },
      })
    ).json()) as { ok: boolean; draft: DraftState; quota: QuotaStatus };
    expect(gen3.ok).toBe(true);
    expect(gen3.draft.turnCount).toBe(3);
    expect(gen3.quota.cookieTokensRemaining).toBe(0);

    // 4th turn rejected by draft turn limit
    const turn4 = await bffFetch("/internal/draft/generate", {
      method: "POST",
      ipHash: "ip-forge",
      cookieHash: "cookie-forge",
      body: { instruction: "One more tweak" },
    });
    expect(turn4.status).toBe(429);

    // Publish costs 0 extra tokens and appends as Level 7
    const pub = (await (
      await bffFetch("/internal/draft/publish", {
        method: "POST",
        ipHash: "ip-forge",
        cookieHash: "cookie-forge",
        body: {
          prompt: gen3.draft.prompt,
          canonicalAnswer: gen3.draft.canonicalAnswer,
        },
      })
    ).json()) as {
      ok: boolean;
      rank: number;
      riddleId: string;
      progress: PlayerProgress;
      quota: QuotaStatus;
    };
    expect(pub.ok).toBe(true);
    expect(pub.rank).toBe(7);
    expect(pub.progress.totalLevels).toBe(7);
    expect(pub.quota.canCreateRiddle).toBe(false);
    // Creator is marked as having completed their own authored riddle
    const canCreatorSkip = await resolveWorkerEnv(env)
      .LADDER_REGISTRY.getByName("registry:global")
      .canAccessLevel("cookie-forge", pub.riddleId);
    expect(canCreatorSkip).toBe(true);

    // Trying to publish a 2nd riddle from the same cookie within 24h fails
    await bffFetch("/internal/draft/generate", {
      method: "POST",
      ipHash: "ip-forge-2",
      cookieHash: "cookie-forge",
      body: { theme: "stone" },
    });
    // Note: quota is tracked per IP; use same ip-forge to confirm 1 riddle/24h per cookie
    const resolvedEnv = resolveWorkerEnv(env);
    const secondDraft = await resolvedEnv.DRAFT_WORKSHOP.getByName(
      "draft:cookie-forge",
    ).getDraft();
    const dupPub = await resolvedEnv.DRAFT_WORKSHOP.getByName(
      "draft:cookie-forge",
    ).publishDraft(
      "cookie-forge",
      "ip-forge",
      {
        prompt: secondDraft.prompt,
        canonicalAnswer: secondDraft.canonicalAnswer,
      },
    );
    expect(dupPub.ok).toBe(false);
    if (!dupPub.ok) {
      expect(dupPub.error).toBe("cookie_riddle_limit");
    }
  });

  it("re-ranks heavily solved later levels upward while preserving their transcript", async () => {
    const resolvedEnv = resolveWorkerEnv(env);
    const registry = resolvedEnv.LADDER_REGISTRY.getByName("registry:global");
    await registry.ensureSeeded();
    const seed6 = resolvedEnv.LEVEL_SESSION.getByName("level:seed-6");
    await seed6.submitGuess("historian", "thunder", 9500);

    // Solve Level 6 (silence) with 18 unique challengers
    for (let i = 0; i < 18; i++) {
      const res = await seed6.submitGuess(`solver-${i}`, "silence", 25_000 + i * 500);
      expect(res.ok).toBe(true);
    }

    await runDurableObjectAlarm(registry);
    const ladder = await registry.getLadder();
    const seed6Item = ladder.find((item) => item.riddleId === "seed-6");
    expect(seed6Item?.currentRank).toBe(1);

    // Its history ("thunder") and rank_shift notice stay bound to seed-6
    const snapshot = await seed6.getSnapshot("viewer");
    expect(snapshot?.currentRank).toBe(1);
    expect(
      snapshot?.events.some(
        (event) =>
          event.kind === "guess_wrong" &&
          event.body === "thunder" &&
          event.elapsedMs === 9500,
      ),
    ).toBe(true);
    expect(
      snapshot?.events.some((event) => event.kind === "rank_shift"),
    ).toBe(true);
  });

  it("handles live WebSocket hibernation presence, ping/pong, and cross-client broadcasts", async () => {
    await bffFetch("/internal/bootstrap?level=1");

    const ticketA = await mintTicket("seed-1", "10.0.0.1", "ws-cookie-a");
    const ticketB = await mintTicket("seed-1", "10.0.0.2", "ws-cookie-b");

    const resA = await SELF.fetch(
      `https://worker.test/ws/level/seed-1?ticket=${ticketA}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "10.0.0.1" } },
    );
    const resB = await SELF.fetch(
      `https://worker.test/ws/level/seed-1?ticket=${ticketB}`,
      { headers: { Upgrade: "websocket", "CF-Connecting-IP": "10.0.0.2" } },
    );

    expect(resA.status).toBe(101);
    expect(resB.status).toBe(101);

    const wsA = resA.webSocket!;
    const wsB = resB.webSocket!;
    wsA.accept();
    wsB.accept();

    const receivedByB: string[] = [];
    wsB.addEventListener("message", (event: MessageEvent) => {
      receivedByB.push(String(event.data));
    });

    const receivedByA: string[] = [];
    wsA.addEventListener("message", (event: MessageEvent) => {
      receivedByA.push(String(event.data));
    });

    // Wait briefly for presence broadcasts
    await new Promise((r) => setTimeout(r, 25));

    // Auto-response ping/pong
    wsA.send("ping");
    // Player A sends a wrong guess over WebSocket
    wsA.send(JSON.stringify({ type: "guess", text: "phantom" }));

    await new Promise((r) => setTimeout(r, 50));

    expect(receivedByA).toContain("pong");
    const decodedB = receivedByB.map((raw) => {
      try {
        return JSON.parse(raw) as { type: string; event?: { body: string }; count?: number };
      } catch {
        return { type: "raw" };
      }
    });
    expect(
      decodedB.some((msg) => msg.type === "event" && msg.event?.body === "phantom"),
    ).toBe(true);

    wsA.close();
    wsB.close();
  });

  it("resolves SST v4 PascalCase Durable Object and SST_RESOURCE_* secret bindings", () => {
    const resolvedBase = resolveWorkerEnv(env);
    const mockRateLimit = { limit: async () => ({ success: true }) };
    const sstLikeEnv: Env = {
      LevelSession: resolvedBase.LEVEL_SESSION,
      LadderRegistry: resolvedBase.LADDER_REGISTRY,
      QuotaGate: resolvedBase.QUOTA_GATE,
      DraftWorkshop: resolvedBase.DRAFT_WORKSHOP,
      GlobalBudget: resolvedBase.GLOBAL_BUDGET,
      RiddleEdgeLimit: mockRateLimit,
      SST_RESOURCE_OpencodeGoApiKey: JSON.stringify({ value: "go-secret-123" }),
      SST_RESOURCE_RiddleInternalSecret: JSON.stringify({
        value: "internal-secret-456",
      }),
      SST_RESOURCE_RiddleWsTicketSecret: JSON.stringify({
        value: "ticket-secret-789",
      }),
    };

    const resolved = resolveWorkerEnv(sstLikeEnv);
    expect(resolved.LEVEL_SESSION).toBe(resolvedBase.LEVEL_SESSION);
    expect(resolved.LADDER_REGISTRY).toBe(resolvedBase.LADDER_REGISTRY);
    expect(resolved.QUOTA_GATE).toBe(resolvedBase.QUOTA_GATE);
    expect(resolved.DRAFT_WORKSHOP).toBe(resolvedBase.DRAFT_WORKSHOP);
    expect(resolved.GLOBAL_BUDGET).toBe(resolvedBase.GLOBAL_BUDGET);
    expect(resolved.RIDDLE_EDGE_LIMIT).toBe(mockRateLimit);
    expect(resolved.OPENCODE_GO_API_KEY).toBe("go-secret-123");
    expect(resolved.RIDDLE_INTERNAL_SECRET).toBe("internal-secret-456");
    expect(resolved.RIDDLE_WS_TICKET_SECRET).toBe("ticket-secret-789");
    expect(parseSstSecret("not-json")).toBeUndefined();
    expect(parseSstSecret(JSON.stringify({ value: "" }))).toBeUndefined();
  });
});
