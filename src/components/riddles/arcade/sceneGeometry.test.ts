import { describe, expect, it } from "vitest";
import type { ChamberEvent } from "../../../utils/riddles/schemas";
import { buildTimelineDistribution } from "../../../utils/riddles/timeline";
import {
  buildPeakTerrainMesh,
  buildRacerFrameGeometry,
  computeRacerKinematics,
  PEAK_VERTEX_FLOATS,
  RACER_VERTEX_FLOATS,
  Z_PLAYER,
} from "./sceneGeometry";

const SAMPLE_EVENTS: ChamberEvent[] = [
  {
    seq: 1,
    kind: "guess_wrong",
    actorHandle: "Echo #01",
    body: "reflection",
    elapsedMs: 8000,
    createdAt: 1,
  },
  {
    seq: 2,
    kind: "guess_wrong",
    actorHandle: "Echo #02",
    body: "ghost",
    elapsedMs: 10500,
    createdAt: 2,
  },
  {
    seq: 3,
    kind: "hint_q",
    actorHandle: "Echo #02",
    body: "Does it fade in darkness?",
    elapsedMs: 24500,
    createdAt: 3,
  },
  {
    seq: 4,
    kind: "hint_a",
    actorHandle: "Oracle",
    body: "Yes, it depends on brightness.",
    elapsedMs: 24500,
    createdAt: 4,
  },
  {
    seq: 5,
    kind: "solved",
    actorHandle: "Echo #01",
    body: "cracked the riddle in 2 attempts.",
    elapsedMs: 31200,
    createdAt: 5,
  },
  {
    seq: 6,
    kind: "solved",
    actorHandle: "Echo #02",
    body: "cracked the riddle in 3 attempts.",
    elapsedMs: 36900,
    createdAt: 6,
  },
  {
    seq: 7,
    kind: "solved",
    actorHandle: "Echo #03",
    body: "cracked the riddle in 4 attempts.",
    elapsedMs: 53600,
    createdAt: 7,
  },
];

describe("3D arcade peak & solve racer geometry", () => {
  it("extracts solve racers and race pace metrics from timeline events", () => {
    const early = buildTimelineDistribution(SAMPLE_EVENTS, "You", 15_000);
    expect(early.solveRacers).toHaveLength(3);
    expect(early.comparison.overtakenCount).toBe(0);
    expect(early.comparison.nextRacerInSec).toBeCloseTo(16.2, 1);

    const mid = buildTimelineDistribution(SAMPLE_EVENTS, "You", 35_000);
    expect(mid.comparison.overtakenCount).toBe(1);
    expect(mid.comparison.nextRacerInSec).toBeCloseTo(1.9, 1);

    // Passing lanes alternate left and right of center
    expect(early.solveRacers[0].lane * early.solveRacers[1].lane).toBeLessThan(
      0,
    );
  });

  it("caps racer count for dense solve distributions while preserving spread", () => {
    const manySolves: ChamberEvent[] = Array.from({ length: 60 }, (_, i) => ({
      seq: i + 1,
      kind: "solved",
      actorHandle: `Player #${i + 1}`,
      body: "solved",
      elapsedMs: 10_000 + i * 1_500,
      createdAt: i + 1,
    }));
    const data = buildTimelineDistribution(manySolves, "You", 20_000);
    expect(data.solveRacers.length).toBeLessThanOrEqual(28);
    expect(data.solveRacers[0].solveSec).toBeCloseTo(10, 1);
    expect(
      data.solveRacers[data.solveRacers.length - 1].solveSec,
    ).toBeCloseTo(98.5, 1);
  });

  it("builds finite 3D peak terrain with raised stat peaks and overlays", () => {
    const data = buildTimelineDistribution(SAMPLE_EVENTS, "You", 10_000);
    const geom = buildPeakTerrainMesh(data);

    expect(geom.terrainVertexCount).toBeGreaterThan(0);
    expect(geom.terrainVertexCount % 3).toBe(0);
    expect(geom.overlayVertexCount).toBeGreaterThan(0);
    expect(geom.overlayVertexCount % 3).toBe(0);
    expect(geom.vertices.length).toBe(
      (geom.terrainVertexCount + geom.overlayVertexCount) * PEAK_VERTEX_FLOATS,
    );

    let maxY = 0;
    for (let i = 0; i < geom.vertices.length; i += PEAK_VERTEX_FLOATS) {
      for (let k = 0; k < PEAK_VERTEX_FLOATS; k++) {
        expect(Number.isFinite(geom.vertices[i + k])).toBe(true);
      }
      if (geom.vertices[i + 5] === 0 && geom.vertices[i + 1] > maxY) {
        maxY = geom.vertices[i + 1];
      }
    }
    // Stat peaks should rise well above ambient foothills
    expect(maxY).toBeGreaterThan(2.5);
  });

  it("handles null timeline gracefully with ambient foothills", () => {
    const geom = buildPeakTerrainMesh(null);
    expect(geom.terrainVertexCount).toBeGreaterThan(0);
    expect(geom.overlayVertexCount).toBe(0);
  });

  it("overtakes smoothly across Z_PLAYER with continuous velocity at delta=0", () => {
    const data = buildTimelineDistribution(SAMPLE_EVENTS, "You", 0);
    const racer = data.solveRacers[0];

    const before = computeRacerKinematics(racer, racer.solveSec - 4);
    const justBefore = computeRacerKinematics(racer, racer.solveSec - 0.001);
    const atPass = computeRacerKinematics(racer, racer.solveSec);
    const justAfter = computeRacerKinematics(racer, racer.solveSec + 0.001);
    const after = computeRacerKinematics(racer, racer.solveSec + 6);

    expect(before.z).toBeLessThan(Z_PLAYER);
    expect(atPass.z).toBeCloseTo(Z_PLAYER, 5);
    expect(after.z).toBeGreaterThan(Z_PLAYER);
    expect(atPass.overtakeFlash).toBeCloseTo(1, 5);

    const slopeBefore = (atPass.z - justBefore.z) / 0.001;
    const slopeAfter = (justAfter.z - atPass.z) / 0.001;
    expect(slopeBefore).toBeCloseTo(slopeAfter, 2);
  });

  it("emits finite 3D racer hulls, light trails, and urgency near overtake", () => {
    const data = buildTimelineDistribution(SAMPLE_EVENTS, "You", 30_000);
    const frame = buildRacerFrameGeometry(data.solveRacers, 30.0, false, 12.0);

    expect(frame.solidCount).toBeGreaterThan(0);
    expect(frame.solidCount % 3).toBe(0);
    expect(frame.glowCount).toBeGreaterThan(0);
    expect(frame.glowCount % 3).toBe(0);
    expect(frame.solid.length).toBe(frame.solidCount * RACER_VERTEX_FLOATS);
    expect(frame.glow.length).toBe(frame.glowCount * RACER_VERTEX_FLOATS);
    expect(frame.imminentOvertake).toBeGreaterThan(0.7);
    // First racer is on the left passing lane, so left cockpit alert should fire
    expect(frame.leftAlert).toBeGreaterThan(0.7);
    expect(frame.rightAlert).toBeLessThan(frame.leftAlert);

    for (let i = 0; i < frame.solid.length; i++) {
      expect(Number.isFinite(frame.solid[i])).toBe(true);
    }
    for (let i = 0; i < frame.glow.length; i++) {
      expect(Number.isFinite(frame.glow[i])).toBe(true);
    }
  });
});
