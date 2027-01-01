import { DurableObject } from "cloudflare:workers";
import {
  AiUnavailableError,
  generateRiddle,
  validateContribution,
  reviewContribution,
  type ContributionInput,
  verifyRiddle,
} from "../ai/opencode-go";
import {
  buildTitlePreview,
  formatAuthorHandle,
  hashDraftKey,
  LOCATION_HINT,
  resolveWorkerEnv,
} from "../shared";
import type {
  DraftState,
  DraftTurn,
  DraftVerification,
  Env,
  GlobalBudgetStatus,
  QuotaStatus,
} from "../types";

export const MAX_DRAFT_TURNS = 3;

interface DraftStateRow {
  [key: string]: SqlStorageValue;
  id: number;
  turn_count: number;
  prompt: string;
  canonical_answer: string;
  accepted_aliases: string;
  last_verified_hash: string | null;
  last_verification_json: string | null;
  updated_at: number | null;
}

interface DraftTurnRow {
  [key: string]: SqlStorageValue;
  seq: number;
  mode: "generate" | "verify";
  user_input: string;
  ai_feedback: string;
  prompt_snapshot: string;
  answer_snapshot: string;
  valid: number;
  created_at: number;
}

export type DraftActionResult =
  | { ok: true; draft: DraftState; quota: QuotaStatus }
  | {
      ok: false;
      error:
        | "turn_limit"
        | "invalid_input"
        | "cookie_limit"
        | "ip_limit"
        | "global_limit"
        | "ai_unavailable";
      message: string;
      draft: DraftState;
      quota?: QuotaStatus;
      globalBudget?: GlobalBudgetStatus;
    };

export type PublishResult =
  | { ok: true; riddleId: string; rank: number; draft: DraftState; quota: QuotaStatus }
  | {
      ok: false;
      error:
        | "invalid_input"
        | "needs_verification"
        | "cookie_riddle_limit"
        | "ip_riddle_limit"
        | "publish_failed";
      message: string;
      draft: DraftState;
      quota?: QuotaStatus;
    };

type ContributionAssessment = {
  verdict: "accept" | "review" | "reject";
  message: string;
  suggestedPrompt?: string;
};

type StoredAssessment = {
  key: string;
  assessment: ContributionAssessment;
  reviewed: boolean;
};

const CONTRIBUTION_ASSESSMENT_KEY = "contributionAssessment";
const JEV_FEEDBACK = {
  accept: "The clues fit your answer. Your riddle is ready to publish.",
  review:
    "The answer could fit. Deeper review can help explain the connection or suggest clearer wording.",
  reject:
    "Revise the clues so they point to your answer without giving it away.",
};

export type ContributionResult =
  | { ok: true; rank: number }
  | { ok: true; assessment: ContributionAssessment }
  | { ok: false; status: number; message: string };

