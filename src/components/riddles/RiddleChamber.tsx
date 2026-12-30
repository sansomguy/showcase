import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BootstrapPayload,
  ChamberEvent,
  DraftActionResponsePayload,
  DraftPublishResponsePayload,
  DraftState,
  GlobalBudgetStatus,
  GuessResponsePayload,
  HintResponsePayload,
  LevelSnapshot,
  PlayerProgress,
  QuotaStatus,
  WsConnectionInfo,
  WsServerMessage,
} from "~/utils/riddles/schemas";
import { ForgeDrawer } from "./ForgeDrawer";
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
  const [loading, setLoading] = useState(true);
  const [offlineMessage, setOfflineMessage] = useState<string | null>(null);
  const [activeLevel, setActiveLevel] = useState<LevelSnapshot | null>(null);
  const [progress, setProgress] = useState<PlayerProgress | null>(null);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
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
  const [forgeOpen, setForgeOpen] = useState(false);
  const [forgeBusy, setForgeBusy] = useState(false);
  const [forgeError, setForgeError] = useState<string | null>(null);

  // Per-load attempt timer: intentionally NOT persisted so page refresh resets it
  const attemptStartedAtRef = useRef<number>(Date.now());
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [solvedElapsedMs, setSolvedElapsedMs] = useState<number | null>(null);
  const [playerAttemptTimesMs, setPlayerAttemptTimesMs] = useState<number[]>(
    [],
  );

  const wsRef = useRef<WebSocket | null>(null);
  const activeRiddleIdRef = useRef<string | null>(null);
  activeRiddleIdRef.current = activeLevel?.riddleId ?? null;

  const resetTimer = useCallback(() => {
    attemptStartedAtRef.current = Date.now();
    setLiveElapsedMs(0);
    setSolvedElapsedMs(null);
    setPlayerAttemptTimesMs([]);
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
      setDraft(data.draft);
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
    if (!activeLevel || solvedElapsedMs !== null) return;
    const interval = setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - attemptStartedAtRef.current));
    }, 100);
    return () => clearInterval(interval);
  }, [activeLevel?.riddleId, solvedElapsedMs]);

  const applyGuessResult = useCallback((result: GuessResponsePayload) => {
    setSubmittingGuess(false);
    if (!result.ok) {
      setLastFeedback({ kind: "info", text: result.message });
      return;
    }
    if (result.progress) setProgress(result.progress);
    const eventTime = result.event?.elapsedMs ?? Math.max(0, Date.now() - attemptStartedAtRef.current);
    setPlayerAttemptTimesMs((prev) => [...prev, eventTime]);
    setActiveLevel((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        participant: result.participant,
        stats: result.stats,
        events: result.event ? mergeEvents(prev.events, result.event) : prev.events,
      };
    });
    if (result.correct) {
      setSolvedElapsedMs(eventTime);
      setLiveElapsedMs(eventTime);
      setLastFeedback({
        kind: "solved",
        text: `Solved in ${result.attempts} attempt${result.attempts === 1 ? "" : "s"}.`,
      });
    } else {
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
    setPlayerAttemptTimesMs((prev) => [...prev, result.questionEvent.elapsedMs]);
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
            prev ? { ...prev, events: mergeEvents(prev.events, msg.event) } : prev,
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
        socket.send(
          JSON.stringify({ type: "hint", question, elapsedMs }),
        );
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

  const handleForgeGenerate = async (input: {
    theme: string;
    instruction: string;
    currentPrompt: string;
    currentAnswer: string;
  }) => {
    setForgeBusy(true);
    setForgeError(null);
    try {
      const res = await fetch("/api/riddles/draft/generate/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as DraftActionResponsePayload;
      setDraft(data.draft);
      if (data.quota) setQuota(data.quota);
      if (!data.ok) {
        if (data.globalBudget) setGlobalBudget(data.globalBudget);
        setForgeError(data.message);
      }
    } catch {
      setForgeError("Could not reach the riddle workshop.");
    } finally {
      setForgeBusy(false);
    }
  };

  const handleForgeVerify = async (input: {
    prompt: string;
    canonicalAnswer: string;
  }) => {
    setForgeBusy(true);
    setForgeError(null);
    try {
      const res = await fetch("/api/riddles/draft/verify/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as DraftActionResponsePayload;
      setDraft(data.draft);
      if (data.quota) setQuota(data.quota);
      if (!data.ok) {
        if (data.globalBudget) setGlobalBudget(data.globalBudget);
        setForgeError(data.message);
      }
    } catch {
      setForgeError("Could not reach the verification service.");
    } finally {
      setForgeBusy(false);
    }
  };

  const handleForgePublish = async (input: {
    prompt: string;
    canonicalAnswer: string;
  }) => {
    setForgeBusy(true);
    setForgeError(null);
    try {
      const res = await fetch("/api/riddles/draft/publish/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as DraftPublishResponsePayload;
      setDraft(data.draft);
      if (data.quota) setQuota(data.quota);
      if (!data.ok) {
        setForgeError(data.message);
        return;
      }
      setProgress(data.progress);
      setForgeOpen(false);
      setLastFeedback({
        kind: "info",
        text: `Published to the ladder as Level ${String(data.rank).padStart(2, "0")}.`,
      });
    } catch {
      setForgeError("Could not publish the riddle.");
    } finally {
      setForgeBusy(false);
    }
  };

  const handleForgeReset = async () => {
    setForgeBusy(true);
    setForgeError(null);
    try {
      const res = await fetch("/api/riddles/draft/reset/", { method: "POST" });
      const data = (await res.json()) as {
        draft: DraftState;
        quota: QuotaStatus;
      };
      setDraft(data.draft);
      setQuota(data.quota);
    } finally {
      setForgeBusy(false);
    }
  };

  return (
    <div className="riddle-chamber">
      <header className="rc-topbar">
        <div className="rc-topbar-left">
          <h1 className="rc-title">The Riddle Chamber</h1>
          {progress ? (
            <div
              className="rc-progress-pips"
              aria-label={`Progress: ${progress.completedCount} of ${progress.totalLevels} levels completed`}
            >
              {Array.from({ length: progress.totalLevels }, (_, idx) => {
                const rank = idx + 1;
                const state =
                  rank <= progress.completedCount
                    ? "done"
                    : rank === progress.currentRank
                      ? "current"
                      : "locked";
                return (
                  <span
                    key={rank}
                    className={`rc-step-dot rc-step-dot--${state}`}
                    aria-hidden="true"
                  />
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="rc-topbar-right">
          {aiMockMode ? <span className="rc-badge">Mock</span> : null}
          {quota ? (
            <span
              className="rc-token-pips"
              title={formatResetTooltip(quota)}
              aria-label={`${quota.cookieTokensRemaining} of ${quota.cookieTokensLimit} AI tokens remaining`}
            >
              {Array.from({ length: quota.cookieTokensLimit }, (_, i) => (
                <span
                  key={i}
                  className={`rc-pip ${i < quota.cookieTokensRemaining ? "rc-pip--filled" : ""}`}
                />
              ))}
              <span className="rc-token-text">
                {quota.cookieTokensRemaining}/{quota.cookieTokensLimit}
              </span>
            </span>
          ) : null}
          <button
            type="button"
            className="rc-btn-ghost rc-btn-xs"
            disabled={!draft || !quota}
            onClick={() => {
              setForgeError(null);
              setForgeOpen(true);
            }}
          >
            Forge
          </button>
        </div>
      </header>

      {offlineMessage ? (
        <div className="rc-offline">
          <h2 className="rc-drawer-title">Chamber Offline</h2>
          <p>{offlineMessage}</p>
          <pre>
            <code>{`# Terminal 1: local Cloudflare Worker
cp workers/riddles/.dev.vars.example workers/riddles/.dev.vars
pnpm dev:riddles-worker

# Terminal 2: Showcase app
pnpm exec vite dev`}</code>
          </pre>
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
      ) : activeLevel && progress && quota ? (
        <RiddleMonolith
          key={activeLevel.riddleId}
          level={activeLevel}
          progress={progress}
          quota={quota}
          globalPaused={Boolean(globalBudget?.paused)}
          wsConnected={wsConnected}
          oracleThinkingBy={oracleThinkingBy}
          liveElapsedMs={liveElapsedMs}
          solvedElapsedMs={solvedElapsedMs}
          playerAttemptTimesMs={playerAttemptTimesMs}
          lastFeedback={lastFeedback}
          submittingGuess={submittingGuess}
          submittingHint={submittingHint}
          onSubmitGuess={handleGuess}
          onAskOracle={handleAskOracle}
          onAdvanceLevel={() => void loadBootstrap()}
          onOpenForge={() => {
            setForgeError(null);
            setForgeOpen(true);
          }}
        />
      ) : null}

      {draft && quota ? (
        <ForgeDrawer
          open={forgeOpen}
          draft={draft}
          quota={quota}
          globalPaused={Boolean(globalBudget?.paused)}
          busy={forgeBusy}
          error={forgeError}
          onClose={() => setForgeOpen(false)}
          onGenerate={handleForgeGenerate}
          onVerify={handleForgeVerify}
          onPublish={handleForgePublish}
          onReset={handleForgeReset}
        />
      ) : null}
    </div>
  );
}
