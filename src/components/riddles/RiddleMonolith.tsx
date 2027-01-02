import { CornerDownLeft, Eye, Flag, ChevronRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import type {
  LevelCompletion,
  LevelSnapshot,
  PlayerProgress,
  QuotaStatus,
} from "~/utils/riddles/schemas";
import type { TimelineDistributionData } from "~/utils/riddles/timeline";
import { TimelineDistribution } from "./TimelineDistribution";

interface RiddleMonolithProps {
  level: LevelSnapshot;
  timelineData: TimelineDistributionData;
  progress: PlayerProgress;
  quota: QuotaStatus;
  globalPaused: boolean;
  oracleThinkingBy: string | null;
  liveElapsedMs: number;
  solvedElapsedMs: number | null;
  playerAttemptTimesMs: number[];
  lastFeedback: { kind: "wrong" | "solved" | "info"; text: string } | null;
  submittingGuess: boolean;
  submittingHint: boolean;
  onSubmitGuess: (guess: string) => Promise<void>;
  onAskOracle: (question: string) => Promise<void>;
  onHighlightPeak: (centerSec: number | null) => void;
  completion: LevelCompletion | null;
  actionError: string | null;
  givingUp: boolean;
  onGiveUp: () => Promise<void>;
  children?: ReactNode;
}

export function RiddleMonolith({
  level,
  timelineData,
  progress,
  quota,
  globalPaused,
  oracleThinkingBy,
  liveElapsedMs,
  solvedElapsedMs,
  playerAttemptTimesMs,
  lastFeedback,
  submittingGuess,
  submittingHint,
  onSubmitGuess,
  onAskOracle,
  onHighlightPeak,
  completion,
  actionError,
  givingUp,
  onGiveUp,
  children,
}: RiddleMonolithProps) {
  const [guess, setGuess] = useState("");
  const [question, setQuestion] = useState("");
  const [oracleOpen, setOracleOpen] = useState(false);
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);

  const canSpendToken =
    quota.cookieTokensRemaining > 0 &&
    quota.ipTokensRemaining > 0 &&
    !globalPaused;

  const handleGuessSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const value = guess.trim();
    if (!value || submittingGuess || givingUp) return;
    setGuess("");
    await onSubmitGuess(value);
  };

  const handleHintSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const value = question.trim();
    if (value.length < 3 || submittingHint || givingUp || !canSpendToken)
      return;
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
    <article className={`rc-monolith ${stateClass}`}>
      <div className="rc-hud-visor">
        <span className="rc-hud-ladder rc-hud-ladder--left" aria-hidden="true" />
        <span className="rc-hud-ladder rc-hud-ladder--right" aria-hidden="true" />
        <p className="rc-verse">{level.prompt}</p>
        <p className="rc-byline">{level.authorHandle}</p>
      </div>

      <div className="rc-console-deck">
        {completion || progress.allCompleted ? (
          <div className="rc-solved-bar">
            <p className="rc-solved-text">
              {completion?.outcome === "skipped" ? (
                <>
                  The answer was <strong>{completion.answer}</strong>. This level
                  scores 95.
                </>
              ) : completion ? (
                <>
                  Riddle solved. Ranked time{" "}
                  {((completion.elapsedMs ?? 0) / 1000).toFixed(1)}s.
                </>
              ) : (
                "All levels complete."
              )}
            </p>
            {children}
          </div>
        ) : (
          <>
            <form
              className="rc-guess-form"
              onSubmit={(e) => void handleGuessSubmit(e)}
            >
              <label className="rc-input">
                <ChevronRight aria-hidden="true" />
                <input
                  type="text"
                  value={guess}
                  maxLength={120}
                  placeholder="Transmit answer…"
                  aria-label="Riddle guess"
                  onChange={(e) => setGuess(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="rc-btn-primary"
                disabled={!guess.trim() || submittingGuess || givingUp}
              >
                {submittingGuess ? "Checking…" : "Submit"}{" "}
                <CornerDownLeft size={19} />
              </button>
            </form>

            {lastFeedback ? (
              <div className="rc-feedback" role="status">
                {lastFeedback.text}
              </div>
            ) : null}

            <div className="rc-oracle-box">
              <div className="rc-oracle-toggle">
                <button
                  type="button"
                  className="rc-btn-ghost rc-btn-xs"
                  disabled={givingUp}
                  onClick={() => setOracleOpen((prev) => !prev)}
                >
                  <Eye size={18} />
                  {oracleOpen ? "Close Oracle" : "Ask Oracle"}
                  {!oracleOpen && <small>1 token</small>}
                </button>
                {confirmGiveUp ? (
                  <div className="rc-contribution-actions">
                    <span className="rc-oracle-caption">
                      Reveal the answer and score 95 for this level?
                    </span>
                    <button
                      type="button"
                      className="rc-btn-ghost rc-btn-xs"
                      disabled={givingUp || submittingGuess || submittingHint}
                      onClick={() => void onGiveUp()}
                    >
                      {givingUp ? "Revealing…" : "Reveal and give up"}
                    </button>
                    <button
                      type="button"
                      className="rc-btn-ghost rc-btn-xs"
                      disabled={givingUp}
                      onClick={() => setConfirmGiveUp(false)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="rc-btn-ghost rc-btn-xs"
                    onClick={() => setConfirmGiveUp(true)}
                  >
                    <Flag size={16} /> Give up
                  </button>
                )}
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
                    disabled={!canSpendToken || submittingHint || givingUp}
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
                        givingUp ||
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
        {actionError ? (
          <p className="rc-feedback" role="alert">
            {actionError}
          </p>
        ) : null}
        <TimelineDistribution
          data={timelineData}
          liveElapsedMs={liveElapsedMs}
          solvedElapsedMs={solvedElapsedMs}
          playerAttemptTimesMs={playerAttemptTimesMs}
          onHighlightPeak={onHighlightPeak}
        />
      </div>
    </article>
  );
}
