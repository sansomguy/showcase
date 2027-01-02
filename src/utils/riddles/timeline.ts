import type { ChamberEvent } from "./schemas";

export type InteractionCategory = "guess" | "oracle" | "solve";

export interface TimelineItem {
  id: string;
  seq: number;
  category: InteractionCategory;
  elapsedMs: number;
  elapsedSec: number;
  actorHandle: string;
  body: string;
  replyBody?: string;
  createdAt: number;
  isSelf: boolean;
}

export interface TimelinePeak {
  id: string;
  centerSec: number;
  windowStartSec: number;
  windowEndSec: number;
  height: number;
  dominantCategory: InteractionCategory;
  counts: {
    guess: number;
    oracle: number;
    solve: number;
    total: number;
  };
  items: TimelineItem[];
}

export interface SolveRacer {
  id: string;
  solveSec: number;
  actorHandle: string;
  isSelf: boolean;
  lane: number;
  densityWeight: number;
  phase: number;
}

export interface TimeComparison {
  solveCount: number;
  medianSolveSec: number | null;
  fastestSolveSec: number | null;
  fasterThanPct: number | null;
  activeClusterLabel: string | null;
  overtakenCount: number;
  nextRacerInSec: number | null;
}

export interface TimelineDistributionData {
  maxSec: number;
  samples: number;
  xs: number[];
  total: number[];
  guess: number[];
  oracle: number[];
  solve: number[];
  peaks: TimelinePeak[];
  items: TimelineItem[];
  solveRacers: SolveRacer[];
  comparison: TimeComparison;
}

