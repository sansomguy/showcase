import { useEffect, useMemo, useState } from "react";
import {
  categoryLabel,
  formatClock,
  formatShortSec,
  sampleTotalHeightAt,
  type InteractionCategory,
  type TimelineDistributionData,
} from "~/utils/riddles/timeline";

interface TimelineDistributionProps {
  data: TimelineDistributionData;
  liveElapsedMs: number;
  solvedElapsedMs: number | null;
  playerAttemptTimesMs: number[];
  onHighlightPeak?: (centerSec: number | null) => void;
}

const VIEW_W = 1000;
const VIEW_H = 140;
const BASE_Y = 124;
const TOP_PAD = 18;
const PLOT_H = BASE_Y - TOP_PAD;

function buildAreaPath(xs: number[], ys: number[], maxSec: number): string {
  if (xs.length === 0) return "";
  const pts = xs.map((x, i) => {
    const px = (x / maxSec) * VIEW_W;
    const py = BASE_Y - Math.max(0, Math.min(1, ys[i])) * PLOT_H;
    return `${px.toFixed(1)},${py.toFixed(1)}`;
  });
  return `M 0,${BASE_Y} L ${pts.join(" L ")} L ${VIEW_W},${BASE_Y} Z`;
}

function buildLinePath(xs: number[], ys: number[], maxSec: number): string {
  if (xs.length === 0) return "";
  const pts = xs.map((x, i) => {
    const px = (x / maxSec) * VIEW_W;
    const py = BASE_Y - Math.max(0, Math.min(1, ys[i])) * PLOT_H;
    return `${px.toFixed(1)},${py.toFixed(1)}`;
  });
  return `M ${pts.join(" L ")}`;
}

function buildTickSecs(maxSec: number): number[] {
  const step =
    maxSec <= 60 ? 15 : maxSec <= 150 ? 30 : maxSec <= 300 ? 60 : 120;
  const ticks: number[] = [];
  for (let s = 0; s <= maxSec; s += step) {
    ticks.push(s);
  }
  if (ticks[ticks.length - 1] !== maxSec) ticks.push(maxSec);
  return ticks;
}

