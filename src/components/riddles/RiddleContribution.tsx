import { Check, ScanSearch, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import type {
  ContributionAssessment,
  ContributionInput,
} from "~/utils/riddles/schemas";

const outcomes = [
  { verdict: "reject", label: "Reject", hint: "Revise clues", Icon: X },
  { verdict: "review", label: "Review", hint: "Could fit", Icon: ScanSearch },
  { verdict: "accept", label: "Accept", hint: "Ready to publish", Icon: Check },
] as const;

interface RiddleContributionProps {
  unavailable: string | null;
  hasReviewToken: boolean;
  busy: boolean;
  onSubmit: (
    input: ContributionInput,
  ) => Promise<ContributionAssessment | undefined>;
  onSkip: () => void;
}

export function RiddleContribution({
  unavailable,
  hasReviewToken,
  busy,
  onSubmit,
  onSkip,
}: RiddleContributionProps) {
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [context, setContext] = useState("");
  const [assessment, setAssessment] = useState<ContributionAssessment>();
  const [pendingAction, setPendingAction] =
    useState<ContributionInput["action"]>();
  const canPublish = assessment?.verdict === "accept";
  const canReview = assessment?.verdict === "review";
  const canCheck =
    !assessment && prompt.trim().length >= 10 && Boolean(answer.trim());
  const suggestion = assessment?.suggestedPrompt;

  async function send(action: ContributionInput["action"]) {
    if (busy || pendingAction) return;
    setPendingAction(action);
    try {
      const result = await onSubmit({
        action,
        prompt: prompt.trim(),
        canonicalAnswer: answer.trim(),
        authorContext:
          action === "review" ? context.trim() || undefined : undefined,
      });
      if (result) setAssessment(result);
    } finally {
      setPendingAction(undefined);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canCheck && !unavailable) void send("check");
  }

  return (
    <form
      className="rc-contribution"
      onSubmit={submit}
      aria-busy={Boolean(pendingAction)}
    >
      <h2>Write a riddle for the next player</h2>
      {(!unavailable || prompt) && (
        <>
          <label>
            Riddle
            <textarea
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                setAssessment(undefined);
              }}
              minLength={10}
              maxLength={600}
              disabled={busy}
              required
            />
          </label>
          <label>
            Answer
            <input
              type="text"
              value={answer}
              onChange={(event) => {
                setAnswer(event.target.value);
                setAssessment(undefined);
              }}
              maxLength={60}
              disabled={busy}
              required
            />
          </label>
          <section className="rc-verdict" aria-labelledby="rc-verdict-title">
            <p id="rc-verdict-title" className="rc-verdict-title">
              Clue check
            </p>
            <ol className="rc-verdict-outcomes">
              {outcomes.map(({ verdict, label, hint, Icon }) => (
                <li
                  key={verdict}
                  className={`rc-verdict-outcome rc-verdict-outcome--${verdict}`}
                  aria-current={
                    assessment?.verdict === verdict ? "true" : undefined
                  }
                >
                  <Icon size={16} aria-hidden="true" />
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </li>
              ))}
            </ol>
            <p className="rc-verdict-message" role="status">
              {assessment ? (
                <>
                  <strong>
                    {
                      outcomes.find(
                        (outcome) => outcome.verdict === assessment.verdict,
                      )?.label
                    }
                    .{" "}
                  </strong>
                  {assessment.message}
                </>
              ) : (
                "Check how well the clues fit your answer."
              )}
            </p>
          </section>
        </>
      )}
      {canReview && (
        <label>
          Context for deeper review
          <textarea
            value={context}
            onChange={(event) => setContext(event.target.value)}
            placeholder="Optional, stays off the published riddle"
            maxLength={400}
            disabled={busy || Boolean(unavailable) || !hasReviewToken}
          />
        </label>
      )}
      {suggestion && (
        <section
          className="rc-review-suggestion"
          aria-label="Suggested wording"
        >
          <p className="rc-verdict-title">Suggested wording</p>
          <p>{suggestion}</p>
          <button
            type="button"
            disabled={busy || Boolean(unavailable)}
            onClick={() => {
              setPrompt(suggestion);
              setAssessment(undefined);
            }}
          >
            Use suggestion
          </button>
        </section>
      )}
      {unavailable && (!canPublish || suggestion) && (
        <p className="rc-oracle-caption">{unavailable}</p>
      )}
      {canReview && !unavailable && !hasReviewToken && (
        <p className="rc-oracle-caption">
          Deeper review needs one AI token. You can still edit and check your
          riddle for free.
        </p>
      )}
      <div className="rc-contribution-actions">
        {canPublish ? (
          <button
            type="button"
            className="rc-btn-primary"
            disabled={busy}
            onClick={() => void send("publish")}
          >
            {pendingAction === "publish"
              ? "Publishing…"
              : suggestion
                ? "Publish original"
                : "Publish riddle"}
          </button>
        ) : canReview ? (
          <button
            type="button"
            className="rc-btn-review"
            disabled={busy || Boolean(unavailable) || !hasReviewToken}
            onClick={() => void send("review")}
          >
            <ScanSearch size={16} aria-hidden="true" />
            {pendingAction === "review"
              ? "Reviewing…"
              : "Review & Suggest · 1 token"}
          </button>
        ) : !assessment && !unavailable ? (
          <button
            type="submit"
            className="rc-btn-primary"
            disabled={busy || !canCheck}
          >
            {pendingAction === "check" ? "Checking…" : "Check riddle · Free"}
          </button>
        ) : null}
        <button
          type="button"
          className="rc-btn-ghost"
          disabled={busy}
          onClick={onSkip}
        >
          Skip and continue
        </button>
      </div>
    </form>
  );
}
