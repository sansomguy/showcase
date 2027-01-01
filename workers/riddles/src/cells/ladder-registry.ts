import { DurableObject } from "cloudflare:workers";
import { SEED_RIDDLES } from "../seed";
import { buildTitlePreview, LOCATION_HINT, resolveWorkerEnv } from "../shared";
import type {
  Env,
  LadderItem,
  LevelCompletion,
  PlayerProgress,
  RankChangeNotification,
  SpeedLeaderboard,
} from "../types";

const ALARM_DELAY_MS = 5 * 60 * 1000;
const HYSTERESIS_MARGIN = 0.35;
const IMMEDIATE_REBALANCE_EVERY = 5;
const PROVISIONAL_RANK = 2;
const PROVISIONAL_SAMPLE_SIZE = 10;
const SKIP_PERCENTILE = 95;

type ResultRow = Pick<LevelCompletion, "riddleId" | "outcome" | "elapsedMs"> &
  Record<string, SqlStorageValue>;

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
        CREATE TABLE IF NOT EXISTS level_results (
          cookie_hash TEXT NOT NULL,
          riddle_id TEXT NOT NULL,
          outcome TEXT NOT NULL,
          elapsed_ms INTEGER,
          contribution_pending INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (cookie_hash, riddle_id)
        );
        CREATE INDEX IF NOT EXISTS idx_level_results_times
          ON level_results (riddle_id, elapsed_ms) WHERE outcome = 'solved';
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_contribution
          ON level_results (cookie_hash) WHERE contribution_pending = 1;
        CREATE TABLE IF NOT EXISTS current_levels (
          cookie_hash TEXT PRIMARY KEY,
          riddle_id TEXT NOT NULL,
          started_at INTEGER NOT NULL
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
    const pending = this.getPendingCompletion(cookieHash);
    const pinned = this.ctx.storage.sql
      .exec<{ riddle_id: string }>(
        `SELECT riddle_id FROM current_levels WHERE cookie_hash = ?`,
        cookieHash,
      )
      .toArray()[0];
    const nextRow =
      ladder.find(
        (row) =>
          row.riddle_id === pinned?.riddle_id &&
          !completedSet.has(row.riddle_id),
      ) ?? ladder.find((row) => !completedSet.has(row.riddle_id));

    if (pending) {
      return {
        activeRiddleId: pending.riddleId,
        progress: {
          completedCount,
          totalLevels,
          currentRank: Number(
            ladder.find((row) => row.riddle_id === pending.riddleId)
              ?.current_rank ?? 1,
          ),
          allCompleted: completedCount === totalLevels,
        },
      };
    }

    if (nextRow) {
      if (pinned?.riddle_id !== nextRow.riddle_id) {
        this.ctx.storage.sql.exec(
          `INSERT INTO current_levels (cookie_hash, riddle_id, started_at) VALUES (?, ?, ?)
           ON CONFLICT(cookie_hash) DO UPDATE SET riddle_id = excluded.riddle_id, started_at = excluded.started_at`,
          cookieHash,
          nextRow.riddle_id,
          Date.now(),
        );
      }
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

  getPendingCompletion(cookieHash: string): LevelCompletion | null {
    return this.ctx.storage.sql
      .exec<ResultRow>(
        `SELECT riddle_id AS riddleId, outcome, elapsed_ms AS elapsedMs
         FROM level_results WHERE cookie_hash = ? AND contribution_pending = 1`,
        cookieHash,
      )
      .toArray()[0] ?? null;
  }

  getCompletion(cookieHash: string, riddleId: string): LevelCompletion | null {
    return this.ctx.storage.sql
      .exec<ResultRow>(
        `SELECT riddle_id AS riddleId, outcome, elapsed_ms AS elapsedMs
         FROM level_results WHERE cookie_hash = ? AND riddle_id = ?`,
        cookieHash,
        riddleId,
      )
      .toArray()[0] ?? null;
  }

  dismissContribution(cookieHash: string, riddleId: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE level_results SET contribution_pending = 0 WHERE cookie_hash = ? AND riddle_id = ?`,
      cookieHash,
      riddleId,
    );
  }

  getSpeedLeaderboard(cookieHash: string): SpeedLeaderboard {
    const rows = this.ctx.storage.sql
      .exec<{
        cookie_hash: string;
        rank: number;
        percentile: number;
        solved: number;
        skipped: number;
      }>(
        `WITH solve_times AS (
         SELECT cookie_hash,
                RANK() OVER (PARTITION BY riddle_id ORDER BY elapsed_ms) - 1 AS faster,
                COUNT(*) OVER (PARTITION BY riddle_id, elapsed_ms) AS tied,
                COUNT(*) OVER (PARTITION BY riddle_id) AS sample_size
         FROM level_results WHERE outcome = 'solved'
       ), scores AS (
         SELECT cookie_hash, 1 AS solved, 0 AS skipped,
                CASE WHEN sample_size = 1 THEN 50
                     ELSE MIN(? - 0.01, 100.0 * (faster + (tied - 1) / 2.0) / (sample_size - 1))
                END AS percentile
         FROM solve_times
         UNION ALL
         SELECT cookie_hash, 0, 1, ? FROM level_results WHERE outcome = 'skipped'
       ), players AS (
         SELECT cookie_hash, AVG(percentile) AS percentile, SUM(solved) AS solved, SUM(skipped) AS skipped
         FROM scores GROUP BY cookie_hash
       ), ranked AS (
         SELECT *, RANK() OVER (ORDER BY percentile, solved DESC) AS rank FROM players
       ), leaders AS (
         SELECT * FROM ranked ORDER BY rank, cookie_hash LIMIT 10
       )
       SELECT * FROM leaders
       UNION
       SELECT * FROM ranked WHERE cookie_hash = ?
       ORDER BY rank, cookie_hash`,
        SKIP_PERCENTILE,
        SKIP_PERCENTILE,
        cookieHash,
      )
      .toArray();
    const toRank = (row: (typeof rows)[number]) => ({
      rank: row.rank,
      handle: `Player #${row.cookie_hash.slice(0, 8).toUpperCase()}`,
      percentile: row.percentile,
      solved: row.solved,
      skipped: row.skipped,
    });
    const player = rows.find((row) => row.cookie_hash === cookieHash);
    return {
      leaders: rows.slice(0, 10).map(toRank),
      player: player ? toRank(player) : null,
    };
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
    const updated = this.ctx.storage.sql
      .exec<{ unique_visitors: number }>(
        `UPDATE ladder SET unique_visitors = unique_visitors + 1 WHERE riddle_id = ? RETURNING unique_visitors`,
        riddleId,
      )
      .toArray()[0];
    if (
      updated?.unique_visitors === PROVISIONAL_SAMPLE_SIZE &&
      (await this.ctx.storage.getAlarm()) === null
    ) {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_DELAY_MS);
    }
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

  async finishLevel(
    cookieHash: string,
    riddleId: string,
    outcome: LevelCompletion["outcome"],
  ): Promise<{ result: LevelCompletion; inserted: boolean } | null> {
    await this.ensureSeeded();
    const existing = this.getCompletion(cookieHash, riddleId);
    if (existing) return { result: existing, inserted: false };
    if (this.getPendingCompletion(cookieHash)) return null;
    const now = Date.now();
    const attempt = this.ctx.storage.sql
      .exec<{ started_at: number }>(
        `SELECT started_at FROM current_levels AS current
         WHERE current.cookie_hash = ? AND current.riddle_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM user_progress AS progress
             WHERE progress.cookie_hash = current.cookie_hash AND progress.riddle_id = current.riddle_id
           )`,
        cookieHash,
        riddleId,
      )
      .toArray()[0];
    if (!attempt) return null;
    const elapsedMs =
      outcome === "solved" ? Math.max(0, now - attempt.started_at) : null;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO level_results (cookie_hash, riddle_id, outcome, elapsed_ms) VALUES (?, ?, ?, ?)`,
        cookieHash,
        riddleId,
        outcome,
        elapsedMs,
      );
      this.ctx.storage.sql.exec(
        `INSERT INTO user_progress (cookie_hash, riddle_id, source, completed_at) VALUES (?, ?, ?, ?)`,
        cookieHash,
        riddleId,
        outcome,
        now,
      );
      if (outcome === "solved") {
        this.ctx.storage.sql.exec(
          `UPDATE ladder SET unique_solvers = unique_solvers + 1, total_guesses = total_guesses + 1 WHERE riddle_id = ?`,
          riddleId,
        );
      }
    });
    if (outcome === "solved") {
      this.ctx.waitUntil(this.scheduleRebalance());
    }
    return { result: { riddleId, outcome, elapsedMs }, inserted: true };
  }

  private async scheduleRebalance(): Promise<void> {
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
  }

  async registerNewRiddle(input: {
    riddleId: string;
    titlePreview: string;
    authorHandle: string;
    authorCookieHash?: string;
    afterRiddleId?: string;
  }): Promise<number | null> {
    await this.ensureSeeded();
    if (
      input.afterRiddleId &&
      (!input.authorCookieHash ||
        this.getPendingCompletion(input.authorCookieHash)?.riddleId !==
          input.afterRiddleId)
    )
      return null;
    const maxRow = this.ctx.storage.sql
      .exec<{ maxRank: number | null }>(
        `SELECT MAX(current_rank) AS maxRank FROM ladder`,
      )
      .one();
    const endRank = (maxRow.maxRank ?? 0) + 1;
    const nextRank = input.afterRiddleId
      ? Math.min(PROVISIONAL_RANK, endRank)
      : endRank;
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE ladder SET current_rank = current_rank + 1 WHERE current_rank >= ?`,
        nextRank,
      );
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
        if (input.afterRiddleId)
          this.dismissContribution(input.authorCookieHash, input.afterRiddleId);
      }
    });
    return nextRank;
  }

  async rebalanceNow(): Promise<RankChangeNotification[]> {
    await this.ensureSeeded();
    const rows = this.ctx.storage.sql
      .exec<LadderRow>(
        `SELECT * FROM ladder ORDER BY current_rank ASC, created_at ASC`,
      )
      .toArray();

    const ranked = rows
      .filter((row) => row.unique_visitors >= PROVISIONAL_SAMPLE_SIZE)
      .map((row) => ({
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

    let rankedIndex = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].unique_visitors < PROVISIONAL_SAMPLE_SIZE) continue;
      const { row } = ranked[rankedIndex++];
      const nextRank = i + 1;
      const oldRank = Number(row.current_rank);
      if (oldRank !== nextRank) {
        this.ctx.storage.sql.exec(
          `UPDATE ladder SET current_rank = ?, last_ranked_at = ? WHERE riddle_id = ?`,
          nextRank,
          now,
          row.riddle_id,
        );
        changes.push({
          riddleId: row.riddle_id,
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