export function TimelineDistribution({
  data,
  liveElapsedMs,
  solvedElapsedMs,
  playerAttemptTimesMs,
  onHighlightPeak,
}: TimelineDistributionProps) {
  const [selectedPeakId, setSelectedPeakId] = useState<string | null>(null);
  const [hoveredPeakSec, setHoveredPeakSec] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | InteractionCategory
  >("all");

  const displayMs = solvedElapsedMs ?? liveElapsedMs;
  const displaySec = displayMs / 1000;

  const selectedPeak = selectedPeakId
    ? (data.peaks.find((peak) => peak.id === selectedPeakId) ?? null)
    : null;

  useEffect(() => {
    onHighlightPeak?.(hoveredPeakSec ?? selectedPeak?.centerSec ?? null);
  }, [hoveredPeakSec, selectedPeak?.centerSec, onHighlightPeak]);

  useEffect(() => {
    return () => {
      onHighlightPeak?.(null);
    };
  }, [onHighlightPeak]);

  const playheadPct = Math.min(
    100,
    Math.max(0, (displaySec / data.maxSec) * 100),
  );

  // Combine Guess + Oracle curve for the peak terrain silhouette (Solves are shown separately as racers)
  const terrainCurve = useMemo(() => {
    const raw = data.xs.map((_, i) => data.guess[i] + data.oracle[i]);
    const peak = Math.max(...raw, 0.001);
    const hasTerrain = raw.some((v) => v > 0.01);
    return hasTerrain ? raw.map((v) => v / peak) : raw;
  }, [data.xs, data.guess, data.oracle]);

  const playheadY = BASE_Y - sampleTotalHeightAt(data, displaySec) * PLOT_H;
  const playheadYPct = (playheadY / VIEW_H) * 100;

  const ticks = useMemo(() => buildTickSecs(data.maxSec), [data.maxSec]);
  const medianPct =
    data.comparison.medianSolveSec !== null
      ? Math.min(100, (data.comparison.medianSolveSec / data.maxSec) * 100)
      : null;

  const filteredItems = selectedPeak
    ? categoryFilter === "all"
      ? selectedPeak.items
      : selectedPeak.items.filter((item) => item.category === categoryFilter)
    : [];

  const {
    solveCount,
    medianSolveSec,
    fasterThanPct,
    overtakenCount,
    nextRacerInSec,
  } = data.comparison;

  const racerUrgent =
    solvedElapsedMs === null && nextRacerInSec !== null && nextRacerInSec <= 8;

  return (
    <section
      className="rc-timeline"
      aria-label="Elapsed race timer and level peak radar"
    >
      <div className="rc-timer-row">
        <div className="rc-timer-block">
          <span className="rc-timer-label">
            {solvedElapsedMs !== null ? "SOLVED IN" : "ELAPSED"}
          </span>
          <span className="rc-timer-value" aria-live="off">
            {formatClock(displayMs)}
          </span>
        </div>

        <div
          className={`rc-compare-block ${racerUrgent ? "rc-compare-block--urgent" : ""}`}
        >
          {solveCount === 0 ? (
            "No solve racers yet"
          ) : solvedElapsedMs !== null ? (
            <>
              {fasterThanPct === 100
                ? "Ahead of entire pack"
                : `Faster than ${fasterThanPct}%`}
              {medianSolveSec !== null ? (
                <>
                  {" · "}Median{" "}
                  <strong>{formatShortSec(medianSolveSec)}</strong>
                </>
              ) : null}
            </>
          ) : overtakenCount === 0 && nextRacerInSec !== null ? (
            <>
              Leading pack · 1st racer in{" "}
              <strong>{formatShortSec(nextRacerInSec)}</strong>
            </>
          ) : nextRacerInSec !== null ? (
            <>
              <strong>
                {overtakenCount}/{solveCount}
              </strong>{" "}
              racers ahead · Next in{" "}
              <strong>{formatShortSec(nextRacerInSec)}</strong>
            </>
          ) : (
            <>
              All <strong>{solveCount}</strong> racers ahead
              {medianSolveSec !== null ? (
                <>
                  {" · "}Median{" "}
                  <strong>{formatShortSec(medianSolveSec)}</strong>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="rc-plot-wrap">
        <div className="rc-plot-stage">
          <svg
            className="rc-plot-svg"
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="rc-density" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="#53faff" stopOpacity=".24" />
                <stop offset="1" stopColor="#5a41ec" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {/* Elapsed sweep veil */}
            <rect
              className="rc-veil-rect"
              x={0}
              y={TOP_PAD}
              width={(playheadPct / 100) * VIEW_W}
              height={PLOT_H}
            />

            {/* Highway baseline */}
            <line
              className="rc-axis-line"
              x1={0}
              y1={BASE_Y}
              x2={VIEW_W}
              y2={BASE_Y}
              vectorEffect="non-scaling-stroke"
            />

            {/* Median solve pace gate */}
            {medianPct !== null ? (
              <line
                className="rc-median-line"
                x1={(medianPct / 100) * VIEW_W}
                y1={TOP_PAD - 6}
                x2={(medianPct / 100) * VIEW_W}
                y2={BASE_Y}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}

            {/* Selected peak anchor guide */}
            {selectedPeak ? (
              <line
                className="rc-peak-anchor"
                x1={(selectedPeak.centerSec / data.maxSec) * VIEW_W}
                y1={TOP_PAD - 6}
                x2={(selectedPeak.centerSec / data.maxSec) * VIEW_W}
                y2={BASE_Y}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}

            {/* Guess & Oracle terrain peak profiles */}
            <path
              className="rc-area-total"
              d={buildAreaPath(data.xs, terrainCurve, data.maxSec)}
            />
            <path
              className="rc-line-guess"
              d={buildLinePath(data.xs, data.guess, data.maxSec)}
              vectorEffect="non-scaling-stroke"
            />
            <path
              className="rc-line-oracle"
              d={buildLinePath(data.xs, data.oracle, data.maxSec)}
              vectorEffect="non-scaling-stroke"
            />

            {/* Player's own attempt ticks in this refresh */}
            {playerAttemptTimesMs.map((ms, idx) => {
              const tx = Math.min(VIEW_W, (ms / 1000 / data.maxSec) * VIEW_W);
              return (
                <line
                  key={`${ms}-${idx}`}
                  className="rc-self-tick"
                  x1={tx}
                  y1={BASE_Y - 10}
                  x2={tx}
                  y2={BASE_Y + 4}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {/* Live playhead needle */}
            <line
              className="rc-playhead-line"
              x1={(playheadPct / 100) * VIEW_W}
              y1={6}
              x2={(playheadPct / 100) * VIEW_W}
              y2={BASE_Y}
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* Solve racers plotted as overtaking chevrons along the track baseline */}
          {data.solveRacers.map((racer) => {
            const xPct = Math.min(
              98,
              Math.max(2, (racer.solveSec / data.maxSec) * 100),
            );
            const passed = displaySec >= racer.solveSec;
            const closing =
              !passed &&
              solvedElapsedMs === null &&
              racer.solveSec - displaySec <= 8;
            return (
              <span
                key={racer.id}
                className={`rc-racer-chevron ${
                  passed
                    ? "rc-racer-chevron--passed"
                    : closing
                      ? "rc-racer-chevron--closing"
                      : ""
                }`}
                style={{ left: `${xPct}%` }}
                title={`${racer.actorHandle} solved at ${formatShortSec(racer.solveSec)}`}
                aria-hidden="true"
              />
            );
          })}

          {/* Live playhead dot */}
          <span
            className="rc-playhead-dot"
            style={{
              left: `${playheadPct}%`,
              top: `${playheadYPct}%`,
            }}
            aria-hidden="true"
          />

          {/* Clickable multi-modal peak buttons (sync highlight to 3D peaks) */}
          {data.peaks.map((peak) => {
            const xPct = Math.min(
              96,
              Math.max(4, (peak.centerSec / data.maxSec) * 100),
            );
            const ySvg = BASE_Y - peak.height * PLOT_H;
            const yPct = (ySvg / VIEW_H) * 100;
            const isSelected = selectedPeak?.id === peak.id;

            return (
              <button
                key={peak.id}
                type="button"
                className={`rc-peak-node rc-peak-node--${peak.dominantCategory} ${isSelected ? "rc-peak-node--active" : ""}`}
                style={{ left: `${xPct}%`, top: `${yPct}%` }}
                aria-expanded={isSelected}
                aria-label={`Peak at ${formatShortSec(peak.centerSec)}: ${peak.counts.total} interaction${peak.counts.total === 1 ? "" : "s"}, mostly ${categoryLabel(peak.dominantCategory)}`}
                onMouseEnter={() => setHoveredPeakSec(peak.centerSec)}
                onMouseLeave={() => setHoveredPeakSec(null)}
                onFocus={() => setHoveredPeakSec(peak.centerSec)}
                onBlur={() => setHoveredPeakSec(null)}
                onClick={() => {
                  if (isSelected) {
                    setSelectedPeakId(null);
                  } else {
                    setSelectedPeakId(peak.id);
                    setCategoryFilter("all");
                  }
                }}
              >
                <span className="rc-peak-count">{peak.counts.total}</span>
              </button>
            );
          })}
        </div>

        {/* Time axis ticks */}
        <div className="rc-axis-ticks" aria-hidden="true">
          {ticks.map((sec) => {
            const pct = (sec / data.maxSec) * 100;
            return (
              <span
                key={sec}
                className="rc-axis-tick"
                style={{
                  left: `${pct}%`,
                  transform:
                    sec === 0
                      ? "translateX(0)"
                      : sec === data.maxSec
                        ? "translateX(-100%)"
                        : "translateX(-50%)",
                }}
              >
                {formatShortSec(sec)}
              </span>
            );
          })}
        </div>

        <div className="rc-legend">
          <div className="rc-legend-items">
            <span className="rc-legend-item">
              <span className="rc-swatch rc-swatch--guess" aria-hidden="true" />
              Guesses · peaks
            </span>
            <span className="rc-legend-item">
              <span
                className="rc-swatch rc-swatch--oracle"
                aria-hidden="true"
              />
              Oracle · peaks
            </span>
            <span className="rc-legend-item">
              <span
                className="rc-swatch-racer"
                aria-hidden="true"
              />
              Solves · racers
            </span>
          </div>
          {fasterThanPct !== null && (
            <span className="rc-legend-hint">
              Faster than {fasterThanPct}%
            </span>
          )}
        </div>
      </div>

      {selectedPeak ? (
        <div
          className="rc-peak-tray"
          role="region"
          aria-label="Clustered interactions"
        >
          <div className="rc-peak-tray-header">
            <div>
              <span className="rc-mono rc-peak-tray-title">
                PEAK {formatShortSec(selectedPeak.windowStartSec)}
                {selectedPeak.windowEndSec - selectedPeak.windowStartSec >= 1
                  ? ` – ${formatShortSec(selectedPeak.windowEndSec)}`
                  : ""}
                {" · "}
                {selectedPeak.counts.total} TRACE
                {selectedPeak.counts.total === 1 ? "" : "S"}
              </span>
            </div>
            <button
              type="button"
              className="rc-btn-ghost rc-btn-xs"
              onClick={() => setSelectedPeakId(null)}
            >
              Close
            </button>
          </div>

          <div
            className="rc-filter-row"
            role="tablist"
            aria-label="Filter peak by category"
          >
            {(
              [
                ["all", `All (${selectedPeak.counts.total})`],
                ["guess", `Guesses (${selectedPeak.counts.guess})`],
                ["oracle", `Oracle (${selectedPeak.counts.oracle})`],
                ["solve", `Solves (${selectedPeak.counts.solve})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={categoryFilter === key}
                className={`rc-filter-pill ${categoryFilter === key ? "rc-filter-pill--active" : ""}`}
                disabled={key !== "all" && selectedPeak.counts[key] === 0}
                onClick={() => setCategoryFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <ol className="rc-cluster-list">
            {filteredItems.map((item) => (
              <li
                key={item.id}
                className={`rc-cluster-item rc-cluster-item--${item.category} ${item.isSelf ? "rc-cluster-item--self" : ""}`}
              >
                <div className="rc-cluster-meta">
                  <span>
                    {item.isSelf
                      ? `YOU · ${item.actorHandle}`
                      : item.actorHandle}
                  </span>
                  <span>
                    {categoryLabel(item.category).toUpperCase()} ·{" "}
                    {formatShortSec(item.elapsedSec)}
                  </span>
                </div>
                {item.category === "guess" ? (
                  <p className="rc-cluster-body">&ldquo;{item.body}&rdquo;</p>
                ) : item.category === "oracle" ? (
                  <div className="rc-cluster-oracle">
                    <p className="rc-cluster-body">&ldquo;{item.body}&rdquo;</p>
                    {item.replyBody ? (
                      <p className="rc-cluster-reply">{item.replyBody}</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="rc-cluster-body">{item.body}</p>
                )}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
