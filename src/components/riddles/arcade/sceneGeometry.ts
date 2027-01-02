import type {
  SolveRacer,
  TimelineDistributionData,
} from "../../../utils/riddles/timeline";
import { sampleCategoryHeightAt } from "../../../utils/riddles/timeline";

export const SCENE_HORIZON = 0.52;
export const Z_PLAYER = 2.4;
export const ROAD_HALF_WIDTH = 2.85;

export function computeZPerSec(maxSec: number): number {
  return Math.max(2.2, Math.min(3.4, 160 / Math.max(45, maxSec)));
}

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Vertex stride for static 3D stat peak geometry:
 * [worldX, worldY, tSec, oracleMix, heightNorm, kind]
 * kind: 0 = mountain terrain facet, 1 = peak gate/beacon, 2 = median solve gate
 */
export const PEAK_VERTEX_FLOATS = 6;

export interface PeakTerrainGeometry {
  vertices: Float32Array;
  terrainVertexCount: number;
  overlayVertexCount: number;
  maxSec: number;
  zPerSec: number;
}

function pushPeakTri(
  out: number[],
  ax: number,
  ay: number,
  at: number,
  ao: number,
  ah: number,
  ak: number,
  bx: number,
  by: number,
  bt: number,
  bo: number,
  bh: number,
  bk: number,
  cx: number,
  cy: number,
  ct: number,
  co: number,
  ch: number,
  ck: number,
) {
  out.push(ax, ay, at, ao, ah, ak);
  out.push(bx, by, bt, bo, bh, bk);
  out.push(cx, cy, ct, co, ch, ck);
}

