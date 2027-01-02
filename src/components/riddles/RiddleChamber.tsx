import { Link } from "@tanstack/react-router";
import { ArrowLeft, Trophy, X } from "lucide-react";
import { ArcadeScene } from "./arcade/ArcadeScene";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BootstrapPayload,
  ChamberEvent,
  ContributionInput,
  GlobalBudgetStatus,
  GuessResponsePayload,
  HintResponsePayload,
  LevelActionResponse,
  LevelCompletion,
  LevelSnapshot,
  PlayerProgress,
  QuotaStatus,
  SpeedLeaderboard,
  WsConnectionInfo,
  WsServerMessage,
} from "~/utils/riddles/schemas";
import { buildTimelineDistribution } from "~/utils/riddles/timeline";
import { RiddleContribution } from "./RiddleContribution";
import { RiddleMonolith } from "./RiddleMonolith";

function mergeEvents(
  existing: ChamberEvent[],
  incoming: ChamberEvent,
): ChamberEvent[] {
  if (existing.some((event) => event.seq === incoming.seq)) return existing;
  return [...existing, incoming].slice(-200);
}

function formatResetTooltip(quota: QuotaStatus): string {
  const base = `You: ${quota.cookieTokensRemaining}/${quota.cookieTokensLimit} · Network: ${quota.ipTokensRemaining}/${quota.ipTokensLimit}`;
  if (!quota.nextTokenResetAt) return `${base} · Rolling 24h window`;
  const diffMin = Math.max(
    1,
    Math.round((quota.nextTokenResetAt - Date.now()) / 60_000),
  );
  const when =
    diffMin < 60 ? `${diffMin}m` : `${Math.round((diffMin / 60) * 10) / 10}h`;
  return `${base} · Resets in ${when}`;
}