export function formatClock(ms: number): string {
  const safe = Math.max(0, ms);
  const totalTenths = Math.floor(safe / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
}

export function formatShortSec(sec: number): string {
  const rounded = Math.max(0, Math.round(sec));
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export function categoryLabel(category: InteractionCategory): string {
  if (category === "oracle") return "Oracle";
  if (category === "solve") return "Solves";
  return "Guesses";
}

function roundAxisMax(rawMaxSec: number): number {
  if (rawMaxSec <= 60) return 60;
  if (rawMaxSec <= 120) return Math.ceil(rawMaxSec / 15) * 15;
  if (rawMaxSec <= 300) return Math.ceil(rawMaxSec / 30) * 30;
  return Math.ceil(rawMaxSec / 60) * 60;
}

function gaussian(x: number, mu: number, bandwidth: number): number {
  const z = (x - mu) / bandwidth;
  return Math.exp(-0.5 * z * z);
}

export function eventsToTimelineItems(
  events: ChamberEvent[],
  currentHandle: string,
): TimelineItem[] {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const items: TimelineItem[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const event = ordered[i];
    if (event.kind === "rank_shift") continue;

    if (event.kind === "guess_wrong") {
      const elapsedMs = Math.max(0, event.elapsedMs);
      items.push({
        id: `ev-${event.seq}`,
        seq: event.seq,
        category: "guess",
        elapsedMs,
        elapsedSec: elapsedMs / 1000,
        actorHandle: event.actorHandle,
        body: event.body,
        createdAt: event.createdAt,
        isSelf: event.actorHandle === currentHandle,
      });
      continue;
    }

    if (event.kind === "solved") {
      const elapsedMs = Math.max(0, event.elapsedMs);
      items.push({
        id: `ev-${event.seq}`,
        seq: event.seq,
        category: "solve",
        elapsedMs,
        elapsedSec: elapsedMs / 1000,
        actorHandle: event.actorHandle,
        body: event.body,
        createdAt: event.createdAt,
        isSelf: event.actorHandle === currentHandle,
      });
      continue;
    }

    if (event.kind === "hint_q") {
      const next: ChamberEvent | undefined = ordered[i + 1];
      const pairedAnswer =
        next?.kind === "hint_a" ? next : undefined;
      if (pairedAnswer) i++;
      const elapsedMs = Math.max(0, event.elapsedMs);
      items.push({
        id: `ev-${event.seq}`,
        seq: event.seq,
        category: "oracle",
        elapsedMs,
        elapsedSec: elapsedMs / 1000,
        actorHandle: event.actorHandle,
        body: event.body,
        replyBody: pairedAnswer?.body,
        createdAt: event.createdAt,
        isSelf: event.actorHandle === currentHandle,
      });
      continue;
    }

    // Standalone hint_a fallback
    const elapsedMs = Math.max(0, event.elapsedMs);
    items.push({
      id: `ev-${event.seq}`,
      seq: event.seq,
      category: "oracle",
      elapsedMs,
      elapsedSec: elapsedMs / 1000,
      actorHandle: event.actorHandle,
      body: event.body,
      createdAt: event.createdAt,
      isSelf: event.actorHandle === currentHandle,
    });
  }

  return items;
}

function dominantFromCounts(counts: {
  guess: number;
  oracle: number;
  solve: number;
}): InteractionCategory {
  if (counts.solve >= counts.oracle && counts.solve >= counts.guess) {
    return "solve";
  }
  if (counts.oracle >= counts.guess) return "oracle";
  return "guess";
}

function sampleCurveAt(xs: number[], ys: number[], targetX: number): number {
  if (xs.length === 0) return 0;
  if (targetX <= xs[0]) return ys[0];
  if (targetX >= xs[xs.length - 1]) return ys[ys.length - 1];
  const step = xs[1] - xs[0];
  const idx = Math.floor((targetX - xs[0]) / step);
  const clamped = Math.max(0, Math.min(xs.length - 2, idx));
  const t = (targetX - xs[clamped]) / step;
  return ys[clamped] * (1 - t) + ys[clamped + 1] * t;
}

export function buildTimelineDistribution(
  events: ChamberEvent[],
  currentHandle: string,
  liveElapsedMs: number,
): TimelineDistributionData {
  const items = eventsToTimelineItems(events, currentHandle);
  const liveElapsedSec = Math.max(0, liveElapsedMs / 1000);
  const maxItemSec = items.reduce(
    (max, item) => Math.max(max, item.elapsedSec),
    0,
  );
  const maxSec = roundAxisMax(
    Math.max(60, maxItemSec * 1.16, liveElapsedSec * 1.15),
  );
  const samples = 96;
  const step = maxSec / (samples - 1);
  const bandwidth = Math.max(3.8, maxSec * 0.05);

  const xs = Array.from({ length: samples }, (_, i) => i * step);
  const rawGuess = new Array<number>(samples).fill(0);
  const rawOracle = new Array<number>(samples).fill(0);
  const rawSolve = new Array<number>(samples).fill(0);
  const rawTotal = new Array<number>(samples).fill(0);

  for (const item of items) {
    for (let i = 0; i < samples; i++) {
      const k = gaussian(xs[i], item.elapsedSec, bandwidth);
      rawTotal[i] += k;
      if (item.category === "guess") rawGuess[i] += k;
      else if (item.category === "oracle") rawOracle[i] += k;
      else rawSolve[i] += k;
    }
  }

  const peakRaw = Math.max(...rawTotal, 0.001);
  const total = rawTotal.map((v) => v / peakRaw);
  const guess = rawGuess.map((v) => v / peakRaw);
  const oracle = rawOracle.map((v) => v / peakRaw);
  const solve = rawSolve.map((v) => v / peakRaw);

  // Detect local maxima on total curve for clickable multi-modal peaks
  const candidates: Array<{ sec: number; height: number }> = [];
  for (let i = 0; i < samples; i++) {
    const val = total[i];
    if (val < 0.1) continue;
    const left = i === 0 ? -1 : total[i - 1];
    const right = i === samples - 1 ? -1 : total[i + 1];
    if (val >= left && val >= right && (val > left || val > right)) {
      candidates.push({ sec: xs[i], height: val });
    }
  }

  candidates.sort((a, b) => b.height - a.height);
  const minPeakGap = Math.max(bandwidth * 1.25, 7);
  const acceptedCenters: Array<{ sec: number; height: number }> = [];
  for (const candidate of candidates) {
    if (
      acceptedCenters.every(
        (existing) => Math.abs(existing.sec - candidate.sec) >= minPeakGap,
      )
    ) {
      acceptedCenters.push(candidate);
    }
  }

  // Ensure isolated outliers still belong to a clickable peak cluster
  const orphanDistance = Math.max(bandwidth * 2.2, 16);
  for (const item of items) {
    const hasNearby = acceptedCenters.some(
      (peak) => Math.abs(peak.sec - item.elapsedSec) <= orphanDistance,
    );
    if (!hasNearby) {
      acceptedCenters.push({
        sec: item.elapsedSec,
        height: sampleCurveAt(xs, total, item.elapsedSec),
      });
    }
  }

  acceptedCenters.sort((a, b) => a.sec - b.sec);

  const buckets: TimelineItem[][] = acceptedCenters.map(() => []);
  for (const item of items) {
    if (buckets.length === 0) break;
    let bestIdx = 0;
    let bestDist = Math.abs(acceptedCenters[0].sec - item.elapsedSec);
    for (let i = 1; i < acceptedCenters.length; i++) {
      const dist = Math.abs(acceptedCenters[i].sec - item.elapsedSec);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    buckets[bestIdx].push(item);
  }

  const peaks: TimelinePeak[] = [];
  for (let i = 0; i < acceptedCenters.length; i++) {
    const clusterItems = buckets[i].sort((a, b) => a.elapsedSec - b.elapsedSec);
    if (clusterItems.length === 0) continue;

    const counts = { guess: 0, oracle: 0, solve: 0, total: clusterItems.length };
    for (const item of clusterItems) {
      counts[item.category]++;
    }
    const windowStartSec = clusterItems[0].elapsedSec;
    const windowEndSec = clusterItems[clusterItems.length - 1].elapsedSec;
    peaks.push({
      id: `peak-${i}`,
      centerSec: acceptedCenters[i].sec,
      windowStartSec,
      windowEndSec,
      height: acceptedCenters[i].height,
      dominantCategory: dominantFromCounts(counts),
      counts,
      items: clusterItems,
    });
  }

  // Comparative solve timing vs live elapsed timer
  const solveItems = items
    .filter((item) => item.category === "solve")
    .sort((a, b) => a.elapsedSec - b.elapsedSec);
  const solveSecs = solveItems.map((item) => item.elapsedSec);

  const maxSolveDensity = Math.max(...solve, 0.001);
  const passingLanes = [-1.95, 1.95, -1.2, 1.2, -2.4, 2.4, -1.58, 1.58];
  const maxRacers = 28;
  const sampledSolves: TimelineItem[] =
    solveItems.length <= maxRacers
      ? solveItems
      : Array.from({ length: maxRacers }, (_, i) => {
          const idx = Math.min(
            solveItems.length - 1,
            Math.round((i / (maxRacers - 1)) * (solveItems.length - 1)),
          );
          return solveItems[idx];
        });

  const solveRacers: SolveRacer[] = sampledSolves.map((item, idx) => {
    const localDensity =
      sampleCurveAt(xs, solve, item.elapsedSec) / maxSolveDensity;
    return {
      id: item.id,
      solveSec: item.elapsedSec,
      actorHandle: item.actorHandle,
      isSelf: item.isSelf,
      lane: passingLanes[idx % passingLanes.length],
      densityWeight: Math.max(0.25, Math.min(1, localDensity)),
      phase: (idx * 1.6180339) % (Math.PI * 2),
    };
  });

  let medianSolveSec: number | null = null;
  let fastestSolveSec: number | null = null;
  let fasterThanPct: number | null = null;
  let overtakenCount = 0;
  let nextRacerInSec: number | null = null;

  if (solveSecs.length > 0) {
    fastestSolveSec = solveSecs[0];
    const mid = Math.floor(solveSecs.length / 2);
    medianSolveSec =
      solveSecs.length % 2 === 1
        ? solveSecs[mid]
        : (solveSecs[mid - 1] + solveSecs[mid]) / 2;
    const slowerCount = solveSecs.filter((s) => s > liveElapsedSec).length;
    overtakenCount = solveSecs.length - slowerCount;
    fasterThanPct = Math.round((slowerCount / solveSecs.length) * 100);
    const nextSolve = solveSecs.find((s) => s > liveElapsedSec);
    nextRacerInSec =
      nextSolve !== undefined ? Math.max(0, nextSolve - liveElapsedSec) : null;
  }

  let activeClusterLabel: string | null = null;
  const enclosingPeak = peaks.find(
    (peak) =>
      liveElapsedSec >= Math.max(0, peak.windowStartSec - bandwidth * 0.6) &&
      liveElapsedSec <= peak.windowEndSec + bandwidth * 0.6,
  );
  if (enclosingPeak) {
    if (enclosingPeak.dominantCategory === "guess") {
      activeClusterLabel = "In early-guess cluster";
    } else if (enclosingPeak.dominantCategory === "oracle") {
      activeClusterLabel = "In Oracle hint cluster";
    } else {
      activeClusterLabel = "In solve wave";
    }
  } else if (medianSolveSec !== null && liveElapsedSec > medianSolveSec * 1.15) {
    activeClusterLabel = "Past median solve time";
  }

  return {
    maxSec,
    samples,
    xs,
    total,
    guess,
    oracle,
    solve,
    peaks,
    items,
    solveRacers,
    comparison: {
      solveCount: solveSecs.length,
      medianSolveSec,
      fastestSolveSec,
      fasterThanPct,
      activeClusterLabel,
      overtakenCount,
      nextRacerInSec,
    },
  };
}

export function sampleTotalHeightAt(
  data: TimelineDistributionData,
  sec: number,
): number {
  return sampleCurveAt(data.xs, data.total, sec);
}

export function sampleCategoryHeightAt(
  data: TimelineDistributionData,
  category: InteractionCategory,
  sec: number,
): number {
  if (category === "guess") return sampleCurveAt(data.xs, data.guess, sec);
  if (category === "oracle") return sampleCurveAt(data.xs, data.oracle, sec);
  return sampleCurveAt(data.xs, data.solve, sec);
}