export function buildPeakTerrainMesh(
  data: TimelineDistributionData | null,
): PeakTerrainGeometry {
  const maxSec = data ? data.maxSec : 60;
  const zPerSec = computeZPerSec(maxSec);
  const out: number[] = [];

  const slices = 112;
  const tStart = -6;
  const tEnd = maxSec + 18;
  const dt = (tEnd - tStart) / slices;

  let maxGuess = 0.001;
  let maxOracle = 0.001;
  if (data) {
    for (let i = 0; i < data.guess.length; i++) {
      if (data.guess[i] > maxGuess) maxGuess = data.guess[i];
      if (data.oracle[i] > maxOracle) maxOracle = data.oracle[i];
    }
  }
  const hasGuess = maxGuess > 0.01;
  const hasOracle = maxOracle > 0.01;

  // Lateral stations from just outside the glowing rail outward to the alpine foothills
  const lateralStations = [2.85, 4.1, 6.0, 8.8, 12.6, 17.5, 23.0];
  const profileEnvelope = [0.0, 0.42, 0.92, 1.0, 0.72, 0.34, 0.0];
  const cols = lateralStations.length;

  interface GridPoint {
    x: number;
    y: number;
    t: number;
    oracleMix: number;
    heightNorm: number;
  }

  for (const side of [-1, 1] as const) {
    const grid: GridPoint[][] = [];

    for (let i = 0; i <= slices; i++) {
      const t = tStart + i * dt;
      const clampedT = Math.max(0, Math.min(maxSec, t));
      const inRange = t >= -1.5 && t <= maxSec + 3;
      const rangeFade = inRange
        ? 1
        : Math.max(0, 1 - Math.abs(t - clampedT) / 8);

      const gRaw =
        data && hasGuess
          ? sampleCategoryHeightAt(data, "guess", clampedT) / maxGuess
          : 0;
      const oRaw =
        data && hasOracle
          ? Math.pow(
              sampleCategoryHeightAt(data, "oracle", clampedT) / maxOracle,
              0.74,
            )
          : 0;

      const g = gRaw * rangeFade;
      const o = oRaw * rangeFade;

      // Left canyon leans into Guesses (cyan); Right canyon highlights Oracle (magenta) + Guesses
      const sideStat =
        side < 0 ? Math.max(g, o * 0.58) : Math.max(o * 1.08, g * 0.86);
      const oracleMix =
        side < 0
          ? (o * 0.75) / (g * 1.45 + o * 0.75 + 0.001)
          : (o * 1.45) / (g * 0.75 + o * 1.45 + 0.001);

      const row: GridPoint[] = [];
      for (let c = 0; c < cols; c++) {
        const baseLat = lateralStations[c];
        const env = profileEnvelope[c];
        const isEdge = c === 0 || c === cols - 1;

        const seed = side < 0 ? 13 : 37;
        const crag = hash2(i + seed, c * 7 + seed);
        const ridgeJitter = isEdge ? 0 : (crag - 0.5) * 0.9;
        const tJitter = isEdge ? 0 : (hash2(i * 3, c + seed) - 0.5) * dt * 0.32;

        // Low ambient foothills when no stats sit at this timestamp; towering crystalline peaks where density spikes
        const ambient = env * (0.55 + crag * 0.65);
        const statBoost = env * sideStat * (6.2 + crag * 2.8);
        // Secondary outer ridge variation for jagged multi-peak alpine silhouettes
        const secondRidge =
          c === 4
            ? sideStat * (1.35 + hash2(i + 71, seed) * 1.7)
            : c === 2
              ? sideStat * (0.6 + hash2(i + 19, seed) * 1.0)
              : 0;

        const y = isEdge ? 0 : ambient + statBoost + secondRidge;
        const heightNorm = Math.min(1.25, y / 8.2);

        row.push({
          x: side * (baseLat + ridgeJitter),
          y,
          t: t + tJitter,
          oracleMix,
          heightNorm,
        });
      }
      grid.push(row);
    }

    for (let i = 0; i < slices; i++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = grid[i][c];
        const b = grid[i][c + 1];
        const d = grid[i + 1][c];
        const e = grid[i + 1][c + 1];

        pushPeakTri(
          out,
          a.x,
          a.y,
          a.t,
          a.oracleMix,
          a.heightNorm,
          0,
          b.x,
          b.y,
          b.t,
          b.oracleMix,
          b.heightNorm,
          0,
          d.x,
          d.y,
          d.t,
          d.oracleMix,
          d.heightNorm,
          0,
        );
        pushPeakTri(
          out,
          d.x,
          d.y,
          d.t,
          d.oracleMix,
          d.heightNorm,
          0,
          b.x,
          b.y,
          b.t,
          b.oracleMix,
          b.heightNorm,
          0,
          e.x,
          e.y,
          e.t,
          e.oracleMix,
          e.heightNorm,
          0,
        );
      }
    }
  }

  const terrainVertexCount = out.length / PEAK_VERTEX_FLOATS;

  // Add glowing highway threshold markers and vertical crystal beacons for each non-solve peak cluster
  if (data) {
    for (const peak of data.peaks) {
      const nonSolveCount = peak.counts.guess + peak.counts.oracle;
      if (nonSolveCount === 0) continue;

      const oracleRatio = peak.counts.oracle / nonSolveCount;
      const t = peak.centerSec;
      const halfBand = 0.22;

      // Cross-road luminous threshold strip
      pushPeakTri(
        out,
        -ROAD_HALF_WIDTH,
        0.018,
        t - halfBand,
        oracleRatio,
        peak.height,
        1,
        ROAD_HALF_WIDTH,
        0.018,
        t - halfBand,
        oracleRatio,
        peak.height,
        1,
        -ROAD_HALF_WIDTH,
        0.018,
        t + halfBand,
        oracleRatio,
        peak.height,
        1,
      );
      pushPeakTri(
        out,
        -ROAD_HALF_WIDTH,
        0.018,
        t + halfBand,
        oracleRatio,
        peak.height,
        1,
        ROAD_HALF_WIDTH,
        0.018,
        t - halfBand,
        oracleRatio,
        peak.height,
        1,
        ROAD_HALF_WIDTH,
        0.018,
        t + halfBand,
        oracleRatio,
        peak.height,
        1,
      );

      // Flanking vertical beacon spires rising above the summit
      const spireSide = oracleRatio >= 0.5 ? 1 : -1;
      const spireX = spireSide * 8.2;
      const spireBaseY = 3.8 + peak.height * 3.8;
      const spireTopY = spireBaseY + 3.8;
      const spireW = 0.42;

      pushPeakTri(
        out,
        spireX - spireW,
        spireBaseY,
        t,
        oracleRatio,
        1.0,
        1,
        spireX + spireW,
        spireBaseY,
        t,
        oracleRatio,
        1.0,
        1,
        spireX,
        spireTopY,
        t,
        oracleRatio,
        1.25,
        1,
      );
      // Inverted lower diamond tail
      pushPeakTri(
        out,
        spireX - spireW,
        spireBaseY,
        t,
        oracleRatio,
        0.9,
        1,
        spireX + spireW,
        spireBaseY,
        t,
        oracleRatio,
        0.9,
        1,
        spireX,
        spireBaseY - 1.15,
        t,
        oracleRatio,
        0.7,
        1,
      );
    }

    // Median solve pace gate on the road (subtle amber threshold marker)
    if (data.comparison.medianSolveSec !== null) {
      const mt = data.comparison.medianSolveSec;
      const halfBand = 0.28;
      pushPeakTri(
        out,
        -ROAD_HALF_WIDTH,
        0.022,
        mt - halfBand,
        0.5,
        1.0,
        2,
        ROAD_HALF_WIDTH,
        0.022,
        mt - halfBand,
        0.5,
        1.0,
        2,
        -ROAD_HALF_WIDTH,
        0.022,
        mt + halfBand,
        0.5,
        1.0,
        2,
      );
      pushPeakTri(
        out,
        -ROAD_HALF_WIDTH,
        0.022,
        mt + halfBand,
        0.5,
        1.0,
        2,
        ROAD_HALF_WIDTH,
        0.022,
        mt - halfBand,
        0.5,
        1.0,
        2,
        ROAD_HALF_WIDTH,
        0.022,
        mt + halfBand,
        0.5,
        1.0,
        2,
      );
    }
  }

  const vertices = new Float32Array(out);
  const totalVertexCount = vertices.length / PEAK_VERTEX_FLOATS;
  return {
    vertices,
    terrainVertexCount,
    overlayVertexCount: totalVertexCount - terrainVertexCount,
    maxSec,
    zPerSec,
  };
}