export function RiddleChamber() {
  const cockpitRoot = useRef<HTMLElement>(null);
  const cabinet = useRef<HTMLDivElement>(null);
  const ranking = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(true);
  const [offlineMessage, setOfflineMessage] = useState<string | null>(null);
  const [activeLevel, setActiveLevel] = useState<LevelSnapshot | null>(null);
  const [progress, setProgress] = useState<PlayerProgress | null>(null);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [completion, setCompletion] = useState<LevelCompletion | null>(null);
  const [leaderboard, setLeaderboard] = useState<SpeedLeaderboard | null>(null);
  const [publishedRank, setPublishedRank] = useState<number | null>(null);
  const [globalBudget, setGlobalBudget] = useState<GlobalBudgetStatus | null>(
    null,
  );
  const [aiMockMode, setAiMockMode] = useState(false);
  const [wsInfo, setWsInfo] = useState<WsConnectionInfo | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [oracleThinkingBy, setOracleThinkingBy] = useState<string | null>(null);
  const [lastFeedback, setLastFeedback] = useState<{
    kind: "wrong" | "solved" | "info";
    text: string;
  } | null>(null);
  const [submittingGuess, setSubmittingGuess] = useState(false);
  const [submittingHint, setSubmittingHint] = useState(false);
  const [levelAction, setLevelAction] = useState<
    "give-up" | "continue" | "contribute" | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Per-load attempt timer: intentionally NOT persisted so page refresh resets it
  const attemptStartedAtRef = useRef<number>(Date.now());
  const [attemptStartedAt, setAttemptStartedAt] = useState<number>(
    () => attemptStartedAtRef.current,
  );
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [solvedElapsedMs, setSolvedElapsedMs] = useState<number | null>(null);
  const [playerAttemptTimesMs, setPlayerAttemptTimesMs] = useState<number[]>(
    [],
  );
  const [highlightedPeakSec, setHighlightedPeakSec] = useState<number | null>(
    null,
  );
  const [pulseSignal, setPulseSignal] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const activeRiddleIdRef = useRef<string | null>(null);
  activeRiddleIdRef.current = activeLevel?.riddleId ?? null;

  const resetTimer = useCallback(() => {
    const now = Date.now();
    attemptStartedAtRef.current = now;
    setAttemptStartedAt(now);
    setLiveElapsedMs(0);
    setSolvedElapsedMs(null);
    setPlayerAttemptTimesMs([]);
    setHighlightedPeakSec(null);
    setPulseSignal((prev) => prev + 1);
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setOfflineMessage(null);
    setOracleThinkingBy(null);
    setLastFeedback(null);
    try {
      const response = await fetch("/api/riddles/bootstrap/", {
        cache: "no-store",
      });
      const data = (await response.json()) as BootstrapPayload & {
        message?: string;
      };
      if (!response.ok) {
        setOfflineMessage(
          data.message ?? "The Riddle Chamber Worker is currently unavailable.",
        );
        return;
      }
      setActiveLevel(data.activeLevel);
      setProgress(data.progress);
      setQuota(data.quota);
      setCompletion(data.completion);
      setLeaderboard(data.leaderboard);
      setGlobalBudget(data.globalBudget);
      setAiMockMode(data.aiMockMode);
      setWsInfo(data.ws);
      resetTimer();
    } catch {
      setOfflineMessage(
        "Unable to reach the Showcase API. Ensure both the dev server and local Worker are running.",
      );
    } finally {
      setLoading(false);
    }
  }, [resetTimer]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Tick elapsed timer every 100ms while level is loaded and unsolved
  useEffect(() => {
    if (!activeLevel || completion || progress?.allCompleted) return;
    const interval = setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - attemptStartedAtRef.current));
    }, 100);
    return () => clearInterval(interval);
  }, [activeLevel?.riddleId, completion, progress?.allCompleted]);

  const applyGuessResult = useCallback((result: GuessResponsePayload) => {
    setSubmittingGuess(false);
    if (!result.ok) {
      setLastFeedback({ kind: "info", text: result.message });
      return;
    }
    if (result.progress) setProgress(result.progress);
    if (result.leaderboard) setLeaderboard(result.leaderboard);
    if (result.completion) setCompletion(result.completion);
    const eventTime =
      result.event?.elapsedMs ??
      Math.max(0, Date.now() - attemptStartedAtRef.current);
    setPlayerAttemptTimesMs((prev) => [...prev, eventTime]);
    setActiveLevel((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        participant: result.participant,
        stats: result.stats,
        events: result.event
          ? mergeEvents(prev.events, result.event)
          : prev.events,
      };
    });
    if (result.completion?.outcome === "skipped") return;
    if (result.correct) {
      setSolvedElapsedMs(eventTime);
      setLiveElapsedMs(eventTime);
      setPulseSignal((prev) => prev + 1);
      setLastFeedback({
        kind: "solved",
        text: `Solved in ${result.attempts} attempt${result.attempts === 1 ? "" : "s"}.`,
      });
    } else {
      setPulseSignal((prev) => prev + 1);
      setLastFeedback({
        kind: "wrong",
        text: "Not quite — logged on the timeline.",
      });
    }
  }, []);

  const applyHintResult = useCallback((result: HintResponsePayload) => {
    setSubmittingHint(false);
    if (result.quota) setQuota(result.quota);
    if (!result.ok) {
      if (result.globalBudget) setGlobalBudget(result.globalBudget);
      setLastFeedback({ kind: "info", text: result.message });
      return;
    }
    setPlayerAttemptTimesMs((prev) => [
      ...prev,
      result.questionEvent.elapsedMs,
    ]);
    setActiveLevel((prev) => {
      if (!prev) return prev;
      const withQ = mergeEvents(prev.events, result.questionEvent);
      return {
        ...prev,
        participant: result.participant,
        stats: result.stats,
        events: mergeEvents(withQ, result.answerEvent),
      };
    });
    setLastFeedback({
      kind: "info",
      text: "Oracle replied — click the cluster peak on the timeline to read it.",
    });
  }, []);

  // Connect live WebSocket to Cloudflare Durable Object with hibernation keepalive
  useEffect(() => {
    if (!wsInfo || !activeLevel?.riddleId) return;

    const riddleId = activeLevel.riddleId;
    let disposed = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = (info: WsConnectionInfo) => {
      if (disposed) return;
      const socket = new WebSocket(
        `${info.wsUrl}?ticket=${encodeURIComponent(info.wsTicket)}`,
      );
      wsRef.current = socket;

      socket.addEventListener("open", () => {
        if (disposed) {
          socket.close();
          return;
        }
        setWsConnected(true);
        pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send("ping");
          }
        }, 25_000);
      });

      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string" || event.data === "pong") return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data) as WsServerMessage;
        } catch {
          return;
        }
        if (msg.type === "presence") {
          setActiveLevel((prev) =>
            prev
              ? { ...prev, stats: { ...prev.stats, activePresence: msg.count } }
              : prev,
          );
        } else if (msg.type === "event") {
          setActiveLevel((prev) =>
            prev
              ? { ...prev, events: mergeEvents(prev.events, msg.event) }
              : prev,
          );
        } else if (msg.type === "stats") {
          setActiveLevel((prev) =>
            prev ? { ...prev, stats: msg.stats } : prev,
          );
        } else if (msg.type === "oracle_thinking") {
          setOracleThinkingBy(msg.actorHandle);
        } else if (msg.type === "oracle_idle") {
          setOracleThinkingBy(null);
        } else if (msg.type === "rank_shift") {
          setActiveLevel((prev) =>
            prev
              ? {
                  ...prev,
                  currentRank: msg.newRank,
                  stats: { ...prev.stats, currentRank: msg.newRank },
                }
              : prev,
          );
        } else if (msg.type === "guess_result") {
          applyGuessResult(msg.result);
        } else if (msg.type === "hint_result") {
          applyHintResult(msg.result);
        } else {
          setSubmittingGuess(false);
          setSubmittingHint(false);
          setLastFeedback({ kind: "info", text: msg.message });
        }
      });

      socket.addEventListener("close", () => {
        setWsConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!disposed && activeRiddleIdRef.current === riddleId) {
          reconnectTimer = setTimeout(() => {
            void fetch(
              `/api/riddles/levels/${encodeURIComponent(riddleId)}/ticket/`,
              { method: "POST", cache: "no-store" },
            )
              .then(async (res) => {
                if (!res.ok || disposed) return;
                const nextInfo = (await res.json()) as WsConnectionInfo;
                connect(nextInfo);
              })
              .catch(() => {
                // Silent fallback to HTTP actions
              });
          }, 3000);
        }
      });
    };

    connect(wsInfo);

    return () => {
      disposed = true;
      setWsConnected(false);
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [wsInfo, activeLevel?.riddleId, applyGuessResult, applyHintResult]);

  const handleGuess = useCallback(
    async (guess: string) => {
      if (!activeLevel) return;
      const elapsedMs = Math.max(0, Date.now() - attemptStartedAtRef.current);
      setSubmittingGuess(true);
      setPublishedRank(null);
      setActionError(null);
      setLastFeedback(null);

      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "guess", text: guess, elapsedMs }));
        return;
      }

      try {
        const res = await fetch(
          `/api/riddles/levels/${encodeURIComponent(activeLevel.riddleId)}/guess/`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ guess, elapsedMs }),
          },
        );
        const data = (await res.json()) as GuessResponsePayload;
        applyGuessResult(data);
      } catch {
        setSubmittingGuess(false);
        setLastFeedback({ kind: "info", text: "Guess failed to send." });
      }
    },
    [activeLevel, applyGuessResult],
  );

  const handleAskOracle = useCallback(
    async (question: string) => {
      if (!activeLevel) return;
      const elapsedMs = Math.max(0, Date.now() - attemptStartedAtRef.current);
      setSubmittingHint(true);
      setLastFeedback(null);

      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "hint", question, elapsedMs }));
        return;
      }

      try {
        const res = await fetch(
          `/api/riddles/levels/${encodeURIComponent(activeLevel.riddleId)}/hint/`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, elapsedMs }),
          },
        );
        const data = (await res.json()) as HintResponsePayload;
        applyHintResult(data);
      } catch {
        setSubmittingHint(false);
        setLastFeedback({
          kind: "info",
          text: "Could not reach the Oracle.",
        });
      }
    },
    [activeLevel, applyHintResult],
  );

  const runLevelAction = async (
    action: "give-up" | "continue" | "contribute",
    input?: ContributionInput,
  ) => {
    if (!activeLevel || levelAction) return;
    setLevelAction(action);
    setActionError(null);
    setPublishedRank(null);
    try {
      const response = await fetch(
        `/api/riddles/levels/${encodeURIComponent(activeLevel.riddleId)}/${action}/`,
        {
          method: "POST",
          ...(input
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(input),
              }
            : {}),
        },
      );
      const data = (await response.json()) as LevelActionResponse;
      if (!data.ok) {
        if (data.quota) setQuota(data.quota);
        if (data.globalBudget) setGlobalBudget(data.globalBudget);
        setActionError(data.message);
        return;
      }
      if ("assessment" in data) {
        setQuota(data.quota);
        setGlobalBudget(data.globalBudget);
        return data.assessment;
      }
      if (action === "give-up") {
        if (data.completion) setCompletion(data.completion);
        if (data.progress) setProgress(data.progress);
        if (data.leaderboard) setLeaderboard(data.leaderboard);
        setLastFeedback(null);
      } else {
        setPublishedRank(data.rank ?? null);
        await loadBootstrap();
      }
    } catch {
      setActionError("Could not reach the chamber. Try again.");
    } finally {
      setLevelAction(null);
    }
  };

  const displayMs = solvedElapsedMs ?? liveElapsedMs;
  const timelineData = useMemo(() => {
    if (!activeLevel) return null;
    return buildTimelineDistribution(
      activeLevel.events,
      activeLevel.participant.handle,
      displayMs,
    );
  }, [activeLevel, displayMs]);

  const isRacePaused = Boolean(
    !activeLevel || completion || progress?.allCompleted,
  );

  return (
    <main className="riddle-chamber" ref={cockpitRoot}>
      <ArcadeScene
        cabinet={cabinet}
        cockpitRoot={cockpitRoot}
        timelineData={timelineData}
        attemptStartedAt={attemptStartedAt}
        solvedElapsedMs={solvedElapsedMs}
        isPaused={isRacePaused}
        highlightedPeakSec={highlightedPeakSec}
        pulseSignal={pulseSignal}
      />

      {/* Racer cockpit canopy struts, upper heading brow, blind-spot alerts & lower cowl */}
      <div className="rc-canopy" aria-hidden="true">
        <div className="rc-canopy-brow">
          <span className="rc-heading-scale" />
        </div>
        <div className="rc-pillar rc-pillar--left">
          <span className="rc-pillar-alert rc-pillar-alert--left">
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="rc-pillar rc-pillar--right">
          <span className="rc-pillar-alert rc-pillar-alert--right">
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="rc-cowl" />
      </div>

      <nav className="rc-nav" aria-label="Arcade">
        <Link to="/experiments/">
          <ArrowLeft size={18} /> Exit arcade
        </Link>
        <button
          type="button"
          onClick={() => ranking.current?.showModal()}
          disabled={!leaderboard}
        >
          <Trophy size={18} /> Leaderboard
        </button>
      </nav>

      <h1 className="rc-logo" aria-label="Riddle Chamber">
        <span className="rc-chrome">Riddle</span>
        <span className="rc-script">Chamber</span>
      </h1>

      <div className="rc-cabinet" ref={cabinet}>
        <div className="rc-display">
          {activeLevel && quota && progress ? (
            <div className="rc-topbar">
              <div className="rc-level">
                <i aria-hidden="true" />
                Level {String(activeLevel.stats.currentRank).padStart(2, "0")}
                <span>
                  {" "}
                  / {String(activeLevel.stats.totalLevels).padStart(2, "0")}
                </span>
              </div>
              {aiMockMode ? <span className="rc-mock">Demo</span> : null}
              <span
                className="rc-token-pips"
                title={formatResetTooltip(quota)}
                aria-label={`${quota.cookieTokensRemaining} of ${quota.cookieTokensLimit} AI tokens remaining`}
              >
                Tokens
                {Array.from({ length: quota.cookieTokensLimit }, (_, i) => (
                  <i
                    key={i}
                    className={
                      i < quota.cookieTokensRemaining
                        ? "rc-pip charged"
                        : "rc-pip"
                    }
                  />
                ))}
              </span>
            </div>
          ) : null}

          {publishedRank !== null ? (
            <p className="rc-feedback" role="status">
              Your riddle was published at Level {publishedRank}.
            </p>
          ) : null}

          {offlineMessage ? (
            <div className="rc-offline">
              <h2 className="rc-drawer-title">Chamber Offline</h2>
              <p>{offlineMessage}</p>
              <div>
                <button type="button" onClick={() => void loadBootstrap()}>
                  Retry
                </button>
              </div>
            </div>
          ) : loading && !activeLevel ? (
            <div className="rc-offline">
              <p className="rc-mono">Entering the chamber…</p>
            </div>
          ) : activeLevel && timelineData && progress && quota ? (
            <RiddleMonolith
              key={activeLevel.riddleId}
              level={activeLevel}
              timelineData={timelineData}
              progress={progress}
              quota={quota}
              globalPaused={Boolean(globalBudget?.paused)}
              oracleThinkingBy={oracleThinkingBy}
              liveElapsedMs={liveElapsedMs}
              solvedElapsedMs={solvedElapsedMs}
              playerAttemptTimesMs={playerAttemptTimesMs}
              lastFeedback={lastFeedback}
              submittingGuess={submittingGuess}
              submittingHint={submittingHint}
              onSubmitGuess={handleGuess}
              onAskOracle={handleAskOracle}
              onHighlightPeak={setHighlightedPeakSec}
              completion={completion}
              actionError={actionError}
              givingUp={levelAction === "give-up"}
              onGiveUp={async () => {
                await runLevelAction("give-up");
              }}
            >
              {completion ? (
                <RiddleContribution
                  unavailable={
                    !quota.canCreateRiddle
                      ? "You’ve reached the daily publication limit."
                      : globalBudget?.paused
                        ? "Riddle validation has reached its shared allowance."
                        : null
                  }
                  hasReviewToken={
                    quota.cookieTokensRemaining > 0 && quota.ipTokensRemaining > 0
                  }
                  busy={levelAction !== null}
                  onSubmit={(input) => runLevelAction("contribute", input)}
                  onSkip={() => void runLevelAction("continue")}
                />
              ) : null}
            </RiddleMonolith>
          ) : null}
        </div>
      </div>
      {activeLevel && progress ? (
        <footer className="rc-status">
          <span>
            <i className={wsConnected ? "online" : ""} />
            {wsConnected ? "Live" : "HTTP"} · {activeLevel.stats.activePresence}{" "}
            here
          </span>
          <span>
            {progress.completedCount} / {progress.totalLevels} complete
          </span>
          <span>{activeLevel.participant.handle}</span>
        </footer>
      ) : null}
      {leaderboard ? (
        <dialog
          className="rc-leaderboard"
          ref={ranking}
          aria-labelledby="rc-ranking-title"
        >
          <div className="rc-row">
            <h2 id="rc-ranking-title">Speed ranking</h2>
            <button
              type="button"
              aria-label="Close leaderboard"
              onClick={() => ranking.current?.close()}
            >
              <X />
            </button>
          </div>
          <p className="rc-oracle-caption">
            Lower is better. Your score averages your speed percentiles across
            completed levels. Ranked time starts when you first enter a level.
            Giving up scores 95.
          </p>
          {leaderboard.leaders.length ? (
            <table>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Player</th>
                  <th scope="col">Score</th>
                  <th scope="col">Solved</th>
                  <th scope="col">Skipped</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.leaders.map((row, index) => (
                  <tr key={index}>
                    <td>{row.rank}</td>
                    <td>{row.handle}</td>
                    <td>{row.percentile.toFixed(2)}</td>
                    <td>{row.solved}</td>
                    <td>{row.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="rc-oracle-caption">No ranked results yet.</p>
          )}
          {leaderboard.player ? (
            <p className="rc-oracle-caption">
              Your rank is #{leaderboard.player.rank} · Score{" "}
              {leaderboard.player.percentile.toFixed(2)}
            </p>
          ) : null}
        </dialog>
      ) : null}
    </main>
  );
}
