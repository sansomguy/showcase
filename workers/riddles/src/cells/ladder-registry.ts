import { DurableObject } from "cloudflare:workers";
import { SEED_RIDDLES } from "../seed";
import { buildTitlePreview, LOCATION_HINT, resolveWorkerEnv } from "../shared";
import type {
  Env,
  LadderItem,
  PlayerProgress,
  RankChangeNotification,
} from "../types";

const ALARM_DELAY_MS = 5 * 60 * 1000;
const HYSTERESIS_MARGIN = 0.35;
const IMMEDIATE_REBALANCE_EVERY = 5;

interface LadderRow {
  [key: string]: SqlStorageValue;
  riddle_id: string;
  title_preview: string;
  author_handle: string;
  current_rank: number;
  unique_solvers: number;
  unique_visitors: number;
  total_guesses: number;
  created_at: number;
  last_ranked_at: number;
}

export function computeEaseScore(
  uniqueSolvers: number,
  uniqueVisitors: number,
): number {
  return (
    uniqueSolvers * 1.5 +
    ((uniqueSolvers + 1) / (uniqueVisitors + 4)) * 10
  );
}

function toLadderItem(row: LadderRow): LadderItem {
  const uniqueSolvers = Number(row.unique_solvers);
  const uniqueVisitors = Number(row.unique_visitors);
  return {
    riddleId: row.riddle_id,
    titlePreview: row.title_preview,
    authorHandle: row.author_handle,
    currentRank: Number(row.current_rank),
    uniqueSolvers,
    uniqueVisitors,
    totalGuesses: Number(row.total_guesses),
    easeScore: Number(computeEaseScore(uniqueSolvers, uniqueVisitors).toFixed(2)),
    createdAt: Number(row.created_at),
  };
}

