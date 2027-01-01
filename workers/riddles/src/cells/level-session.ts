import { DurableObject } from "cloudflare:workers";
import { AiUnavailableError, generateGroundedHint } from "../ai/opencode-go";
import type { SeedTimelineEvent } from "../seed";
import {
  formatShadeHandle,
  LOCATION_HINT,
  matchesAnswer,
  resolveWorkerEnv,
} from "../shared";
import type {
  ChamberEvent,
  Env,
  EventKind,
  GuessResult,
  HintResult,
  LevelSnapshot,
  LevelCompletion,
  LevelStats,
  ParticipantState,
  SocketAttachment,
} from "../types";

const MAX_GUESS_LENGTH = 120;
const MAX_QUESTION_LENGTH = 280;
const MIN_QUESTION_LENGTH = 3;
const GUESS_BURST_LIMIT = 20;
const GUESS_BURST_WINDOW_MS = 10_000;
const COMPACT_THRESHOLD = 20;
const KEEP_RECENT_EVENTS = 15;
const MAX_DIGEST_LENGTH = 1200;
const MAX_ELAPSED_MS = 3_600_000;

function clampElapsedMs(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_ELAPSED_MS, Math.round(value)));
}

interface LevelMetaRow {
  [key: string]: SqlStorageValue;
  riddle_id: string;
  prompt: string;
  canonical_answer: string;
  accepted_aliases: string;
  author_handle: string;
  current_rank: number;
  created_at: number;
  memory_summary: string;
  summarized_up_to: number;
}

interface ParticipantRow {
  [key: string]: SqlStorageValue;
  cookie_hash: string;
  handle: string;
  first_seen_at: number;
  guess_count: number;
  hints_used: number;
  solved_at: number | null;
}

interface EventRow {
  [key: string]: SqlStorageValue;
  seq: number;
  kind: EventKind;
  actor_handle: string;
  body: string;
  elapsed_ms: number;
  created_at: number;
}

function toParticipantState(row: ParticipantRow): ParticipantState {
  return {
    handle: row.handle,
    guessCount: Number(row.guess_count),
    hintsUsed: Number(row.hints_used),
    solvedAt: row.solved_at === null ? null : Number(row.solved_at),
  };
}

function toChamberEvent(row: EventRow): ChamberEvent {
  return {
    seq: Number(row.seq),
    kind: row.kind,
    actorHandle: row.actor_handle,
    body: row.body,
    elapsedMs: Number(row.elapsed_ms ?? 0),
    createdAt: Number(row.created_at),
  };
}

