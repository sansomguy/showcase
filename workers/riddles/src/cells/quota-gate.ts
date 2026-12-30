import { DurableObject } from "cloudflare:workers";
import type {
  AiAction,
  Env,
  QuotaStatus,
  ReserveTokenResult,
} from "../types";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const PRUNE_MS = 48 * 60 * 60 * 1000;

export const MAX_IP_TOKENS = 30;
export const MAX_COOKIE_TOKENS = 3;
export const MAX_COOKIE_RIDDLES = 1;
export const MAX_IP_RIDDLES = 10;

export class QuotaGate extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS token_ledger (
          reservation_id TEXT PRIMARY KEY,
          cookie_hash TEXT NOT NULL,
          action TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ledger_window
          ON token_ledger (created_at, status);
        CREATE INDEX IF NOT EXISTS idx_ledger_cookie
          ON token_ledger (cookie_hash, created_at, status);
        CREATE TABLE IF NOT EXISTS riddle_creations (
          riddle_id TEXT PRIMARY KEY,
          cookie_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_riddles_window
          ON riddle_creations (created_at);
        CREATE INDEX IF NOT EXISTS idx_riddles_cookie
          ON riddle_creations (cookie_hash, created_at);
      `);
    });
  }

  private prune(now: number): void {
    const cutoff = now - PRUNE_MS;
    this.ctx.storage.sql.exec(
      `DELETE FROM token_ledger WHERE created_at <= ?`,
      cutoff,
    );
    this.ctx.storage.sql.exec(
      `DELETE FROM riddle_creations WHERE created_at <= ?`,
      cutoff,
    );
  }

  private readStatus(cookieHash: string, now: number): QuotaStatus {
    const windowStart = now - WINDOW_MS;

    const ipTokenRow = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM token_ledger
         WHERE status IN ('reserved', 'committed') AND created_at > ?`,
        windowStart,
      )
      .one();

    const cookieTokenRow = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM token_ledger
         WHERE cookie_hash = ? AND status IN ('reserved', 'committed') AND created_at > ?`,
        cookieHash,
        windowStart,
      )
      .one();

    const ipRiddleRow = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM riddle_creations
         WHERE created_at > ?`,
        windowStart,
      )
      .one();

    const cookieRiddleRow = this.ctx.storage.sql
      .exec<{ count: number; oldest: number | null }>(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM riddle_creations
         WHERE cookie_hash = ? AND created_at > ?`,
        cookieHash,
        windowStart,
      )
      .one();

    const ipTokensUsed = Number(ipTokenRow.count);
    const cookieTokensUsed = Number(cookieTokenRow.count);
    const ipRiddlesUsed = Number(ipRiddleRow.count);
    const cookieRiddlesUsed = Number(cookieRiddleRow.count);

    let nextTokenResetAt: number | null = null;
    if (cookieTokensUsed >= MAX_COOKIE_TOKENS && cookieTokenRow.oldest !== null) {
      nextTokenResetAt = Number(cookieTokenRow.oldest) + WINDOW_MS;
    } else if (ipTokensUsed >= MAX_IP_TOKENS && ipTokenRow.oldest !== null) {
      nextTokenResetAt = Number(ipTokenRow.oldest) + WINDOW_MS;
    } else if (cookieTokenRow.oldest !== null) {
      nextTokenResetAt = Number(cookieTokenRow.oldest) + WINDOW_MS;
    }

    let nextRiddleResetAt: number | null = null;
    if (cookieRiddlesUsed >= MAX_COOKIE_RIDDLES && cookieRiddleRow.oldest !== null) {
      nextRiddleResetAt = Number(cookieRiddleRow.oldest) + WINDOW_MS;
    } else if (ipRiddlesUsed >= MAX_IP_RIDDLES && ipRiddleRow.oldest !== null) {
      nextRiddleResetAt = Number(ipRiddleRow.oldest) + WINDOW_MS;
    }

    return {
      cookieTokensUsed,
      cookieTokensRemaining: Math.max(0, MAX_COOKIE_TOKENS - cookieTokensUsed),
      cookieTokensLimit: MAX_COOKIE_TOKENS,
      ipTokensUsed,
      ipTokensRemaining: Math.max(0, MAX_IP_TOKENS - ipTokensUsed),
      ipTokensLimit: MAX_IP_TOKENS,
      cookieRiddlesUsed,
      cookieRiddlesLimit: MAX_COOKIE_RIDDLES,
      ipRiddlesUsed,
      ipRiddlesLimit: MAX_IP_RIDDLES,
      canCreateRiddle:
        cookieRiddlesUsed < MAX_COOKIE_RIDDLES &&
        ipRiddlesUsed < MAX_IP_RIDDLES,
      nextTokenResetAt,
      nextRiddleResetAt,
    };
  }

  getStatus(cookieHash: string): QuotaStatus {
    const now = Date.now();
    this.prune(now);
    return this.readStatus(cookieHash, now);
  }

  reserveToken(cookieHash: string, action: AiAction): ReserveTokenResult {
    const now = Date.now();
    this.prune(now);
    const current = this.readStatus(cookieHash, now);

    if (current.cookieTokensUsed >= MAX_COOKIE_TOKENS) {
      return { ok: false, reason: "cookie_limit", status: current };
    }
    if (current.ipTokensUsed >= MAX_IP_TOKENS) {
      return { ok: false, reason: "ip_limit", status: current };
    }

    const reservationId = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO token_ledger (reservation_id, cookie_hash, action, status, created_at)
       VALUES (?, ?, ?, 'reserved', ?)`,
      reservationId,
      cookieHash,
      action,
      now,
    );

    return {
      ok: true,
      reservationId,
      status: this.readStatus(cookieHash, now),
    };
  }

  commitToken(reservationId: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE token_ledger SET status = 'committed'
       WHERE reservation_id = ? AND status = 'reserved'`,
      reservationId,
    );
  }

  refundToken(reservationId: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE token_ledger SET status = 'refunded'
       WHERE reservation_id = ? AND status IN ('reserved', 'committed')`,
      reservationId,
    );
  }

  claimRiddleCreation(
    cookieHash: string,
    riddleId: string,
  ):
    | { ok: true; status: QuotaStatus }
    | {
        ok: false;
        reason: "cookie_riddle_limit" | "ip_riddle_limit";
        status: QuotaStatus;
      } {
    const now = Date.now();
    this.prune(now);
    const current = this.readStatus(cookieHash, now);

    if (current.cookieRiddlesUsed >= MAX_COOKIE_RIDDLES) {
      return { ok: false, reason: "cookie_riddle_limit", status: current };
    }
    if (current.ipRiddlesUsed >= MAX_IP_RIDDLES) {
      return { ok: false, reason: "ip_riddle_limit", status: current };
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO riddle_creations (riddle_id, cookie_hash, created_at)
       VALUES (?, ?, ?)`,
      riddleId,
      cookieHash,
      now,
    );

    return { ok: true, status: this.readStatus(cookieHash, now) };
  }

  releaseRiddleCreation(riddleId: string): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM riddle_creations WHERE riddle_id = ?`,
      riddleId,
    );
  }
}
