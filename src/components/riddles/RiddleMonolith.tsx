import { useState, type CSSProperties, type FormEvent } from "react";
import type {
  LevelSnapshot,
  PlayerProgress,
  QuotaStatus,
} from "~/utils/riddles/schemas";
import { TimelineDistribution } from "./TimelineDistribution";

interface RiddleMonolithProps {
  level: LevelSnapshot;
  progress: PlayerProgress;
  quota: QuotaStatus;
  globalPaused: boolean;
  wsConnected: boolean;
  oracleThinkingBy: string | null;
  liveElapsedMs: number;
  solvedElapsedMs: number | null;
  playerAttemptTimesMs: number[];
  lastFeedback: { kind: "wrong" | "solved" | "info"; text: string } | null;
  submittingGuess: boolean;
  submittingHint: boolean;
  onSubmitGuess: (guess: string) => Promise<void>;
  onAskOracle: (question: string) => Promise<void>;
  onAdvanceLevel: () => void;
  onOpenForge: () => void;
}

export function RiddleMonolith({
  level,
  progress,
  quota,
  globalPaused,
  wsConnected,
  oracleThinkingBy,
  liveElapsedMs,
  solvedElapsedMs,
  playerAttemptTimesMs,
  lastFeedback,
  submittingGuess,
  submittingHint,
  onSubmitGuess,
  onAskOracle,
  onAdvanceLevel,
  onOpenForge,
}: RiddleMonolithProps) {
  const [guess, setGuess] = useState("");
  const [question, setQuestion] = useState("");
  const [oracleOpen, setOracleOpen] = useState(false);

  const depth =
    level.stats.totalLevels > 1
      ? Math.min(
          1,
          Math.max(0, (level.currentRank - 1) / (level.stats.totalLevels - 1)),
        )
      : 0;

  const canSpendToken =
    quota.cookieTokensRemaining > 0 &&
    quota.ipTokensRemaining > 0 &&
    !globalPaused;

  const solvedHere = solvedElapsedMs !== null;

  const handleGuessSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const value = guess.trim();
    if (!value || submittingGuess) return;
    setGuess("");
    await onSubmitGuess(value);
  };

  const handleHintSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const value = question.trim();
    if (value.length < 3 || submittingHint || !canSpendToken) return;
    setQuestion("");
    await onAskOracle(value);
  };

  const stateClass =
    lastFeedback?.kind === "wrong"
      ? "rc-monolith--wrong"
      : lastFeedback?.kind === "solved"
        ? "rc-monolith--solved"
        : "";

  return (
    <article
      className={`rc-monolith ${stateClass}`}
      style={{ "--rc-depth": depth.toFixed(2) } as CSSProperties}
    >
      <div className="rc-monolith-meta">
        <span>
          LVL {String(level.currentRank).padStart(2, "0")} /{" "}
          {String(level.stats.totalLevels).padStart(2, "0")} · BY{" "}
          {level.authorHandle}
        </span>
        <span className="rc-presence">
          <span className="rc-presence-dot" aria-hidden="true" />
          {level.stats.activePresence} HERE · {wsConnected ? "LIVE" : "HTTP"}
        </span>
      </div>

      <p className="rc-verse">{level.prompt}</p>

      <TimelineDistribution
        events={level.events}
        currentHandle={level.participant.handle}
        liveElapsedMs={liveElapsedMs}
        solvedElapsedMs={solvedElapsedMs}
        playerAttemptTimesMs={playerAttemptTimesMs}
      />

      {solvedHere ? (
        <div className="rc-solved-bar">
          <p className="rc-solved-text">
            {lastFeedback?.text ?? "Chamber cleared."}
          </p>
          {progress.allCompleted ? (
            <button
              type="button"
              className="rc-btn-primary"
              onClick={onOpenForge}
            >
              All Cleared · Forge a Riddle
            </button>
          ) : (
            <button
              type="button"
              className="rc-btn-primary"
              onClick={onAdvanceLevel}
            >
              Next Level →
            </button>
          )}
        </div>
      ) : (
        <>
          <form
            className="rc-guess-form"
            onSubmit={(e) => void handleGuessSubmit(e)}
          >
            <input
              type="text"
              value={guess}
              maxLength={120}
              placeholder="Your answer…"
              aria-label="Riddle guess"
              onChange={(e) => setGuess(e.target.value)}
            />
            <button
              type="submit"
              className="rc-btn-primary"
              disabled={!guess.trim() || submittingGuess}
            >
              {submittingGuess ? "Checking…" : "Answer"}
            </button>
          </form>

          {lastFeedback ? (
            <div className="rc-feedback" role="status">
              {lastFeedback.text}
            </div>
          ) : null}

          <div className="rc-oracle-box">
            <div className="rc-oracle-toggle">
              <span className="rc-oracle-caption">
                Unlimited guesses · {level.participant.handle}
              </span>
              <button
                type="button"
                className="rc-btn-ghost rc-btn-xs"
                onClick={() => setOracleOpen((prev) => !prev)}
              >
                {oracleOpen ? "Close Oracle" : "Ask Oracle (1 Token)"}
              </button>
            </div>

            {oracleThinkingBy ? (
              <p className="rc-thinking">
                {oracleThinkingBy} is consulting the Oracle…
              </p>
            ) : null}

            {oracleOpen ? (
              <form
                className="rc-oracle-form"
                onSubmit={(e) => void handleHintSubmit(e)}
              >
                <textarea
                  value={question}
                  maxLength={280}
                  placeholder="Ask the Oracle without naming the answer…"
                  aria-label="Question for the Oracle"
                  disabled={!canSpendToken || submittingHint}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <div className="rc-oracle-actions">
                  <span className="rc-oracle-caption">
                    {globalPaused
                      ? "Oracle resting (global allowance reached)."
                      : quota.cookieTokensRemaining === 0
                        ? "0/3 browser tokens remaining today."
                        : quota.ipTokensRemaining === 0
                          ? "0/30 network tokens remaining today."
                          : `${quota.cookieTokensRemaining}/3 tokens left`}
                  </span>
                  <button
                    type="submit"
                    disabled={
                      !canSpendToken ||
                      submittingHint ||
                      question.trim().length < 3
                    }
                  >
                    {submittingHint ? "Consulting…" : "Send"}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </>
      )}
    </article>
  );
}