/**
 * Vertex stride for dynamic 3D racer & additive trail/chevron geometry:
 * [worldX, worldY, worldZ, r, g, b, alphaOrWire, emissive]
 */
export const RACER_VERTEX_FLOATS = 8;

export interface RacerKinematics {
  z: number;
  x: number;
  y: number;
  roll: number;
  overtakeFlash: number;
  delta: number;
}

export function computeRacerKinematics(
  racer: SolveRacer,
  raceSec: number,
): RacerKinematics {
  const delta = raceSec - racer.solveSec;
  const slope = 2.8;
  const spanBehind = 1.75;
  const spanAhead = 150.0;

  const z =
    delta < 0
      ? Z_PLAYER - spanBehind * (1 - Math.exp((delta * slope) / spanBehind))
      : Z_PLAYER + spanAhead * (1 - Math.exp((-delta * slope) / spanAhead));

  // Smooth lateral overtake curve: pulls slightly wider right as it sweeps past the player
  const passBell = Math.exp(-(delta * delta) / 4.5);
  const sideSign = racer.lane >= 0 ? 1 : -1;
  const weave = Math.sin(raceSec * 1.4 + racer.phase) * 0.18;

  // Banking roll peaks as the racer swings around the player's flank
  const roll =
    sideSign * (-delta * Math.exp(-(delta * delta) / 4.0) * 0.26) +
    Math.cos(raceSec * 1.4 + racer.phase) * 0.08;

  // Subtle hover suspension riding across the landscape
  const y = 0.045 + Math.sin(raceSec * 7.5 + racer.phase) * 0.016;
  const overtakeFlash = Math.max(0, 1 - Math.abs(delta) / 1.15);

  return { z, x: racer.lane + sideSign * passBell * 0.3 + weave, y, roll, overtakeFlash, delta };
}

