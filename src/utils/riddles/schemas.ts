import { z } from "zod";

export const GuessBodySchema = z.object({
  guess: z.string().trim().min(1).max(120),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const HintBodySchema = z.object({
  question: z.string().trim().min(3).max(280),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const DraftGenerateBodySchema = z.object({
  theme: z.string().max(120).optional(),
  instruction: z.string().max(280).optional(),
  currentPrompt: z.string().max(600).optional(),
  currentAnswer: z.string().max(60).optional(),
});

export const DraftVerifyBodySchema = z.object({
  prompt: z.string().trim().min(10).max(600),
  canonicalAnswer: z.string().trim().min(1).max(60),
});

export type EventKind =
  | "guess_wrong"
  | "solved"
  | "hint_q"
  | "hint_a"
  | "rank_shift";

export interface ChamberEvent {
  seq: number;
  kind: EventKind;
  actorHandle: string;
  body: string;
  elapsedMs: number;
  createdAt: number;
}

export interface PlayerProgress {
  completedCount: number;
  totalLevels: number;
  currentRank: number;
  allCompleted: boolean;
}

export interface ParticipantState {
  handle: string;
  guessCount: number;
  hintsUsed: number;
  solvedAt: number | null;
}

export interface LevelStats {
  currentRank: number;
  totalLevels: number;
  uniqueSolvers: number;
  uniqueVisitors: number;
  totalGuesses: number;
  activePresence: number;
}

export interface LevelSnapshot {
  riddleId: string;
  prompt: string;
  authorHandle: string;
  currentRank: number;
  createdAt: number;
  participant: ParticipantState;
  stats: LevelStats;
  events: ChamberEvent[];
  memoryDigest: string;
}

export interface LadderItem {
  riddleId: string;
  titlePreview: string;
  authorHandle: string;
  currentRank: number;
  uniqueSolvers: number;
  uniqueVisitors: number;
  totalGuesses: number;
  easeScore: number;
  createdAt: number;
}

export interface QuotaStatus {
  cookieTokensUsed: number;
  cookieTokensRemaining: number;
  cookieTokensLimit: number;
  ipTokensUsed: number;
  ipTokensRemaining: number;
  ipTokensLimit: number;
  cookieRiddlesUsed: number;
  cookieRiddlesLimit: number;
  ipRiddlesUsed: number;
  ipRiddlesLimit: number;
  canCreateRiddle: boolean;
  nextTokenResetAt: number | null;
  nextRiddleResetAt: number | null;
}

export interface GlobalBudgetStatus {
  used5h: number;
  limit5h: number;
  remaining5h: number;
  used24h: number;
  limit24h: number;
  remaining24h: number;
  paused: boolean;
  nextResetAt: number | null;
}

export interface DraftVerification {
  valid: boolean;
  clarityScore: number;
  feedback: string;
  acceptedAliases: string[];
}

export interface DraftTurn {
  seq: number;
  mode: "generate" | "verify";
  userInput: string;
  aiFeedback: string;
  promptSnapshot: string;
  answerSnapshot: string;
  valid: boolean;
  createdAt: number;
}

export interface DraftState {
  turnCount: number;
  maxTurns: number;
  turnsRemaining: number;
  prompt: string;
  canonicalAnswer: string;
  acceptedAliases: string[];
  isVerified: boolean;
  lastVerification: DraftVerification | null;
  turns: DraftTurn[];
  updatedAt: number | null;
}

export interface WsConnectionInfo {
  wsUrl: string;
  wsTicket: string;
}

export interface BootstrapPayload {
  activeLevel: LevelSnapshot | null;
  progress: PlayerProgress;
  quota: QuotaStatus;
  draft: DraftState;
  globalBudget: GlobalBudgetStatus;
  aiMockMode: boolean;
  ws: WsConnectionInfo | null;
}

export type GuessResponsePayload =
  | {
      ok: true;
      correct: boolean;
      alreadySolved: boolean;
      attempts: number;
      event: ChamberEvent | null;
      stats: LevelStats;
      participant: ParticipantState;
      progress?: PlayerProgress;
    }
  | {
      ok: false;
      error: "invalid_guess" | "rate_limited" | "level_not_found" | "level_locked";
      message: string;
    };

export type HintResponsePayload =
  | {
      ok: true;
      questionEvent: ChamberEvent;
      answerEvent: ChamberEvent;
      quota: QuotaStatus;
      participant: ParticipantState;
      stats: LevelStats;
    }
  | {
      ok: false;
      error:
        | "invalid_question"
        | "cookie_limit"
        | "ip_limit"
        | "global_limit"
        | "ai_unavailable"
        | "level_not_found";
      message: string;
      quota?: QuotaStatus;
      globalBudget?: GlobalBudgetStatus;
    };

export type DraftActionResponsePayload =
  | { ok: true; draft: DraftState; quota: QuotaStatus }
  | {
      ok: false;
      error: string;
      message: string;
      draft: DraftState;
      quota?: QuotaStatus;
      globalBudget?: GlobalBudgetStatus;
    };

export type DraftPublishResponsePayload =
  | {
      ok: true;
      riddleId: string;
      rank: number;
      draft: DraftState;
      quota: QuotaStatus;
      progress: PlayerProgress;
    }
  | {
      ok: false;
      error: string;
      message: string;
      draft: DraftState;
      quota?: QuotaStatus;
    };

export type WsServerMessage =
  | { type: "presence"; count: number }
  | { type: "event"; event: ChamberEvent }
  | { type: "stats"; stats: LevelStats }
  | { type: "oracle_thinking"; actorHandle: string }
  | { type: "oracle_idle"; actorHandle: string }
  | { type: "rank_shift"; oldRank: number; newRank: number; event: ChamberEvent }
  | { type: "guess_result"; result: GuessResponsePayload }
  | { type: "hint_result"; result: HintResponsePayload }
  | { type: "error"; message: string };
