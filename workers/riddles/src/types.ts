import type { LevelSession } from "./cells/level-session";
import type { LadderRegistry } from "./cells/ladder-registry";
import type { QuotaGate } from "./cells/quota-gate";
import type { DraftWorkshop } from "./cells/draft-workshop";
import type { GlobalBudget } from "./cells/global-budget";

export interface Env {
  // Wrangler-style bindings (local dev / wrangler.jsonc)
  LEVEL_SESSION?: DurableObjectNamespace<LevelSession>;
  LADDER_REGISTRY?: DurableObjectNamespace<LadderRegistry>;
  QUOTA_GATE?: DurableObjectNamespace<QuotaGate>;
  DRAFT_WORKSHOP?: DurableObjectNamespace<DraftWorkshop>;
  GLOBAL_BUDGET?: DurableObjectNamespace<GlobalBudget>;
  RIDDLE_EDGE_LIMIT?: RateLimit;

  // SST v4 Cloudflare bindings (PascalCase component names)
  LevelSession?: DurableObjectNamespace<LevelSession>;
  LadderRegistry?: DurableObjectNamespace<LadderRegistry>;
  QuotaGate?: DurableObjectNamespace<QuotaGate>;
  DraftWorkshop?: DurableObjectNamespace<DraftWorkshop>;
  GlobalBudget?: DurableObjectNamespace<GlobalBudget>;
  RiddleEdgeLimit?: RateLimit;

  // Wrangler / plain secret bindings
  OPENCODE_GO_API_KEY?: string;
  RIDDLE_INTERNAL_SECRET?: string;
  RIDDLE_WS_TICKET_SECRET?: string;

  // SST v4 linked sst.Secret bindings (JSON: {"value":"..."})
  SST_RESOURCE_OpencodeGoApiKey?: string;
  SST_RESOURCE_RiddleInternalSecret?: string;
  SST_RESOURCE_RiddleWsTicketSecret?: string;

  OPENCODE_GO_MODEL?: string;
  OPENCODE_GO_BASE_URL?: string;
  OPENCODE_GO_MOCK?: string;

  GLOBAL_LIMIT_5H?: string;
  GLOBAL_LIMIT_24H?: string;
}

export interface ResolvedEnv {
  LEVEL_SESSION: DurableObjectNamespace<LevelSession>;
  LADDER_REGISTRY: DurableObjectNamespace<LadderRegistry>;
  QUOTA_GATE: DurableObjectNamespace<QuotaGate>;
  DRAFT_WORKSHOP: DurableObjectNamespace<DraftWorkshop>;
  GLOBAL_BUDGET: DurableObjectNamespace<GlobalBudget>;
  RIDDLE_EDGE_LIMIT?: RateLimit;

  OPENCODE_GO_API_KEY?: string;
  OPENCODE_GO_MODEL?: string;
  OPENCODE_GO_BASE_URL?: string;
  OPENCODE_GO_MOCK?: string;

  RIDDLE_INTERNAL_SECRET: string;
  RIDDLE_WS_TICKET_SECRET?: string;

  GLOBAL_LIMIT_5H?: string;
  GLOBAL_LIMIT_24H?: string;
}

export type AiAction = "verify" | "generate" | "hint";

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

export type ReserveTokenResult =
  | { ok: true; reservationId: string; status: QuotaStatus }
  | { ok: false; reason: "cookie_limit" | "ip_limit"; status: QuotaStatus };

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

export interface GlobalConsumeResult {
  ok: boolean;
  callId: string | null;
  status: GlobalBudgetStatus;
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

export interface WsTicketPayload {
  riddleId: string;
  ipHash: string;
  cookieHash: string;
  exp: number;
}

export interface SocketAttachment {
  cookieHash: string;
  ipHash: string;
  handle: string;
}

export type GuessResult =
  | {
      ok: true;
      correct: boolean;
      alreadySolved: boolean;
      attempts: number;
      event: ChamberEvent | null;
      stats: LevelStats;
      participant: ParticipantState;
      completion?: LevelCompletion;
    }
  | {
      ok: false;
      error:
        "invalid_guess" | "rate_limited" | "level_not_found" | "level_locked";
      message: string;
    };

export type HintResult =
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

export interface RankChangeNotification {
  riddleId: string;
  oldRank: number;
  newRank: number;
}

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