export class LevelSession extends DurableObject<Env> {
  private aiQueue: Promise<void> = Promise.resolve();
  private guessTimestampsByCookie = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS level_meta (
          riddle_id TEXT PRIMARY KEY,
          prompt TEXT NOT NULL,
          canonical_answer TEXT NOT NULL,
          accepted_aliases TEXT NOT NULL,
          author_handle TEXT NOT NULL,
          current_rank INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          memory_summary TEXT NOT NULL DEFAULT '',
          summarized_up_to INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS participants (
          cookie_hash TEXT PRIMARY KEY,
          handle TEXT NOT NULL,
          first_seen_at INTEGER NOT NULL,
          guess_count INTEGER NOT NULL DEFAULT 0,
          hints_used INTEGER NOT NULL DEFAULT 0,
          solved_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS level_events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL,
          actor_handle TEXT NOT NULL,
          body TEXT NOT NULL,
          elapsed_ms INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
      `);
      // Live-safe migration for existing Durable Objects created before elapsed_ms existed
      const columns = this.ctx.storage.sql
        .exec<{ name: string }>(`PRAGMA table_info(level_events)`)
        .toArray();
      if (!columns.some((col) => col.name === "elapsed_ms")) {
        this.ctx.storage.sql.exec(
          `ALTER TABLE level_events ADD COLUMN elapsed_ms INTEGER NOT NULL DEFAULT 0`,
        );
      }
      this.ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair("ping", "pong"),
      );
    });
  }

  private getMeta(): LevelMetaRow | null {
    const rows = this.ctx.storage.sql
      .exec<LevelMetaRow>(`SELECT * FROM level_meta LIMIT 1`)
      .toArray();
    return rows[0] ?? null;
  }

  private ensureParticipant(cookieHash: string): {
    row: ParticipantRow;
    isNew: boolean;
  } {
    const existing = this.ctx.storage.sql
      .exec<ParticipantRow>(
        `SELECT * FROM participants WHERE cookie_hash = ?`,
        cookieHash,
      )
      .toArray();
    if (existing[0]) {
      return { row: existing[0], isNew: false };
    }

    const countRow = this.ctx.storage.sql
      .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM participants`)
      .one();
    const handle = formatShadeHandle(Number(countRow.count) + 1);
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO participants (cookie_hash, handle, first_seen_at, guess_count, hints_used, solved_at)
       VALUES (?, ?, ?, 0, 0, NULL)`,
      cookieHash,
      handle,
      now,
    );
    return {
      row: {
        cookie_hash: cookieHash,
        handle,
        first_seen_at: now,
        guess_count: 0,
        hints_used: 0,
        solved_at: null,
      },
      isNew: true,
    };
  }

  private insertEvent(
    kind: EventKind,
    actorHandle: string,
    body: string,
    elapsedMs = 0,
    createdAt = Date.now(),
  ): ChamberEvent {
    const safeElapsed = clampElapsedMs(elapsedMs);
    const rows = this.ctx.storage.sql
      .exec<EventRow>(
        `INSERT INTO level_events (kind, actor_handle, body, elapsed_ms, created_at)
         VALUES (?, ?, ?, ?, ?)
         RETURNING seq, kind, actor_handle, body, elapsed_ms, created_at`,
        kind,
        actorHandle,
        body,
        safeElapsed,
        createdAt,
      )
      .toArray();
    return toChamberEvent(rows[0]);
  }

  private listRecentEvents(limit = 200): ChamberEvent[] {
    const rows = this.ctx.storage.sql
      .exec<EventRow>(
        `SELECT seq, kind, actor_handle, body, elapsed_ms, created_at
         FROM level_events
         ORDER BY seq DESC
         LIMIT ?`,
        limit,
      )
      .toArray();
    return rows.reverse().map(toChamberEvent);
  }

  private maybeCompactMemory(meta: LevelMetaRow): string {
    const maxRow = this.ctx.storage.sql
      .exec<{ maxSeq: number | null }>(
        `SELECT MAX(seq) AS maxSeq FROM level_events`,
      )
      .one();
    const maxSeq = maxRow.maxSeq === null ? 0 : Number(maxRow.maxSeq);
    const summarizedUpTo = Number(meta.summarized_up_to);
    if (maxSeq - summarizedUpTo <= COMPACT_THRESHOLD) {
      return meta.memory_summary;
    }

    const cutoffSeq = Math.max(0, maxSeq - KEEP_RECENT_EVENTS);
    if (cutoffSeq <= summarizedUpTo) return meta.memory_summary;

    const olderRows = this.ctx.storage.sql
      .exec<EventRow>(
        `SELECT seq, kind, actor_handle, body, elapsed_ms, created_at
         FROM level_events
         WHERE seq > ? AND seq <= ?
         ORDER BY seq ASC`,
        summarizedUpTo,
        cutoffSeq,
      )
      .toArray();

    if (olderRows.length === 0) return meta.memory_summary;

    const wrongTerms: string[] = [];
    const hintSnippets: string[] = [];
    let solvedCount = 0;

    for (const row of olderRows) {
      if (row.kind === "guess_wrong") {
        wrongTerms.push(`${row.actor_handle}: "${row.body}"`);
      } else if (row.kind === "solved") {
        solvedCount++;
      } else if (row.kind === "hint_a") {
        hintSnippets.push(row.body.slice(0, 120));
      }
    }

    const parts: string[] = [];
    if (meta.memory_summary) parts.push(meta.memory_summary);
    if (wrongTerms.length > 0) {
      const uniqueWrong = Array.from(new Set(wrongTerms)).slice(-12);
      parts.push(`Ruled out: ${uniqueWrong.join(", ")}.`);
    }
    if (solvedCount > 0) {
      parts.push(`${solvedCount} prior solve(s) recorded.`);
    }
    if (hintSnippets.length > 0) {
      parts.push(`Earlier Oracle notes: ${hintSnippets.slice(-3).join(" | ")}`);
    }

    const nextDigest = parts.join(" ").slice(-MAX_DIGEST_LENGTH).trim();
    this.ctx.storage.sql.exec(
      `UPDATE level_meta SET memory_summary = ?, summarized_up_to = ? WHERE riddle_id = ?`,
      nextDigest,
      cutoffSeq,
      meta.riddle_id,
    );
    return nextDigest;
  }

  private getRegistryStub() {
    return resolveWorkerEnv(this.env).LADDER_REGISTRY.getByName(
      "registry:global",
      { locationHint: LOCATION_HINT },
    );
  }

  private getQuotaStub(ipHash: string) {
    return resolveWorkerEnv(this.env).QUOTA_GATE.getByName(`ip:${ipHash}`, {
      locationHint: LOCATION_HINT,
    });
  }

  private getBudgetStub() {
    return resolveWorkerEnv(this.env).GLOBAL_BUDGET.getByName("budget:global", {
      locationHint: LOCATION_HINT,
    });
  }

  private broadcast(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(encoded);
      } catch {
        // Ignore closed sockets during broadcast
      }
    }
  }

  private broadcastPresence(exclude?: WebSocket): void {
    const sockets = this.ctx.getWebSockets();
    const count = exclude
      ? sockets.filter((ws) => ws !== exclude).length
      : sockets.length;
    const encoded = JSON.stringify({ type: "presence", count });
    for (const socket of sockets) {
      if (socket === exclude) continue;
      try {
        socket.send(encoded);
      } catch {
        // Ignore closed sockets
      }
    }
  }

  private allowGuess(cookieHash: string, now: number): boolean {
    const prev = this.guessTimestampsByCookie.get(cookieHash) ?? [];
    const recent = prev.filter((ts) => now - ts < GUESS_BURST_WINDOW_MS);
    if (recent.length >= GUESS_BURST_LIMIT) {
      this.guessTimestampsByCookie.set(cookieHash, recent);
      return false;
    }
    recent.push(now);
    this.guessTimestampsByCookie.set(cookieHash, recent);
    return true;
  }

  initLevel(input: {
    riddleId: string;
    prompt: string;
    canonicalAnswer: string;
    acceptedAliases: string[];
    authorHandle: string;
    currentRank: number;
    createdAt?: number;
    seedTimeline?: SeedTimelineEvent[];
  }): void {
    const createdAt = input.createdAt ?? Date.now();
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO level_meta (
        riddle_id, prompt, canonical_answer, accepted_aliases, author_handle,
        current_rank, created_at, memory_summary, summarized_up_to
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '', 0)`,
      input.riddleId,
      input.prompt.trim(),
      input.canonicalAnswer.trim(),
      JSON.stringify(input.acceptedAliases),
      input.authorHandle,
      input.currentRank,
      createdAt,
    );
    if (input.seedTimeline && input.seedTimeline.length > 0) {
      this.seedTimelineIfEmpty(input.seedTimeline, createdAt);
    }
  }

  seedTimelineIfEmpty(
    timeline: SeedTimelineEvent[],
    baseCreatedAt = Date.now() - 600_000,
  ): void {
    const existing = this.ctx.storage.sql
      .exec<{ count: number }>(
        `SELECT COUNT(*) AS count FROM level_events WHERE actor_handle LIKE 'Echo #%'`,
      )
      .one();
    if (Number(existing.count) > 0) return;

    timeline.forEach((entry, index) => {
      this.insertEvent(
        entry.kind,
        entry.actorHandle,
        entry.body,
        entry.elapsedMs,
        baseCreatedAt + index * 1000,
      );
    });
  }

  private async readStats(meta: LevelMetaRow): Promise<LevelStats> {
    const registryStats = await this.getRegistryStub().getLevelStats(
      meta.riddle_id,
    );
    return {
      currentRank: registryStats?.currentRank ?? Number(meta.current_rank),
      totalLevels: registryStats?.totalLevels ?? 1,
      uniqueSolvers: registryStats?.uniqueSolvers ?? 0,
      uniqueVisitors: registryStats?.uniqueVisitors ?? 0,
      totalGuesses: registryStats?.totalGuesses ?? 0,
      activePresence: this.ctx.getWebSockets().length,
    };
  }

  async getSnapshot(cookieHash: string): Promise<LevelSnapshot | null> {
    const meta = this.getMeta();
    if (!meta) return null;

    const { row, isNew } = this.ensureParticipant(cookieHash);
    if (isNew) {
      await this.getRegistryStub().recordVisit(meta.riddle_id);
    }

    const stats = await this.readStats(meta);
    return {
      riddleId: meta.riddle_id,
      prompt: meta.prompt,
      authorHandle: meta.author_handle,
      currentRank: stats.currentRank,
      createdAt: Number(meta.created_at),
      participant: toParticipantState(row),
      stats,
      events: this.listRecentEvents(200),
      memoryDigest: meta.memory_summary,
    };
  }

  async submitGuess(
    cookieHash: string,
    rawGuess: string,
    elapsedMs = 0,
  ): Promise<GuessResult> {
    const meta = this.getMeta();
    if (!meta) {
      return {
        ok: false,
        error: "level_not_found",
        message: "This chamber does not exist.",
      };
    }

    const cleaned = rawGuess.trim();
    if (cleaned.length < 1 || cleaned.length > MAX_GUESS_LENGTH) {
      return {
        ok: false,
        error: "invalid_guess",
        message: `Enter a guess between 1 and ${MAX_GUESS_LENGTH} characters.`,
      };
    }

    const now = Date.now();
    if (!this.allowGuess(cookieHash, now)) {
      return {
        ok: false,
        error: "rate_limited",
        message: "Easy there—pause a moment before testing another guess.",
      };
    }

    const { row: participant, isNew } = this.ensureParticipant(cookieHash);
    const registry = this.getRegistryStub();
    if (isNew) {
      await registry.recordVisit(meta.riddle_id);
    }

    const aliases = JSON.parse(meta.accepted_aliases) as string[];
    const correct = matchesAnswer(cleaned, meta.canonical_answer, aliases);
    const existing = await registry.getCompletion(cookieHash, meta.riddle_id);

    if (participant.solved_at !== null || existing) {
      return {
        ok: true,
        correct: existing ? existing.outcome === "solved" : correct,
        alreadySolved: true,
        attempts: participant.guess_count,
        event: null,
        stats: await this.readStats(meta),
        participant: toParticipantState(participant),
        completion: existing
          ? this.revealCompletion(existing, meta)
          : undefined,
      };
    }

    let completion: LevelCompletion | undefined;
    if (correct) {
      const finished = await registry.finishLevel(
        cookieHash,
        meta.riddle_id,
        "solved",
      );
      if (!finished) {
        return {
          ok: false,
          error: "level_locked",
          message: "Complete the current level before advancing.",
        };
      }
      completion = this.revealCompletion(finished.result, meta);
      if (!finished.inserted) {
        return {
          ok: true,
          correct: completion.outcome === "solved",
          alreadySolved: true,
          attempts: participant.guess_count,
          event: null,
          stats: await this.readStats(meta),
          participant: toParticipantState(participant),
          completion,
        };
      }
    }

    const updated = this.ctx.storage.sql
      .exec<ParticipantRow>(
        `UPDATE participants SET guess_count = guess_count + 1, solved_at = COALESCE(solved_at, ?)
       WHERE cookie_hash = ? RETURNING *`,
        correct ? now : null,
        cookieHash,
      )
      .one();
    const attempts = updated.guess_count;
    // Keep the winning answer out of the public transcript.
    const event = this.insertEvent(
      correct ? "solved" : "guess_wrong",
      updated.handle,
      correct
        ? `cracked the riddle in ${attempts} attempt${attempts === 1 ? "" : "s"}.`
        : cleaned,
      clampElapsedMs(elapsedMs),
      now,
    );
    if (!correct) await registry.recordGuess(meta.riddle_id);
    const stats = await this.readStats(meta);
    this.broadcast({ type: "event", event });
    this.broadcast({ type: "stats", stats });

    return {
      ok: true,
      correct,
      alreadySolved: false,
      attempts,
      event,
      stats,
      participant: toParticipantState(updated),
      completion,
    };
  }

  private revealCompletion(
    completion: LevelCompletion,
    meta: LevelMetaRow,
  ): LevelCompletion {
    return completion.outcome === "skipped"
      ? { ...completion, answer: meta.canonical_answer }
      : completion;
  }

  async getPendingResult(cookieHash: string): Promise<LevelCompletion | null> {
    const meta = this.getMeta();
    if (!meta) return null;
    const completion =
      await this.getRegistryStub().getPendingCompletion(cookieHash);
    return completion?.riddleId === meta.riddle_id
      ? this.revealCompletion(completion, meta)
      : null;
  }

  async giveUp(cookieHash: string): Promise<LevelCompletion | null> {
    const meta = this.getMeta();
    if (!meta) return null;
    const { isNew } = this.ensureParticipant(cookieHash);
    const registry = this.getRegistryStub();
    const finished = await registry.finishLevel(
      cookieHash,
      meta.riddle_id,
      "skipped",
    );
    if (!finished) return null;
    if (isNew) await registry.recordVisit(meta.riddle_id);
    return this.revealCompletion(finished.result, meta);
  }

  async askOracle(
    cookieHash: string,
    ipHash: string,
    rawQuestion: string,
    elapsedMs = 0,
  ): Promise<HintResult> {
    const meta = this.getMeta();
    if (!meta) {
      return {
        ok: false,
        error: "level_not_found",
        message: "This chamber does not exist.",
      };
    }

    const question = rawQuestion.trim();
    if (
      question.length < MIN_QUESTION_LENGTH ||
      question.length > MAX_QUESTION_LENGTH
    ) {
      return {
        ok: false,
        error: "invalid_question",
        message: `Ask a question between ${MIN_QUESTION_LENGTH} and ${MAX_QUESTION_LENGTH} characters.`,
      };
    }

    const { row: participant, isNew } = this.ensureParticipant(cookieHash);
    if (isNew) {
      await this.getRegistryStub().recordVisit(meta.riddle_id);
    }

    const quotaGate = this.getQuotaStub(ipHash);
    const reservation = await quotaGate.reserveToken(cookieHash, "hint");
    if (!reservation.ok) {
      return {
        ok: false,
        error: reservation.reason,
        message:
          reservation.reason === "cookie_limit"
            ? "You have spent all 3 daily tokens for this browser."
            : "This network has reached the 30 daily AI token ceiling.",
        quota: reservation.status,
      };
    }

    const budget = this.getBudgetStub();
    const budgetReservation = await budget.consume();
    if (!budgetReservation.ok || !budgetReservation.callId) {
      await quotaGate.refundToken(reservation.reservationId);
      const latestQuota = await quotaGate.getStatus(cookieHash);
      return {
        ok: false,
        error: "global_limit",
        message:
          "The Oracle is resting to protect the subscription allowance. Unlimited guessing remains open.",
        quota: latestQuota,
        globalBudget: budgetReservation.status,
      };
    }

    const callId = budgetReservation.callId;
    const runTask = async (): Promise<HintResult> => {
      this.broadcast({
        type: "oracle_thinking",
        actorHandle: participant.handle,
      });

      try {
        const freshMeta = this.getMeta() ?? meta;
        const stats = await this.readStats(freshMeta);
        const recentEvents = this.listRecentEvents(KEEP_RECENT_EVENTS);
        const aliases = JSON.parse(freshMeta.accepted_aliases) as string[];

        const reply = await generateGroundedHint(this.env, {
          prompt: freshMeta.prompt,
          canonicalAnswer: freshMeta.canonical_answer,
          acceptedAliases: aliases,
          currentRank: stats.currentRank,
          totalSolvers: stats.uniqueSolvers,
          totalVisitors: stats.uniqueVisitors,
          memorySummary: freshMeta.memory_summary,
          recentEvents,
          actorHandle: participant.handle,
          question,
          sessionId: `riddles-level-${freshMeta.riddle_id}`,
        });

        await quotaGate.commitToken(reservation.reservationId);

        const now = Date.now();
        const safeElapsed = clampElapsedMs(elapsedMs);
        const questionEvent = this.insertEvent(
          "hint_q",
          participant.handle,
          question,
          safeElapsed,
          now,
        );
        const answerEvent = this.insertEvent(
          "hint_a",
          "Oracle",
          reply.text,
          safeElapsed,
          now + 1,
        );

        const nextHintsUsed = Number(participant.hints_used) + 1;
        this.ctx.storage.sql.exec(
          `UPDATE participants SET hints_used = ? WHERE cookie_hash = ?`,
          nextHintsUsed,
          cookieHash,
        );
        participant.hints_used = nextHintsUsed;

        this.maybeCompactMemory(freshMeta);

        this.broadcast({ type: "event", event: questionEvent });
        this.broadcast({ type: "event", event: answerEvent });

        const latestQuota = await quotaGate.getStatus(cookieHash);
        const latestParticipantRow = this.ctx.storage.sql
          .exec<ParticipantRow>(
            `SELECT * FROM participants WHERE cookie_hash = ?`,
            cookieHash,
          )
          .one();

        return {
          ok: true,
          questionEvent,
          answerEvent,
          quota: latestQuota,
          participant: toParticipantState(latestParticipantRow),
          stats: {
            ...stats,
            activePresence: this.ctx.getWebSockets().length,
          },
        };
      } catch (error) {
        await quotaGate.refundToken(reservation.reservationId);
        await budget.refund(callId);
        const latestQuota = await quotaGate.getStatus(cookieHash);
        const message =
          error instanceof AiUnavailableError
            ? error.message
            : "The Oracle could not be reached. Your token was refunded.";
        return {
          ok: false,
          error: "ai_unavailable",
          message,
          quota: latestQuota,
        };
      } finally {
        this.broadcast({
          type: "oracle_idle",
          actorHandle: participant.handle,
        });
      }
    };

    // Serialize AI turns inside this chamber WITHOUT blocking concurrent guesses
    const resultPromise = this.aiQueue.then(runTask, runTask);
    this.aiQueue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  onRankChanged(oldRank: number, newRank: number): void {
    const meta = this.getMeta();
    if (!meta) return;

    this.ctx.storage.sql.exec(
      `UPDATE level_meta SET current_rank = ? WHERE riddle_id = ?`,
      newRank,
      meta.riddle_id,
    );
    const event = this.insertEvent(
      "rank_shift",
      "Ladder",
      `Shifted from Level ${oldRank} to Level ${newRank}.`,
      0,
    );
    this.broadcast({ type: "rank_shift", oldRank, newRank, event });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const cookieHash = request.headers.get("x-ws-cookie-hash");
    const ipHash = request.headers.get("x-ws-ip-hash");
    if (!cookieHash || !ipHash) {
      return new Response("Missing authenticated socket headers", {
        status: 403,
      });
    }

    const meta = this.getMeta();
    if (!meta) {
      return new Response("Chamber not found", { status: 404 });
    }

    const { row, isNew } = this.ensureParticipant(cookieHash);
    if (isNew) {
      await this.getRegistryStub().recordVisit(meta.riddle_id);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = {
      cookieHash,
      ipHash,
      handle: row.handle,
    };
    server.serializeAttachment(attachment);

    this.broadcastPresence();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    rawMessage: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof rawMessage !== "string") return;

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) {
      ws.send(
        JSON.stringify({
          type: "error",
          message: "Session expired. Reconnecting…",
        }),
      );
      ws.close(1008, "Missing session");
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      ws.send(JSON.stringify({ type: "error", message: "Invalid message." }));
      return;
    }

    if (typeof parsed !== "object" || parsed === null) return;
    const msg = parsed as {
      type?: string;
      text?: string;
      question?: string;
      elapsedMs?: number;
    };

    if (msg.type === "guess" && typeof msg.text === "string") {
      const result = await this.submitGuess(
        attachment.cookieHash,
        msg.text,
        msg.elapsedMs,
      );
      if (result.ok && result.completion) {
        const registry = this.getRegistryStub();
        const [{ progress }, leaderboard] = await Promise.all([
          registry.getPlayerProgress(attachment.cookieHash),
          registry.getSpeedLeaderboard(attachment.cookieHash),
        ]);
        ws.send(
          JSON.stringify({
            type: "guess_result",
            result: { ...result, progress, leaderboard },
          }),
        );
      } else {
        ws.send(JSON.stringify({ type: "guess_result", result }));
      }
      return;
    }

    if (msg.type === "hint" && typeof msg.question === "string") {
      const result = await this.askOracle(
        attachment.cookieHash,
        attachment.ipHash,
        msg.question,
        msg.elapsedMs,
      );
      ws.send(JSON.stringify({ type: "hint_result", result }));
      return;
    }

    ws.send(JSON.stringify({ type: "error", message: "Unknown action." }));
  }

  webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): void {
    try {
      ws.close(code, reason);
    } catch {
      // Socket may already be closed
    }
    this.broadcastPresence(ws);
  }

  webSocketError(ws: WebSocket, _error: unknown): void {
    this.broadcastPresence(ws);
  }
}
