import { z } from "zod";

export const GuessBodySchema = z.object({
  guess: z.string().trim().min(1).max(120),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const HintBodySchema = z.object({
  question: z.string().trim().min(3).max(280),
  elapsedMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const DraftVerifyBodySchema = z.object({
  prompt: z.string().trim().min(10).max(600),
  canonicalAnswer: z.string().trim().min(1).max(60),
});
export const ContributionBodySchema = DraftVerifyBodySchema.extend({
  action: z.enum(["check", "review", "publish"]),
  authorContext: z.string().trim().max(400).optional(),
});
export type ContributionInput = z.infer<typeof ContributionBodySchema>;

export interface ContributionAssessment {
  verdict: "reject" | "review" | "accept";
  message: string;
  suggestedPrompt?: string;
}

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

export interface WsConnectionInfo {
  wsUrl: string;
  wsTicket: string;
}

export interface BootstrapPayload {
  activeLevel: LevelSnapshot | null;
  progress: PlayerProgress;
  quota: QuotaStatus;
  completion: LevelCompletion | null;
  leaderboard: SpeedLeaderboard;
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
      completion?: LevelCompletion;
      leaderboard?: SpeedLeaderboard;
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

export interface LevelCompletion {
  riddleId: string;
  outcome: "solved" | "skipped";
  elapsedMs: number | null;
  answer?: string;
}

export interface SpeedRank {
  rank: number;
  handle: string;
  percentile: number;
  solved: number;
  skipped: number;
}

export interface SpeedLeaderboard {
  leaders: SpeedRank[];
  player: SpeedRank | null;
}

export type LevelActionResponse =
  | {
      ok: true;
      completion?: LevelCompletion;
      progress?: PlayerProgress;
      leaderboard?: SpeedLeaderboard;
      rank?: number;
    }
  | {
      ok: true;
      assessment: ContributionAssessment;
      quota: QuotaStatus;
      globalBudget: GlobalBudgetStatus;
    }
  | {
      ok: false;
      message: string;
      quota?: QuotaStatus;
      globalBudget?: GlobalBudgetStatus;
    };