function pushRacerTri(
  out: number[],
  ax: number,
  ay: number,
  az: number,
  ar: number,
  ag: number,
  ab: number,
  aa: number,
  ae: number,
  bx: number,
  by: number,
  bz: number,
  br: number,
  bg: number,
  bb: number,
  ba: number,
  be: number,
  cx: number,
  cy: number,
  cz: number,
  cr: number,
  cg: number,
  cb: number,
  ca: number,
  ce: number,
) {
  out.push(ax, ay, az, ar, ag, ab, aa, ae);
  out.push(bx, by, bz, br, bg, bb, ba, be);
  out.push(cx, cy, cz, cr, cg, cb, ca, ce);
}

export interface RacerFrameBuffers {
  solid: Float32Array;
  solidCount: number;
  glow: Float32Array;
  glowCount: number;
  imminentOvertake: number;
  leftAlert: number;
  rightAlert: number;
}

export function buildRacerFrameGeometry(
  racers: SolveRacer[],
  raceSec: number,
  isSolved: boolean,
  clockSec: number,
): RacerFrameBuffers {
  const solid: number[] = [];
  const glow: number[] = [];

  let imminentOvertake = 0;
  let leftAlert = 0;
  let rightAlert = 0;

  // 1. First-person cockpit forward nose canards + road sightline reticle
  {
    const pulse = 0.78 + 0.22 * Math.sin(clockSec * 4.5);
    const pr = isSolved ? 0.55 : 0.18;
    const pg = isSolved ? 0.98 : 0.92;
    const pb = isSolved ? 0.85 : 1.0;
    const alpha = (isSolved ? 0.92 : 0.74) * pulse;
    const y = 0.024;
    const zTip = Z_PLAYER + 0.48;
    const zMid = Z_PLAYER + 0.08;
    const zBack = Z_PLAYER - 0.22;
    const zInner = Z_PLAYER + 0.18;

    // Holographic center pace chevron projected onto the highway ahead of the nose
    pushRacerTri(
      glow,
      0,
      y,
      zTip,
      pr,
      pg,
      pb,
      alpha,
      1.3,
      -0.54,
      y,
      zBack,
      pr,
      pg,
      pb,
      alpha * 0.42,
      0.8,
      0,
      y,
      zInner,
      1.0,
      1.0,
      1.0,
      alpha,
      1.5,
    );
    pushRacerTri(
      glow,
      0,
      y,
      zTip,
      pr,
      pg,
      pb,
      alpha,
      1.3,
      0.54,
      y,
      zBack,
      pr,
      pg,
      pb,
      alpha * 0.42,
      0.8,
      0,
      y,
      zInner,
      1.0,
      1.0,
      1.0,
      alpha,
      1.5,
    );

    // Subtle forward nose-sight rails extending from the foreground cowl toward Z_PLAYER
    for (const side of [-1, 1] as const) {
      const innerX = side * 0.72;
      const outerX = side * 1.38;
      const tipX = side * 0.48;
      // Sleek dark-cyan foreground nose wingtip peeking from bottom of cockpit
      pushRacerTri(
        solid,
        innerX,
        0.14,
        1.04,
        0.06,
        0.14,
        0.26,
        0.95,
        0.55,
        outerX,
        0.08,
        1.04,
        0.05,
        0.12,
        0.24,
        0.95,
        0.55,
        tipX,
        0.04,
        1.82,
        pr * 0.45,
        pg * 0.65,
        pb * 0.75,
        1.0,
        0.95,
      );
      // Glowing nose-guide laser beam hugging the highway surface
      pushRacerTri(
        glow,
        tipX,
        y,
        1.78,
        pr,
        pg,
        pb,
        alpha * 0.55,
        1.1,
        tipX + side * 0.12,
        y,
        1.78,
        pr,
        pg,
        pb,
        alpha * 0.25,
        0.7,
        side * 0.34,
        y,
        zTip + 0.35,
        pr,
        pg,
        pb,
        0.0,
        0.0,
      );
    }

    // Subtle slipstream core under player line
    pushRacerTri(
      glow,
      -0.22,
      y,
      zMid,
      pr,
      pg,
      pb,
      alpha * 0.32,
      0.6,
      0.22,
      y,
      zMid,
      pr,
      pg,
      pb,
      alpha * 0.32,
      0.6,
      0,
      y,
      Z_PLAYER - 1.15,
      pr,
      pg,
      pb,
      0.0,
      0.0,
    );
  }

  // 2. Overtaking 3D Solve Racers + Sweeping Light-Ribbon Trails
  for (const racer of racers) {
    const k = computeRacerKinematics(racer, raceSec);

    // Track closest imminent approach overall + per-side for cockpit blind-spot warnings
    let sideUrgency = 0;
    if (k.delta < 0 && k.delta > -7.5) {
      sideUrgency = 1 - Math.abs(k.delta) / 7.5;
    } else if (k.overtakeFlash > 0) {
      sideUrgency = k.overtakeFlash;
    }
    if (sideUrgency > imminentOvertake) imminentOvertake = sideUrgency;
    if (racer.lane < 0 && sideUrgency > leftAlert) leftAlert = sideUrgency;
    if (racer.lane >= 0 && sideUrgency > rightAlert) rightAlert = sideUrgency;

    if (k.z < 0.72 || k.z > 195) continue;

    const cosR = Math.cos(k.roll);
    const sinR = Math.sin(k.roll);

    // Transform local racer coordinates (lx, ly, lz) -> world space
    const wx = (lx: number, ly: number) => k.x + lx * cosR - ly * sinR;
    const wy = (lx: number, ly: number) => k.y + lx * sinR + ly * cosR;
    const wz = (lz: number) => k.z + lz;

    // Color palette: solar amber-gold, brightening hot white-gold during overtake
    const boost = k.overtakeFlash * 0.55 + racer.densityWeight * 0.25;
    const hullR = 0.16 + boost * 0.14;
    const hullG = 0.08 + boost * 0.08;
    const hullB = 0.19;
    const edgeR = 1.0;
    const edgeG = Math.min(1.0, 0.74 + boost * 0.22);
    const edgeB = Math.min(1.0, 0.2 + boost * 0.45);

    // Key hull vertices (sleek Tron / Outrun light-racer wedge)
    const nose = [wx(0, 0.07), wy(0, 0.07), wz(0.62)] as const;
    const canopyFront = [wx(0, 0.25), wy(0, 0.25), wz(0.14)] as const;
    const canopyRear = [wx(0, 0.28), wy(0, 0.28), wz(-0.28)] as const;
    const tailCenter = [wx(0, 0.14), wy(0, 0.14), wz(-0.46)] as const;
    const leftWing = [wx(-0.34, 0.11), wy(-0.34, 0.11), wz(-0.34)] as const;
    const rightWing = [wx(0.34, 0.11), wy(0.34, 0.11), wz(-0.34)] as const;
    const leftShoulder = [
      wx(-0.22, 0.14),
      wy(-0.22, 0.14),
      wz(0.08),
    ] as const;
    const rightShoulder = [
      wx(0.22, 0.14),
      wy(0.22, 0.14),
      wz(0.08),
    ] as const;
    const leftFinTop = [wx(-0.27, 0.31), wy(-0.27, 0.31), wz(-0.46)] as const;
    const rightFinTop = [wx(0.27, 0.31), wy(0.27, 0.31), wz(-0.46)] as const;
    const leftRear = [wx(-0.24, 0.06), wy(-0.24, 0.06), wz(-0.44)] as const;
    const rightRear = [wx(0.24, 0.06), wy(0.24, 0.06), wz(-0.44)] as const;

    const addBody = (
      a: readonly [number, number, number],
      b: readonly [number, number, number],
      c: readonly [number, number, number],
      r: number,
      g: number,
      bl: number,
      wire: number,
      emissive: number,
    ) => {
      pushRacerTri(
        solid,
        a[0],
        a[1],
        a[2],
        r,
        g,
        bl,
        wire,
        emissive,
        b[0],
        b[1],
        b[2],
        r,
        g,
        bl,
        wire,
        emissive,
        c[0],
        c[1],
        c[2],
        r,
        g,
        bl,
        wire,
        emissive,
      );
    };

    // Nose deck + swept sides
    addBody(nose, leftShoulder, canopyFront, hullR, hullG, hullB, 1.0, 0.35 + boost);
    addBody(nose, canopyFront, rightShoulder, hullR, hullG, hullB, 1.0, 0.35 + boost);
    // Cockpit dorsal flanks (luminous amber-gold tinted canopy)
    addBody(
      canopyFront,
      leftShoulder,
      canopyRear,
      edgeR * 0.48,
      edgeG * 0.34,
      edgeB * 0.15,
      1.0,
      0.7 + boost,
    );
    addBody(
      canopyFront,
      canopyRear,
      rightShoulder,
      edgeR * 0.48,
      edgeG * 0.34,
      edgeB * 0.15,
      1.0,
      0.7 + boost,
    );
    // Outer wing hulls
    addBody(leftShoulder, leftWing, canopyRear, hullR, hullG, hullB, 1.0, 0.4 + boost);
    addBody(rightShoulder, canopyRear, rightWing, hullR, hullG, hullB, 1.0, 0.4 + boost);
    // Rear engine deck
    addBody(canopyRear, leftWing, tailCenter, hullR, hullG, hullB, 1.0, 0.55 + boost);
    addBody(canopyRear, tailCenter, rightWing, hullR, hullG, hullB, 1.0, 0.55 + boost);
    // Twin vertical tailfins
    addBody(
      leftWing,
      leftFinTop,
      leftRear,
      edgeR * 0.65,
      edgeG * 0.42,
      edgeB * 0.12,
      1.0,
      0.85 + boost,
    );
    addBody(
      rightWing,
      rightRear,
      rightFinTop,
      edgeR * 0.65,
      edgeG * 0.42,
      edgeB * 0.12,
      1.0,
      0.85 + boost,
    );
    // Blazing rear plasma thruster core
    addBody(leftRear, tailCenter, rightRear, 1.0, 0.92, 0.65, 0.25, 1.85 + boost);

    // Ground underglow diamond directly on highway surface (Y = 0.015)
    const uAlpha = 0.42 + k.overtakeFlash * 0.38 + racer.densityWeight * 0.16;
    const uy = 0.016;
    pushRacerTri(
      glow,
      k.x,
      uy,
      k.z + 0.72,
      edgeR,
      edgeG,
      edgeB,
      uAlpha * 0.55,
      1.0,
      k.x - 0.56,
      uy,
      k.z - 0.2,
      edgeR,
      edgeG * 0.65,
      0.08,
      uAlpha * 0.22,
      0.7,
      k.x + 0.56,
      uy,
      k.z - 0.2,
      edgeR,
      edgeG * 0.65,
      0.08,
      uAlpha * 0.22,
      0.7,
    );
    pushRacerTri(
      glow,
      k.x - 0.56,
      uy,
      k.z - 0.2,
      edgeR,
      edgeG * 0.65,
      0.08,
      uAlpha * 0.22,
      0.7,
      k.x + 0.56,
      uy,
      k.z - 0.2,
      edgeR,
      edgeG * 0.65,
      0.08,
      uAlpha * 0.22,
      0.7,
      k.x,
      uy,
      k.z - 0.85,
      1.0,
      0.45,
      0.05,
      0.0,
      0.0,
    );

    // Sweeping 3D Light-Cycle Ribbon Trail curving behind the racer across the landscape
    const trailSegs = 6;
    const trailDuration = 1.85 + racer.densityWeight * 1.45 + k.overtakeFlash * 0.85;
    let prevX = k.x;
    let prevZ = k.z - 0.42;
    let prevAlpha = 0.78 + k.overtakeFlash * 0.22;
    let prevTopY = 0.25;

    for (let s = 1; s <= trailSegs; s++) {
      const frac = s / trailSegs;
      const pastT = raceSec - frac * trailDuration;
      const pk = computeRacerKinematics(racer, pastT);
      // Keep trail cleanly behind the racer's tail even at high asymptotic distances
      const segZ = Math.min(prevZ - 0.22, pk.z - 0.42);
      const segX = pk.x;
      const segAlpha = Math.pow(1 - frac, 1.55) * (0.76 + k.overtakeFlash * 0.22);
      const segTopY = 0.25 * (1 - frac * 0.72);

      const cr0 = 1.0;
      const cg0 = 0.82 - frac * 0.32;
      const cb0 = Math.max(0.06, 0.34 - frac * 0.28);

      // Vertical holographic light-wall ribbon (iconic light-cycle wake)
      pushRacerTri(
        glow,
        prevX,
        0.02,
        prevZ,
        cr0,
        cg0,
        cb0,
        prevAlpha * 0.85,
        1.1,
        prevX,
        prevTopY,
        prevZ,
        1.0,
        0.95,
        0.7,
        prevAlpha,
        1.4,
        segX,
        0.02,
        segZ,
        cr0,
        cg0 * 0.75,
        cb0,
        segAlpha * 0.75,
        0.8,
      );
      pushRacerTri(
        glow,
        segX,
        0.02,
        segZ,
        cr0,
        cg0 * 0.75,
        cb0,
        segAlpha * 0.75,
        0.8,
        prevX,
        prevTopY,
        prevZ,
        1.0,
        0.95,
        0.7,
        prevAlpha,
        1.4,
        segX,
        segTopY,
        segZ,
        cr0,
        cg0,
        cb0,
        segAlpha,
        1.0,
      );

      // Ground skid-glow strip hugging the synthwave road
      const halfW0 = 0.24 * (1 - (s - 1) / (trailSegs * 1.35));
      const halfW1 = 0.24 * (1 - s / (trailSegs * 1.35));
      pushRacerTri(
        glow,
        prevX - halfW0,
        0.018,
        prevZ,
        cr0,
        cg0 * 0.75,
        0.1,
        prevAlpha * 0.42,
        0.8,
        prevX + halfW0,
        0.018,
        prevZ,
        cr0,
        cg0 * 0.75,
        0.1,
        prevAlpha * 0.42,
        0.8,
        segX - halfW1,
        0.018,
        segZ,
        1.0,
        0.42,
        0.06,
        segAlpha * 0.35,
        0.5,
      );
      pushRacerTri(
        glow,
        segX - halfW1,
        0.018,
        segZ,
        1.0,
        0.42,
        0.06,
        segAlpha * 0.35,
        0.5,
        prevX + halfW0,
        0.018,
        prevZ,
        cr0,
        cg0 * 0.75,
        0.1,
        prevAlpha * 0.42,
        0.8,
        segX + halfW1,
        0.018,
        segZ,
        1.0,
        0.42,
        0.06,
        segAlpha * 0.35,
        0.5,
      );

      prevX = segX;
      prevZ = segZ;
      prevAlpha = segAlpha;
      prevTopY = segTopY;
    }

    // Overtake slipstream pulse right when the racer blasts past Z_PLAYER
    if (k.overtakeFlash > 0.05) {
      const expand = (1 - k.overtakeFlash) * 1.45;
      const ringAlpha = k.overtakeFlash * 0.55;
      const rx = k.x;
      const rz = Z_PLAYER + 0.1;
      pushRacerTri(
        glow,
        rx,
        0.025,
        rz + 0.55 + expand * 0.4,
        1.0,
        0.92,
        0.55,
        ringAlpha,
        1.5,
        rx - (0.45 + expand),
        0.025,
        rz - 0.35,
        1.0,
        0.55,
        0.1,
        0.0,
        0.6,
        rx + (0.45 + expand),
        0.025,
        rz - 0.35,
        1.0,
        0.55,
        0.1,
        0.0,
        0.6,
      );
    }
  }

  return {
    solid: new Float32Array(solid),
    solidCount: solid.length / RACER_VERTEX_FLOATS,
    glow: new Float32Array(glow),
    glowCount: glow.length / RACER_VERTEX_FLOATS,
    imminentOvertake,
    leftAlert,
    rightAlert,
  };
}