export class LadderRegistry extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS ladder (
          riddle_id TEXT PRIMARY KEY,
          title_preview TEXT NOT NULL,
          author_handle TEXT NOT NULL,
          current_rank INTEGER NOT NULL,
          unique_solvers INTEGER NOT NULL DEFAULT 0,
          unique_visitors INTEGER NOT NULL DEFAULT 0,
          total_guesses INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          last_ranked_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS registry_meta (
          key TEXT PRIMARY KEY,
          value INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_progress (
          cookie_hash TEXT NOT NULL,
          riddle_id TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'solved',
          completed_at INTEGER NOT NULL,
          PRIMARY KEY (cookie_hash, riddle_id)
        );
      `);
    });
  }

  private getLevelStub(riddleId: string) {
    return resolveWorkerEnv(this.env).LEVEL_SESSION.getByName(
      `level:${riddleId}`,
      { locationHint: LOCATION_HINT },
    );
  }

  async ensureSeeded(): Promise<void> {
    const countRow = this.ctx.storage.sql
      .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM ladder`)
      .one();
    if (Number(countRow.count) > 0) {
      // Idempotently backfill multi-modal Echo seed timelines on existing live dev DOs
      const seededFlag = this.ctx.storage.sql
        .exec<{ value: number }>(
          `SELECT value FROM registry_meta WHERE key = 'seed_timeline_v1'`,
        )
        .toArray();
      if (!seededFlag[0]) {
        await Promise.all(
          SEED_RIDDLES.map((seed) =>
            this.getLevelStub(seed.riddleId).seedTimelineIfEmpty(
              seed.seedTimeline,
            ),
          ),
        );
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO registry_meta (key, value) VALUES ('seed_timeline_v1', 1)`,
        );
      }
      return;
    }

    const now = Date.now();
    await Promise.all(
      SEED_RIDDLES.map(async (seed, index) => {
        const rank = index + 1;
        this.ctx.storage.sql.exec(
          `INSERT OR IGNORE INTO ladder (
            riddle_id, title_preview, author_handle, current_rank,
            unique_solvers, unique_visitors, total_guesses, created_at, last_ranked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seed.riddleId,
          buildTitlePreview(seed.prompt),
          seed.authorHandle,
          rank,
          seed.seedSolvers,
          seed.seedVisitors,
          seed.seedVisitors + seed.seedSolvers,
          now - (SEED_RIDDLES.length - index) * 60_000,
          now,
        );
        await this.getLevelStub(seed.riddleId).initLevel({
          riddleId: seed.riddleId,
          prompt: seed.prompt,
          canonicalAnswer: seed.canonicalAnswer,
          acceptedAliases: seed.acceptedAliases,
          authorHandle: seed.authorHandle,
          currentRank: rank,
          createdAt: now - (SEED_RIDDLES.length - index) * 60_000,
          seedTimeline: seed.seedTimeline,
        });
      }),
    );
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO registry_meta (key, value) VALUES ('seed_timeline_v1', 1)`,
    );
  }

  async getPlayerProgress(cookieHash: string): Promise<{
    activeRiddleId: string | null;
    progress: PlayerProgress;
  }> {
    await this.ensureSeeded();
    const ladder = this.ctx.storage.sql
      .exec<LadderRow>(
        `SELECT * FROM ladder ORDER BY current_rank ASC, created_at ASC`,
      )
      .toArray();
    const completedRows = this.ctx.storage.sql
      .exec<{ riddle_id: string }>(
        `SELECT riddle_id FROM user_progress WHERE cookie_hash = ?`,
        cookieHash,
      )
      .toArray();
    const completedSet = new Set(completedRows.map((row) => row.riddle_id));

    const totalLevels = ladder.length;
    const completedCount = ladder.filter((row) =>
      completedSet.has(row.riddle_id),
    ).length;
    const nextRow = ladder.find((row) => !completedSet.has(row.riddle_id));

    if (nextRow) {
      return {
        activeRiddleId: nextRow.riddle_id,
        progress: {
          completedCount,
          totalLevels,
          currentRank: Number(nextRow.current_rank),
          allCompleted: false,
        },
      };
    }

    const lastRow = ladder.at(-1);
    return {
      activeRiddleId: lastRow?.riddle_id ?? null,
      progress: {
        completedCount,
        totalLevels,
        currentRank: totalLevels,
        allCompleted: totalLevels > 0,
      },
    };
  }

  async canAccessLevel(cookieHash: string, riddleId: string): Promise<boolean> {
    const { activeRiddleId } = await this.getPlayerProgress(cookieHash);
    if (activeRiddleId === riddleId) return true;
    const rows = this.ctx.storage.sql
      .exec<{ riddle_id: string }>(
        `SELECT riddle_id FROM user_progress WHERE cookie_hash = ? AND riddle_id = ? LIMIT 1`,
        cookieHash,
        riddleId,
      )
      .toArray();
    return Boolean(rows[0]);
  }

  async getLadder(): Promise<LadderItem[]> {
    await this.ensureSeeded();
    const rows = this.ctx.storage.sql
      .exec<LadderRow>(
        `SELECT * FROM ladder ORDER BY current_rank ASC, created_at ASC`,
      )
      .toArray();
    return rows.map(toLadderItem);
  }

  async resolveLevelId(idOrRank: string): Promise<string | null> {
    await this.ensureSeeded();
    const trimmed = idOrRank.trim();
    if (/^\d+$/.test(trimmed)) {
      const rank = Number(trimmed);
      const rows = this.ctx.storage.sql
        .exec<{ riddle_id: string }>(
          `SELECT riddle_id FROM ladder WHERE current_rank = ? LIMIT 1`,
          rank,
        )
        .toArray();
      return rows[0]?.riddle_id ?? null;
    }

    const rows = this.ctx.storage.sql
      .exec<{ riddle_id: string }>(
        `SELECT riddle_id FROM ladder WHERE riddle_id = ? LIMIT 1`,
        trimmed,
      )
      .toArray();
    return rows[0]?.riddle_id ?? null;
  }

  async getLevelStats(riddleId: string): Promise<{
    currentRank: number;
    totalLevels: number;
    uniqueSolvers: number;
    uniqueVisitors: number;
    totalGuesses: number;
  } | null> {
    await this.ensureSeeded();
    const totalRow = this.ctx.storage.sql
      .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM ladder`)
      .one();
    const rows = this.ctx.storage.sql
      .exec<LadderRow>(
        `SELECT * FROM ladder WHERE riddle_id = ? LIMIT 1`,
        riddleId,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;

    return {
      currentRank: Number(row.current_rank),
      totalLevels: Number(totalRow.count),
      uniqueSolvers: Number(row.unique_solvers),
      uniqueVisitors: Number(row.unique_visitors),
      totalGuesses: Number(row.total_guesses),
    };
  }

  async recordVisit(riddleId: string): Promise<void> {
    await this.ensureSeeded();
    this.ctx.storage.sql.exec(
      `UPDATE ladder SET unique_visitors = unique_visitors + 1 WHERE riddle_id = ?`,
      riddleId,
    );
  }

  async recordGuess(riddleId: string): Promise<{
    currentRank: number;
    totalLevels: number;
    uniqueSolvers: number;
    uniqueVisitors: number;
    totalGuesses: number;
  }> {
    await this.ensureSeeded();
    this.ctx.storage.sql.exec(
      `UPDATE ladder SET total_guesses = total_guesses + 1 WHERE riddle_id = ?`,
      riddleId,
    );
    const stats = await this.getLevelStats(riddleId);
    return (
      stats ?? {
        currentRank: 1,
        totalLevels: 1,
        uniqueSolvers: 0,
        uniqueVisitors: 0,
        totalGuesses: 1,
      }
    );
  }

  async recordSolve(
    riddleId: string,
    cookieHash?: string,
  ): Promise<{
    currentRank: number;
    totalLevels: number;
    uniqueSolvers: number;
    uniqueVisitors: number;
    totalGuesses: number;
  }> {
    await this.ensureSeeded();
    this.ctx.storage.sql.exec(
      `UPDATE ladder
       SET unique_solvers = unique_solvers + 1,
           total_guesses = total_guesses + 1
       WHERE riddle_id = ?`,
      riddleId,
    );
    if (cookieHash) {
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO user_progress (cookie_hash, riddle_id, source, completed_at)
         VALUES (?, ?, 'solved', ?)`,
        cookieHash,
        riddleId,
        Date.now(),
      );
    }

    const pendingRow = this.ctx.storage.sql
      .exec<{ value: number }>(
        `INSERT INTO registry_meta (key, value) VALUES ('solves_since_rank', 1)
         ON CONFLICT(key) DO UPDATE SET value = value + 1
         RETURNING value`,
      )
      .one();

    if (Number(pendingRow.value) >= IMMEDIATE_REBALANCE_EVERY) {
      await this.rebalanceNow();
    } else {
      const existingAlarm = await this.ctx.storage.getAlarm();
      if (existingAlarm === null) {
        await this.ctx.storage.setAlarm(Date.now() + ALARM_DELAY_MS);
      }
    }

    const stats = await this.getLevelStats(riddleId);
    return (
      stats ?? {
        currentRank: 1,
        totalLevels: 1,
        uniqueSolvers: 1,
        uniqueVisitors: 1,
        totalGuesses: 1,
      }
    );
  }

  async registerNewRiddle(input: {
    riddleId: string;
    titlePreview: string;
    authorHandle: string;
    authorCookieHash?: string;
  }): Promise<number> {
    await this.ensureSeeded();
    const maxRow = this.ctx.storage.sql
      .exec<{ maxRank: number | null }>(
        `SELECT MAX(current_rank) AS maxRank FROM ladder`,
      )
      .one();
    const nextRank = (maxRow.maxRank === null ? 0 : Number(maxRow.maxRank)) + 1;
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO ladder (
        riddle_id, title_preview, author_handle, current_rank,
        unique_solvers, unique_visitors, total_guesses, created_at, last_ranked_at
      ) VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)`,
      input.riddleId,
      input.titlePreview,
      input.authorHandle,
      nextRank,
      now,
      now,
    );
    if (input.authorCookieHash) {
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO user_progress (cookie_hash, riddle_id, source, completed_at)
         VALUES (?, ?, 'authored', ?)`,
        input.authorCookieHash,
        input.riddleId,
        now,
      );
    }
    return nextRank;
  }

  async rebalanceNow(): Promise<RankChangeNotification[]> {
    await this.ensureSeeded();
    const rows = this.ctx.storage.sql
      .exec<LadderRow>(
        `SELECT * FROM ladder ORDER BY current_rank ASC, created_at ASC`,
      )
      .toArray();

    const ranked = rows.map((row) => ({
      row,
      score: computeEaseScore(
        Number(row.unique_solvers),
        Number(row.unique_visitors),
      ),
    }));

    // Stable bubble sort with hysteresis prevents noisy oscillation between close ranks
    let swapped = true;
    while (swapped) {
      swapped = false;
      for (let i = 0; i < ranked.length - 1; i++) {
        if (ranked[i + 1].score - ranked[i].score > HYSTERESIS_MARGIN) {
          const tmp = ranked[i];
          ranked[i] = ranked[i + 1];
          ranked[i + 1] = tmp;
          swapped = true;
        }
      }
    }

    const now = Date.now();
    const changes: RankChangeNotification[] = [];

    for (let i = 0; i < ranked.length; i++) {
      const nextRank = i + 1;
      const oldRank = Number(ranked[i].row.current_rank);
      if (oldRank !== nextRank) {
        this.ctx.storage.sql.exec(
          `UPDATE ladder SET current_rank = ?, last_ranked_at = ? WHERE riddle_id = ?`,
          nextRank,
          now,
          ranked[i].row.riddle_id,
        );
        changes.push({
          riddleId: ranked[i].row.riddle_id,
          oldRank,
          newRank: nextRank,
        });
      }
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO registry_meta (key, value) VALUES ('solves_since_rank', 0)
       ON CONFLICT(key) DO UPDATE SET value = 0`,
    );

    await Promise.all(
      changes.map((change) =>
        this.getLevelStub(change.riddleId).onRankChanged(
          change.oldRank,
          change.newRank,
        ),
      ),
    );

    return changes;
  }

  async alarm(): Promise<void> {
    await this.rebalanceNow();
  }
}
