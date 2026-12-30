import { DurableObject } from "cloudflare:workers";
import type { Env, GlobalBudgetStatus, GlobalConsumeResult } from "../types";

const WINDOW_5H_MS = 5 * 60 * 60 * 1000;
const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const PRUNE_MS = 48 * 60 * 60 * 1000;
const DEFAULT_LIMIT_5H = 180;
const DEFAULT_LIMIT_24H = 500;

function parsePositiveLimit(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  return fallback;
}

export class GlobalBudget extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS global_calls (
          id TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_global_calls_time
          ON global_calls (created_at);
      `);
    });
  }

  private readStatus(now: number): GlobalBudgetStatus {
    const limit5h = parsePositiveLimit(
      this.env.GLOBAL_LIMIT_5H,
      DEFAULT_LIMIT_5H,
    );
    const limit24h = parsePositiveLimit(
      this.env.GLOBAL_LIMIT_24H,
      DEFAULT_LIMIT_24H,
    );

    const row5h = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM global_calls WHERE created_at > ?`,
        now - WINDOW_5H_MS,
      )
      .one();

    const row24h = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM global_calls WHERE created_at > ?`,
        now - WINDOW_24H_MS,
      )
      .one();

    const used5h = Number(row5h.count);
    const used24h = Number(row24h.count);
    const paused = used5h >= limit5h || used24h >= limit24h;

    let nextResetAt: number | null = null;
    if (used5h >= limit5h && row5h.oldest !== null) {
      nextResetAt = Number(row5h.oldest) + WINDOW_5H_MS;
    } else if (used24h >= limit24h && row24h.oldest !== null) {
      nextResetAt = Number(row24h.oldest) + WINDOW_24H_MS;
    }

    return {
      used5h,
      limit5h,
      remaining5h: Math.max(0, limit5h - used5h),
      used24h,
      limit24h,
      remaining24h: Math.max(0, limit24h - used24h),
      paused,
      nextResetAt,
    };
  }

  getStatus(): GlobalBudgetStatus {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `DELETE FROM global_calls WHERE created_at <= ?`,
      now - PRUNE_MS,
    );
    return this.readStatus(now);
  }

  consume(): GlobalConsumeResult {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `DELETE FROM global_calls WHERE created_at <= ?`,
      now - PRUNE_MS,
    );

    const current = this.readStatus(now);
    if (current.paused) {
      return { ok: false, callId: null, status: current };
    }

    const callId = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO global_calls (id, created_at) VALUES (?, ?)`,
      callId,
      now,
    );

    return { ok: true, callId, status: this.readStatus(now) };
  }

  refund(callId: string): void {
    this.ctx.storage.sql.exec(`DELETE FROM global_calls WHERE id = ?`, callId);
  }
}
