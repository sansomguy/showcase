import { useEffect, useState } from "react";
import type { DraftState, QuotaStatus } from "~/utils/riddles/schemas";

interface ForgeDrawerProps {
  open: boolean;
  draft: DraftState;
  quota: QuotaStatus;
  globalPaused: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onGenerate: (input: {
    theme: string;
    instruction: string;
    currentPrompt: string;
    currentAnswer: string;
  }) => Promise<void>;
  onVerify: (input: {
    prompt: string;
    canonicalAnswer: string;
  }) => Promise<void>;
  onPublish: (input: {
    prompt: string;
    canonicalAnswer: string;
  }) => Promise<void>;
  onReset: () => Promise<void>;
}

export function ForgeDrawer({
  open,
  draft,
  quota,
  globalPaused,
  busy,
  error,
  onClose,
  onGenerate,
  onVerify,
  onPublish,
  onReset,
}: ForgeDrawerProps) {
  const [mode, setMode] = useState<"generate" | "manual">("generate");
  const [theme, setTheme] = useState("");
  const [instruction, setInstruction] = useState("");
  const [prompt, setPrompt] = useState(draft.prompt);
  const [answer, setAnswer] = useState(draft.canonicalAnswer);

  useEffect(() => {
    setPrompt(draft.prompt);
    setAnswer(draft.canonicalAnswer);
  }, [draft.prompt, draft.canonicalAnswer, draft.updatedAt]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const dirtySinceServer =
    prompt.trim() !== draft.prompt.trim() ||
    answer.trim() !== draft.canonicalAnswer.trim();
  const isVerifiedCurrent = draft.isVerified && !dirtySinceServer;
  const canSpendToken =
    quota.cookieTokensRemaining > 0 &&
    quota.ipTokensRemaining > 0 &&
    !globalPaused &&
    draft.turnsRemaining > 0;

  return (
    <div
      className="rc-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Forge a new riddle"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="rc-drawer">
        <div className="rc-drawer-header">
          <div>
            <p className="rc-eyebrow">3-Turn AI Workshop</p>
            <h2 className="rc-drawer-title">Forge a Riddle</h2>
          </div>
          <button type="button" className="rc-btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="rc-quota-strip" style={{ marginBottom: 0 }}>
          <div className="rc-quota-group">
            <span>
              TURN {draft.turnCount}/{draft.maxTurns}
            </span>
            <span className="rc-pips" aria-hidden="true">
              {Array.from({ length: draft.maxTurns }, (_, i) => (
                <span
                  key={i}
                  className={`rc-pip ${i < draft.turnCount ? "rc-pip--filled" : ""}`}
                />
              ))}
            </span>
          </div>
          <div className="rc-quota-group">
            <span>
              DAILY SLOT: {quota.canCreateRiddle ? "1 / 1 OPEN" : "USED"}
            </span>
          </div>
          <div className="rc-quota-group">
            <span>TOKENS: {quota.cookieTokensRemaining}/3</span>
          </div>
        </div>

        <div className="rc-tabs">
          <button
            type="button"
            className={mode === "generate" ? "rc-btn-primary" : "rc-btn-ghost"}
            onClick={() => setMode("generate")}
          >
            Generate / Refine
          </button>
          <button
            type="button"
            className={mode === "manual" ? "rc-btn-primary" : "rc-btn-ghost"}
            onClick={() => setMode("manual")}
          >
            Write &amp; Verify
          </button>
        </div>

        {mode === "generate" ? (
          <>
            <div className="rc-field">
              <label className="rc-label" htmlFor="rc-forge-theme">
                Theme or image (optional)
              </label>
              <input
                id="rc-forge-theme"
                type="text"
                maxLength={120}
                value={theme}
                placeholder="e.g. lighthouse fog, chalk dust, iron key"
                onChange={(e) => setTheme(e.target.value)}
              />
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="rc-forge-instruction">
                Refinement instruction (for turns 2–3)
              </label>
              <input
                id="rc-forge-instruction"
                type="text"
                maxLength={280}
                value={instruction}
                placeholder="e.g. make it harder and shorten to two sentences"
                onChange={(e) => setInstruction(e.target.value)}
              />
            </div>

            <button
              type="button"
              className="rc-btn-primary"
              disabled={!canSpendToken || busy}
              onClick={() => {
                void onGenerate({
                  theme,
                  instruction,
                  currentPrompt: prompt,
                  currentAnswer: answer,
                }).then(() => setInstruction(""));
              }}
            >
              {busy
                ? "Forging…"
                : draft.prompt
                  ? "Refine Draft (1 Token)"
                  : "Generate Draft (1 Token)"}
            </button>
          </>
        ) : null}

        <div className="rc-field">
          <label className="rc-label" htmlFor="rc-forge-prompt">
            Riddle Verse
          </label>
          <textarea
            id="rc-forge-prompt"
            maxLength={600}
            value={prompt}
            placeholder="Write your riddle here or generate a draft above…"
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>

        <div className="rc-field">
          <label className="rc-label" htmlFor="rc-forge-answer">
            Canonical Answer (never shown to players)
          </label>
          <input
            id="rc-forge-answer"
            type="text"
            maxLength={60}
            value={answer}
            placeholder="Single word or short phrase"
            onChange={(e) => setAnswer(e.target.value)}
          />
        </div>

        {mode === "manual" || dirtySinceServer ? (
          <button
            type="button"
            disabled={
              !canSpendToken ||
              busy ||
              prompt.trim().length < 10 ||
              !answer.trim()
            }
            onClick={() => void onVerify({ prompt, canonicalAnswer: answer })}
          >
            {busy ? "Verifying…" : "Verify with AI (1 Token)"}
          </button>
        ) : null}

        {draft.lastVerification ? (
          <div className="rc-verdict">
            <div className="rc-verdict-row">
              <span>
                {isVerifiedCurrent
                  ? "VERIFIED · READY"
                  : dirtySinceServer
                    ? "EDITED · RE-VERIFY"
                    : "NEEDS REVISION"}
              </span>
              <span>CLARITY {draft.lastVerification.clarityScore}/10</span>
            </div>
            <p>{draft.lastVerification.feedback}</p>
            {draft.acceptedAliases.length > 0 ? (
              <p
                className="rc-mono"
                style={{ fontSize: "0.7rem", color: "var(--rc-ink-muted)" }}
              >
                Accepted aliases: {draft.acceptedAliases.join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <div className="rc-feedback" role="alert">
            {error}
          </div>
        ) : null}

        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="rc-btn-primary"
            style={{ flex: 1 }}
            disabled={
              busy || !isVerifiedCurrent || !quota.canCreateRiddle
            }
            onClick={() => void onPublish({ prompt, canonicalAnswer: answer })}
          >
            {quota.canCreateRiddle
              ? "Publish to Ladder (0 Extra Tokens)"
              : "Daily Limit Reached (1/24h)"}
          </button>
          <button
            type="button"
            className="rc-btn-ghost"
            disabled={busy}
            onClick={() => void onReset()}
          >
            Clear Draft
          </button>
        </div>

        {draft.turns.length > 0 ? (
          <div className="rc-history">
            <span className="rc-label">Turn History</span>
            {draft.turns.map((turn) => (
              <div key={turn.seq} className="rc-history-item">
                <div
                  className="rc-mono"
                  style={{ fontSize: "0.68rem", marginBottom: "0.2rem" }}
                >
                  {turn.mode.toUpperCase()} · {turn.valid ? "PASS" : "REVISE"}
                </div>
                <div>{turn.aiFeedback}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