export class DraftWorkshop extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS draft_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          turn_count INTEGER NOT NULL DEFAULT 0,
          prompt TEXT NOT NULL DEFAULT '',
          canonical_answer TEXT NOT NULL DEFAULT '',
          accepted_aliases TEXT NOT NULL DEFAULT '[]',
          last_verified_hash TEXT,
          last_verification_json TEXT,
          updated_at INTEGER
        );
        INSERT OR IGNORE INTO draft_state (
          id, turn_count, prompt, canonical_answer, accepted_aliases,
          last_verified_hash, last_verification_json, updated_at
        ) VALUES (1, 0, '', '', '[]', NULL, NULL, NULL);
        CREATE TABLE IF NOT EXISTS draft_turns (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          mode TEXT NOT NULL,
          user_input TEXT NOT NULL,
          ai_feedback TEXT NOT NULL,
          prompt_snapshot TEXT NOT NULL,
          answer_snapshot TEXT NOT NULL,
          valid INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
    });
  }

  private readStateRow(): DraftStateRow {
    return this.ctx.storage.sql
      .exec<DraftStateRow>(`SELECT * FROM draft_state WHERE id = 1`)
      .one();
  }

  private readTurns(): DraftTurn[] {
    return this.ctx.storage.sql
      .exec<DraftTurnRow>(`SELECT * FROM draft_turns ORDER BY seq ASC`)
      .toArray()
      .map((row) => ({
        seq: Number(row.seq),
        mode: row.mode,
        userInput: row.user_input,
        aiFeedback: row.ai_feedback,
        promptSnapshot: row.prompt_snapshot,
        answerSnapshot: row.answer_snapshot,
        valid: Number(row.valid) === 1,
        createdAt: Number(row.created_at),
      }));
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

  private getRegistryStub() {
    return resolveWorkerEnv(this.env).LADDER_REGISTRY.getByName(
      "registry:global",
      { locationHint: LOCATION_HINT },
    );
  }

  private getLevelStub(riddleId: string) {
    return resolveWorkerEnv(this.env).LEVEL_SESSION.getByName(
      `level:${riddleId}`,
      { locationHint: LOCATION_HINT },
    );
  }

  async getDraft(): Promise<DraftState> {
    const row = this.readStateRow();
    const turnCount = Number(row.turn_count);
    const aliases = JSON.parse(row.accepted_aliases) as string[];
    const lastVerification = row.last_verification_json
      ? (JSON.parse(row.last_verification_json) as DraftVerification)
      : null;

    let isVerified = false;
    if (row.last_verified_hash && row.prompt && row.canonical_answer) {
      const currentHash = await hashDraftKey(row.prompt, row.canonical_answer);
      isVerified = currentHash === row.last_verified_hash;
    }

    return {
      turnCount,
      maxTurns: MAX_DRAFT_TURNS,
      turnsRemaining: Math.max(0, MAX_DRAFT_TURNS - turnCount),
      prompt: row.prompt,
      canonicalAnswer: row.canonical_answer,
      acceptedAliases: aliases,
      isVerified,
      lastVerification,
      turns: this.readTurns(),
      updatedAt: row.updated_at === null ? null : Number(row.updated_at),
    };
  }

  async resetDraft(): Promise<DraftState> {
    this.ctx.storage.sql.exec(`
      UPDATE draft_state
      SET turn_count = 0,
          prompt = '',
          canonical_answer = '',
          accepted_aliases = '[]',
          last_verified_hash = NULL,
          last_verification_json = NULL,
          updated_at = NULL
      WHERE id = 1;
      DELETE FROM draft_turns;
    `);
    return this.getDraft();
  }

  async generateTurn(
    cookieHash: string,
    ipHash: string,
    input: {
      theme?: string;
      instruction?: string;
      currentPrompt?: string;
      currentAnswer?: string;
    },
  ): Promise<DraftActionResult> {
    const currentRow = this.readStateRow();
    const turnCount = Number(currentRow.turn_count);
    if (turnCount >= MAX_DRAFT_TURNS) {
      return {
        ok: false,
        error: "turn_limit",
        message: "You have used all 3 AI turns for this riddle draft. Publish it or reset to start fresh.",
        draft: await this.getDraft(),
      };
    }

    const theme = (input.theme ?? "").trim().slice(0, 120);
    const instruction = (input.instruction ?? "").trim().slice(0, 280);
    const prevPrompt = (input.currentPrompt ?? currentRow.prompt).trim().slice(0, 600);
    const prevAnswer = (input.currentAnswer ?? currentRow.canonical_answer).trim().slice(0, 60);

    const quotaGate = this.getQuotaStub(ipHash);
    const reservation = await quotaGate.reserveToken(cookieHash, "generate");
    if (!reservation.ok) {
      return {
        ok: false,
        error: reservation.reason,
        message:
          reservation.reason === "cookie_limit"
            ? "You have spent all 3 daily tokens for this browser."
            : "This network has reached the 30 daily AI token ceiling.",
        draft: await this.getDraft(),
        quota: reservation.status,
      };
    }

    const budget = this.getBudgetStub();
    const budgetReservation = await budget.consume();
    if (!budgetReservation.ok || !budgetReservation.callId) {
      await quotaGate.refundToken(reservation.reservationId);
      return {
        ok: false,
        error: "global_limit",
        message: "The Archivist is resting to protect the subscription allowance.",
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
        globalBudget: budgetReservation.status,
      };
    }

    try {
      const result = await generateRiddle(this.env, {
        theme,
        instruction,
        previousDraft: prevPrompt
          ? { prompt: prevPrompt, canonicalAnswer: prevAnswer }
          : undefined,
        turnHistory: this.readTurns(),
        sessionId: `riddles-draft-${cookieHash.slice(0, 16)}`,
      });

      await quotaGate.commitToken(reservation.reservationId);

      const verification: DraftVerification = {
        valid: result.valid,
        clarityScore: result.clarityScore,
        feedback: result.feedback,
        acceptedAliases: result.acceptedAliases,
      };
      const verifiedHash = result.valid
        ? await hashDraftKey(result.prompt, result.canonicalAnswer)
        : null;
      const now = Date.now();

      this.ctx.storage.sql.exec(
        `UPDATE draft_state
         SET turn_count = ?,
             prompt = ?,
             canonical_answer = ?,
             accepted_aliases = ?,
             last_verified_hash = ?,
             last_verification_json = ?,
             updated_at = ?
         WHERE id = 1`,
        turnCount + 1,
        result.prompt,
        result.canonicalAnswer,
        JSON.stringify(result.acceptedAliases),
        verifiedHash,
        JSON.stringify(verification),
        now,
      );

      this.ctx.storage.sql.exec(
        `INSERT INTO draft_turns (
          mode, user_input, ai_feedback, prompt_snapshot, answer_snapshot, valid, created_at
        ) VALUES ('generate', ?, ?, ?, ?, ?, ?)`,
        instruction || theme || "fresh draft",
        result.feedback,
        result.prompt,
        result.canonicalAnswer,
        result.valid ? 1 : 0,
        now,
      );

      return {
        ok: true,
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
      };
    } catch (error) {
      await quotaGate.refundToken(reservation.reservationId);
      await budget.refund(budgetReservation.callId);
      return {
        ok: false,
        error: "ai_unavailable",
        message:
          error instanceof AiUnavailableError
            ? error.message
            : "Could not reach the Archivist. Your token was refunded.",
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
      };
    }
  }

  async verifyTurn(
    cookieHash: string,
    ipHash: string,
    input: { prompt: string; canonicalAnswer: string },
  ): Promise<DraftActionResult> {
    const currentRow = this.readStateRow();
    const turnCount = Number(currentRow.turn_count);
    if (turnCount >= MAX_DRAFT_TURNS) {
      return {
        ok: false,
        error: "turn_limit",
        message: "You have used all 3 AI turns for this riddle draft.",
        draft: await this.getDraft(),
      };
    }

    const prompt = input.prompt.trim();
    const canonicalAnswer = input.canonicalAnswer.trim();
    if (prompt.length < 10 || prompt.length > 600) {
      return {
        ok: false,
        error: "invalid_input",
        message: "Riddle text must be between 10 and 600 characters.",
        draft: await this.getDraft(),
      };
    }
    if (canonicalAnswer.length < 1 || canonicalAnswer.length > 60) {
      return {
        ok: false,
        error: "invalid_input",
        message: "Answer must be between 1 and 60 characters.",
        draft: await this.getDraft(),
      };
    }

    const quotaGate = this.getQuotaStub(ipHash);
    const reservation = await quotaGate.reserveToken(cookieHash, "verify");
    if (!reservation.ok) {
      return {
        ok: false,
        error: reservation.reason,
        message:
          reservation.reason === "cookie_limit"
            ? "You have spent all 3 daily tokens for this browser."
            : "This network has reached the 30 daily AI token ceiling.",
        draft: await this.getDraft(),
        quota: reservation.status,
      };
    }

    const budget = this.getBudgetStub();
    const budgetReservation = await budget.consume();
    if (!budgetReservation.ok || !budgetReservation.callId) {
      await quotaGate.refundToken(reservation.reservationId);
      return {
        ok: false,
        error: "global_limit",
        message: "The Archivist is resting to protect the subscription allowance.",
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
        globalBudget: budgetReservation.status,
      };
    }

    try {
      const result = await verifyRiddle(this.env, {
        prompt,
        canonicalAnswer,
        sessionId: `riddles-draft-${cookieHash.slice(0, 16)}`,
      });
      await quotaGate.commitToken(reservation.reservationId);

      const verification: DraftVerification = {
        valid: result.valid,
        clarityScore: result.clarityScore,
        feedback: result.feedback,
        acceptedAliases: result.acceptedAliases,
      };
      const verifiedHash = result.valid
        ? await hashDraftKey(prompt, result.canonicalAnswer)
        : null;
      const now = Date.now();

      this.ctx.storage.sql.exec(
        `UPDATE draft_state
         SET turn_count = ?,
             prompt = ?,
             canonical_answer = ?,
             accepted_aliases = ?,
             last_verified_hash = ?,
             last_verification_json = ?,
             updated_at = ?
         WHERE id = 1`,
        turnCount + 1,
        prompt,
        result.canonicalAnswer,
        JSON.stringify(result.acceptedAliases),
        verifiedHash,
        JSON.stringify(verification),
        now,
      );

      this.ctx.storage.sql.exec(
        `INSERT INTO draft_turns (
          mode, user_input, ai_feedback, prompt_snapshot, answer_snapshot, valid, created_at
        ) VALUES ('verify', ?, ?, ?, ?, ?, ?)`,
        "verify custom draft",
        result.feedback,
        prompt,
        result.canonicalAnswer,
        result.valid ? 1 : 0,
        now,
      );

      return {
        ok: true,
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
      };
    } catch (error) {
      await quotaGate.refundToken(reservation.reservationId);
      await budget.refund(budgetReservation.callId);
      return {
        ok: false,
        error: "ai_unavailable",
        message:
          error instanceof AiUnavailableError
            ? error.message
            : "Could not reach the Archivist. Your token was refunded.",
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
      };
    }
  }

  async publishDraft(
    cookieHash: string,
    ipHash: string,
    input: { prompt: string; canonicalAnswer: string },
  ): Promise<PublishResult> {
    const prompt = input.prompt.trim();
    const canonicalAnswer = input.canonicalAnswer.trim();
    if (prompt.length < 10 || prompt.length > 600 || !canonicalAnswer) {
      return {
        ok: false,
        error: "invalid_input",
        message: "Provide a complete riddle and answer before publishing.",
        draft: await this.getDraft(),
      };
    }

    const row = this.readStateRow();
    const submittedHash = await hashDraftKey(prompt, canonicalAnswer);
    if (!row.last_verified_hash || row.last_verified_hash !== submittedHash) {
      return {
        ok: false,
        error: "needs_verification",
        message:
          "This draft changed since its last AI verification. Run Verify before publishing.",
        draft: await this.getDraft(),
      };
    }

    const quotaGate = this.getQuotaStub(ipHash);
    const riddleId = crypto.randomUUID();
    const claim = await quotaGate.claimRiddleCreation(cookieHash, riddleId);
    if (!claim.ok) {
      return {
        ok: false,
        error: claim.reason,
        message:
          claim.reason === "cookie_riddle_limit"
            ? "You can publish 1 new riddle per rolling 24 hours."
            : "This network has reached its daily riddle publishing limit.",
        draft: await this.getDraft(),
        quota: claim.status,
      };
    }

    try {
      const authorHandle = formatAuthorHandle(cookieHash);
      const aliases = JSON.parse(row.accepted_aliases) as string[];
      const rank = await this.getRegistryStub().registerNewRiddle({
        riddleId,
        titlePreview: buildTitlePreview(prompt),
        authorHandle,
        authorCookieHash: cookieHash,
      });
      if (rank === null) throw new Error("Riddle registration failed.");
      await this.getLevelStub(riddleId).initLevel({
        riddleId,
        prompt,
        canonicalAnswer,
        acceptedAliases: aliases,
        authorHandle,
        currentRank: rank,
      });

      const clearedDraft = await this.resetDraft();
      return {
        ok: true,
        riddleId,
        rank,
        draft: clearedDraft,
        quota: claim.status,
      };
    } catch {
      await quotaGate.releaseRiddleCreation(riddleId);
      return {
        ok: false,
        error: "publish_failed",
        message: "Could not publish the riddle. Your daily slot was released.",
        draft: await this.getDraft(),
        quota: await quotaGate.getStatus(cookieHash),
      };
    }
  }

  private async checkContribution(
    cookieHash: string,
    ipHash: string,
    input: ContributionInput & { action: "check" | "review" },
  ): Promise<Exclude<ContributionResult, { rank: number }>> {
    const quota = this.getQuotaStub(ipHash);
    const reservation =
      input.action === "review"
        ? await quota.reserveToken(cookieHash, "verify")
        : null;
    if (reservation && !reservation.ok) {
      return {
        ok: false,
        status: 429,
        message: "Your browser or network is out of AI tokens for today.",
      };
    }
    const budget = this.getBudgetStub();
    const request = {
      ...input,
      sessionId: `riddles-draft-${cookieHash.slice(0, 16)}`,
    };
    let completed = false;
    try {
      if (!(await budget.consume()).ok) {
        return {
          ok: false,
          status: 429,
          message: "Riddle validation has reached its shared allowance.",
        };
      }
      let assessment: ContributionAssessment;
      if (input.action === "review") {
        const review = await reviewContribution(this.env, request);
        assessment = {
          verdict: review.valid ? "accept" : "reject",
          message: review.message,
          suggestedPrompt: review.suggestedPrompt ?? undefined,
        };
      } else {
        const verdict = await validateContribution(this.env, request);
        assessment = { verdict, message: JEV_FEEDBACK[verdict] };
      }
      if (reservation) await quota.commitToken(reservation.reservationId);
      completed = true;
      return { ok: true, assessment };
    } catch {
      return {
        ok: false,
        status: 503,
        message: "Riddle validation is unavailable. Try again or skip.",
      };
    } finally {
      if (reservation && !completed) {
        await quota.refundToken(reservation.reservationId);
      }
    }
  }

  async contribute(
    cookieHash: string,
    ipHash: string,
    afterRiddleId: string,
    input: ContributionInput & { action: "check" | "review" | "publish" },
  ): Promise<ContributionResult> {
    const registry = this.getRegistryStub();
    const pending = await registry.getPendingCompletion(cookieHash);
    if (pending?.riddleId !== afterRiddleId) {
      return {
        ok: false,
        status: 409,
        message: "This level’s contribution step has already closed.",
      };
    }

    const quotaGate = this.getQuotaStub(ipHash);
    const riddleId = crypto.randomUUID();
    const claim = await quotaGate.claimRiddleCreation(cookieHash, riddleId);
    if (!claim.ok) {
      return {
        ok: false,
        status: 429,
        message:
          claim.reason === "cookie_riddle_limit"
            ? "You can publish one riddle per day. You can still continue."
            : "Your network reached its daily publication limit. You can still continue.",
      };
    }

    let published = false;
    try {
      const { prompt, canonicalAnswer } = input;
      const key = JSON.stringify([afterRiddleId, prompt, canonicalAnswer]);
      const stored = await this.ctx.storage.get<StoredAssessment>(
        CONTRIBUTION_ASSESSMENT_KEY,
      );
      const previous = stored?.key === key ? stored : undefined;
      const { action } = input;
      if (action !== "publish") {
        if (action === "review") {
          // A retry can recover a completed review without another model call.
          if (previous?.reviewed)
            return { ok: true, assessment: previous.assessment };
          if (previous?.assessment.verdict !== "review") {
            return {
              ok: false,
              status: 409,
              message: "Check this wording before requesting a deeper review.",
            };
          }
        }
        const result = await this.checkContribution(cookieHash, ipHash, {
          ...input,
          action,
        });
        if (result.ok) {
          await this.ctx.storage.put<StoredAssessment>(
            CONTRIBUTION_ASSESSMENT_KEY,
            {
              key,
              assessment: result.assessment,
              reviewed: action === "review",
            },
          );
        }
        return result;
      }
      if (previous?.assessment.verdict !== "accept") {
        return {
          ok: false,
          status: 409,
          message: "Get this wording accepted before publishing it.",
        };
      }

      const authorHandle = formatAuthorHandle(cookieHash);
      await this.getLevelStub(riddleId).initLevel({
        riddleId,
        prompt,
        canonicalAnswer,
        acceptedAliases: [],
        authorHandle,
        currentRank: 2,
      });
      const rank = await registry.registerNewRiddle({
        riddleId,
        titlePreview: buildTitlePreview(input.prompt),
        authorHandle,
        authorCookieHash: cookieHash,
        afterRiddleId,
      });
      if (rank === null) {
        return {
          ok: false,
          status: 409,
          message: "This level’s contribution step has already closed.",
        };
      }
      published = true;
      return { ok: true, rank };
    } catch {
      return {
        ok: false,
        status: 503,
        message: "Could not publish the riddle. Try again or skip.",
      };
    } finally {
      if (!published) await quotaGate.releaseRiddleCreation(riddleId);
    }
  }
}
