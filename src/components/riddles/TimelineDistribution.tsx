import { useMemo, useState } from "react";
import type { ChamberEvent } from "~/utils/riddles/schemas";
import {
  buildTimelineDistribution,
  categoryLabel,
  formatClock,
  formatShortSec,
  sampleTotalHeightAt,
  type InteractionCategory,
} from "~/utils/riddles/timeline";

interface TimelineDistributionProps {
  events: ChamberEvent[];
  currentHandle: string;
  liveElapsedMs: number;
  solvedElapsedMs: number | null;
  playerAttemptTimesMs: number[];
}

const VIEW_W = 1000;
const VIEW_H = 160;
const BASE_Y = 148;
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
  const step = maxSec <= 60 ? 15 : maxSec <= 150 ? 30 : maxSec <= 300 ? 60 : 120;
  const ticks: number[] = [];
  for (let s = 0; s <= maxSec; s += step) {
    ticks.push(s);
  }
  if (ticks[ticks.length - 1] !== maxSec) ticks.push(maxSec);
  return ticks;
}

export function TimelineDistribution({
  events,
  currentHandle,
  liveElapsedMs,
  solvedElapsedMs,
  playerAttemptTimesMs,
}: TimelineDistributionProps) {
  const [selectedPeakId, setSelectedPeakId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | InteractionCategory
  >("all");

  const displayMs = solvedElapsedMs ?? liveElapsedMs;
  const displaySec = displayMs / 1000;

  const data = useMemo(
    () => buildTimelineDistribution(events, currentHandle, displayMs),
    [events, currentHandle, displayMs],
  );

  const selectedPeak = selectedPeakId
    ? (data.peaks.find((peak) => peak.id === selectedPeakId) ?? null)
    : null;

  const playheadPct = Math.min(100, Math.max(0, (displaySec / data.maxSec) * 100));
  const playheadY =
    BASE_Y - sampleTotalHeightAt(data, displaySec) * PLOT_H;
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

  return (
    <section
      className="rc-timeline"
      aria-label="Elapsed time vs chamber interaction distribution"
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

        <div className="rc-compare-block">
          {data.comparison.medianSolveSec !== null ? (
            <div className="rc-compare-primary">
              <span>MEDIAN {formatShortSec(data.comparison.medianSolveSec)}</span>
              {data.comparison.fasterThanPct !== null ? (
                <span>
                  {" · "}FASTER THAN {data.comparison.fasterThanPct}%
                </span>
              ) : null}
            </div>
          ) : (
            <div className="rc-compare-primary">
              NO SOLVES RECORDED YET
            </div>
          )}
          <div className="rc-compare-sub">
            {solvedElapsedMs !== null
              ? `${data.comparison.solveCount} solve${data.comparison.solveCount === 1 ? "" : "s"} in distribution`
              : data.comparison.activeClusterLabel ??
                "Timer resets on page refresh"}
          </div>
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
            {/* Elapsed time veil sweeping left -> live playhead */}
            <rect
              className="rc-veil-rect"
              x={0}
              y={TOP_PAD}
              width={(playheadPct / 100) * VIEW_W}
              height={PLOT_H}
            />

            {/* Baseline */}
            <line
              className="rc-axis-line"
              x1={0}
              y1={BASE_Y}
              x2={VIEW_W}
              y2={BASE_Y}
              vectorEffect="non-scaling-stroke"
            />

            {/* Median solve marker */}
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

            {/* Layered multi-modal KDE curves */}
            <path
              className="rc-area-total"
              d={buildAreaPath(data.xs, data.total, data.maxSec)}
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
            <path
              className="rc-line-solve"
              d={buildLinePath(data.xs, data.solve, data.maxSec)}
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

          {/* Live playhead dot (HTML so aspect ratio never skews) */}
          <span
            className="rc-playhead-dot"
            style={{
              left: `${playheadPct}%`,
              top: `${playheadYPct}%`,
            }}
            aria-hidden="true"
          />

          {/* Median label */}
          {medianPct !== null ? (
            <span
              className="rc-median-tag"
              style={{ left: `${medianPct}%` }}
              aria-hidden="true"
            >
              MED {formatShortSec(data.comparison.medianSolveSec!)}
            </span>
          ) : null}

          {/* Clickable multi-modal peak buttons */}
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
              Guesses
            </span>
            <span className="rc-legend-item">
              <span className="rc-swatch rc-swatch--oracle" aria-hidden="true" />
              Oracle
            </span>
            <span className="rc-legend-item">
              <span className="rc-swatch rc-swatch--solve" aria-hidden="true" />
              Solves
            </span>
          </div>
          <span className="rc-legend-hint">
            {data.peaks.length > 0
              ? "Click a peak to inspect clustered interactions"
              : "Interactions will cluster here as challengers play"}
          </span>
        </div>
      </div>

      {selectedPeak ? (
        <div className="rc-peak-tray" role="region" aria-label="Clustered interactions">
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

          <div className="rc-filter-row" role="tablist" aria-label="Filter peak by category">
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
                disabled={
                  key !== "all" && selectedPeak.counts[key] === 0
                }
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
                    {item.isSelf ? `YOU · ${item.actorHandle}` : item.actorHandle}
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
