import { useEffect, useRef, type RefObject } from "react";
import type { TimelineDistributionData } from "~/utils/riddles/timeline";
import moduleUrl from "./arcade.wasm?url&no-inline";
import landscape from "./landscape.frag?raw";
import peaksFragment from "./peaks.frag?raw";
import peaksVertex from "./peaks.vert?raw";
import racersFragment from "./racers.frag?raw";
import racersVertex from "./racers.vert?raw";
import ridgeFragment from "./ridge.frag?raw";
import ridgeVertex from "./ridge.vert?raw";
import {
  buildPeakTerrainMesh,
  buildRacerFrameGeometry,
  PEAK_VERTEX_FLOATS,
  RACER_VERTEX_FLOATS,
  SCENE_HORIZON,
  type PeakTerrainGeometry,
} from "./sceneGeometry";

type Arcade = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  blood_alloc: (bytes: number, align: number) => number;
  blood_free: (pointer: number, bytes: number) => void;
  __wasm_call_ctors?: () => void;
  arcade_mesh: (
    pointer: number,
    length: number,
    columns: number,
    rows: number,
  ) => void;
  arcade_step: (
    pointer: number,
    length: number,
    dt: number,
    target: number,
    pulse: number,
  ) => void;
};

export interface ArcadeSceneProps {
  cabinet: RefObject<HTMLDivElement | null>;
  cockpitRoot: RefObject<HTMLElement | null>;
  timelineData: TimelineDistributionData | null;
  attemptStartedAt: number;
  solvedElapsedMs: number | null;
  isPaused: boolean;
  highlightedPeakSec: number | null;
  pulseSignal: number;
}

interface LiveSceneState {
  timelineData: TimelineDistributionData | null;
  attemptStartedAt: number;
  solvedElapsedMs: number | null;
  isPaused: boolean;
  highlightedPeakSec: number | null;
}

interface SceneController {
  uploadTerrain: (data: TimelineDistributionData | null) => void;
  triggerPulse: () => void;
  requestRedraw: () => void;
  stop: () => void;
}

const fullscreen = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1, gl_VertexID == 2);
  gl_Position = vec4(corner * 4. - 1., 0., 1.);
}`;

function createProgram(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
) {
  const pipeline = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGL shader allocation failed");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(pipeline, shader);
    gl.deleteShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(
        gl.getShaderInfoLog(shader) ?? "Shader compilation failed",
      );
    }
  }
  gl.linkProgram(pipeline);
  if (!gl.getProgramParameter(pipeline, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(pipeline) ?? "Shader link failed");
  }
  const uniform = (name: string) => gl.getUniformLocation(pipeline, name);
  return {
    pipeline,
    motion: uniform("motion"),
    resolution: uniform("resolution"),
    horizon: uniform("horizon"),
    layer: uniform("layer"),
    panel: uniform("panel"),
    race: uniform("race"),
    highlightSec: uniform("highlightSec"),
    additivePass: uniform("additivePass"),
  };
}

function startScene(
  canvas: HTMLCanvasElement,
  cabinet: HTMLElement,
  cockpitRoot: HTMLElement | null,
  wasm: Arcade,
  stateRef: RefObject<LiveSceneState>,
): SceneController | undefined {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    depth: true,
  });
  if (!context) return;
  const gl = context;

  const background = createProgram(gl, fullscreen, landscape);
  const distantRidges = createProgram(gl, ridgeVertex, ridgeFragment);
  const peaksProgram = createProgram(gl, peaksVertex, peaksFragment);
  const racersProgram = createProgram(gl, racersVertex, racersFragment);

  // Distant Blood Wasm mountain silhouettes along the horizon
  const ridgeMeshes = [58, 46].map((columns) => {
    const rows = 7;
    const count = columns * rows * 6;
    const bytes = count * 3 * Float32Array.BYTES_PER_ELEMENT;
    const ptr = wasm.blood_alloc(bytes, 16) >>> 0;
    wasm.arcade_mesh(ptr, count, columns, rows);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array(wasm.memory.buffer, ptr, count * 3),
      gl.STATIC_DRAW,
    );
    wasm.blood_free(ptr, bytes);
    return { buffer, count };
  });

  // Dynamic GPU buffers for 3D level stat peaks and 3D overtaking solve racers
  const peaksBuffer = gl.createBuffer();
  const racerSolidBuffer = gl.createBuffer();
  const racerGlowBuffer = gl.createBuffer();

  let terrainGeom: PeakTerrainGeometry = buildPeakTerrainMesh(
    stateRef.current.timelineData,
  );
  let lastTerrainSig = "";

  function terrainSignature(data: TimelineDistributionData | null): string {
    if (!data) return "empty";
    const lastId =
      data.items.length > 0 ? data.items[data.items.length - 1].id : "";
    return `${data.maxSec}:${data.items.length}:${data.peaks.length}:${lastId}`;
  }

  function uploadTerrain(data: TimelineDistributionData | null) {
    const sig = terrainSignature(data);
    if (sig === lastTerrainSig) return;
    lastTerrainSig = sig;
    terrainGeom = buildPeakTerrainMesh(data);
    gl.bindBuffer(gl.ARRAY_BUFFER, peaksBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, terrainGeom.vertices, gl.STATIC_DRAW);
  }

  uploadTerrain(stateRef.current.timelineData);

  const ridgePosLoc = gl.getAttribLocation(distantRidges.pipeline, "vertex");
  const peakPosLoc = gl.getAttribLocation(peaksProgram.pipeline, "a_pos");
  const peakMetaLoc = gl.getAttribLocation(peaksProgram.pipeline, "a_meta");
  const racerPosLoc = gl.getAttribLocation(
    racersProgram.pipeline,
    "a_worldPos",
  );
  const racerColorLoc = gl.getAttribLocation(racersProgram.pipeline, "a_color");
  const racerEffectLoc = gl.getAttribLocation(
    racersProgram.pipeline,
    "a_effect",
  );

  const ptr = wasm.blood_alloc(16, 16) >>> 0;
  const motion = new Float32Array(wasm.memory.buffer, ptr, 4);
  motion.fill(0);

  let frame = 0;
  let painted = false;
  let previous = 0;
  let target = 0;
  let impulse = 0;
  let scale = 1;
  let smoothedRaceSec = 0;
  let smoothedImminent = 0;
  let smoothedLeftAlert = 0;
  let smoothedRightAlert = 0;
  let lastSteerProp = "";
  let lastLeftProp = "";
  let lastRightProp = "";
  let lastBoostProp = "";

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bounds = new Float32Array(4);
  const raceUniform = new Float32Array(4);

  function bindCommon(pass: ReturnType<typeof createProgram>) {
    gl.useProgram(pass.pipeline);
    gl.uniform4fv(pass.motion, motion);
    gl.uniform2f(pass.resolution, canvas.width, canvas.height);
    gl.uniform1f(pass.horizon, SCENE_HORIZON);
  }

  function computeTargetRaceSec(live: LiveSceneState): number {
    if (live.solvedElapsedMs !== null) {
      return Math.max(0, live.solvedElapsedMs / 1000);
    }
    if (live.isPaused) {
      return smoothedRaceSec;
    }
    return Math.max(0, (Date.now() - live.attemptStartedAt) / 1000);
  }

  function draw(now: number) {
    frame = 0;
    const dt = previous ? Math.min(0.08, (now - previous) / 1000) : 0;
    if (!reduced.matches) {
      wasm.arcade_step(ptr, 4, dt, target, impulse);
      previous = now;
      impulse = 0;
    }

    const live = stateRef.current;
    const targetRaceSec = computeTargetRaceSec(live);
    if (
      reduced.matches ||
      dt === 0 ||
      Math.abs(targetRaceSec - smoothedRaceSec) > 3.5
    ) {
      smoothedRaceSec = targetRaceSec;
    } else {
      smoothedRaceSec += (targetRaceSec - smoothedRaceSec) * Math.min(1, dt * 14);
    }

    const isSolved = live.solvedElapsedMs !== null;
    const racers = live.timelineData?.solveRacers ?? [];
    const racerFrame = buildRacerFrameGeometry(
      racers,
      smoothedRaceSec,
      isSolved,
      motion[3],
    );

    if (reduced.matches || dt === 0) {
      smoothedImminent = racerFrame.imminentOvertake;
      smoothedLeftAlert = racerFrame.leftAlert;
      smoothedRightAlert = racerFrame.rightAlert;
    } else {
      const kSmooth = Math.min(1, dt * 6);
      smoothedImminent += (racerFrame.imminentOvertake - smoothedImminent) * kSmooth;
      smoothedLeftAlert += (racerFrame.leftAlert - smoothedLeftAlert) * kSmooth;
      smoothedRightAlert += (racerFrame.rightAlert - smoothedRightAlert) * kSmooth;
    }

    if (cockpitRoot) {
      const steerVal = reduced.matches ? "0" : motion[1].toFixed(3);
      const leftVal = (isSolved ? 0 : smoothedLeftAlert).toFixed(2);
      const rightVal = (isSolved ? 0 : smoothedRightAlert).toFixed(2);
      const boostVal = (reduced.matches ? 0 : motion[2]).toFixed(2);
      if (steerVal !== lastSteerProp) {
        cockpitRoot.style.setProperty("--cockpit-steer", steerVal);
        lastSteerProp = steerVal;
      }
      if (leftVal !== lastLeftProp) {
        cockpitRoot.style.setProperty("--cockpit-left-alert", leftVal);
        lastLeftProp = leftVal;
      }
      if (rightVal !== lastRightProp) {
        cockpitRoot.style.setProperty("--cockpit-right-alert", rightVal);
        lastRightProp = rightVal;
      }
      if (boostVal !== lastBoostProp) {
        cockpitRoot.style.setProperty("--cockpit-boost", boostVal);
        lastBoostProp = boostVal;
      }
    }

    raceUniform[0] = smoothedRaceSec;
    raceUniform[1] = live.timelineData ? terrainGeom.zPerSec : 0;
    raceUniform[2] = isSolved ? 0 : smoothedImminent;
    raceUniform[3] = isSolved ? 1 : 0;

    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // Pass 1: Sky + synthwave road grid locked to race timeline
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    bindCommon(background);
    gl.uniform4fv(background.panel, bounds);
    gl.uniform4fv(background.race, raceUniform);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: Distant Blood Wasm mountain silhouettes along the horizon
    bindCommon(distantRidges);
    gl.enableVertexAttribArray(ridgePosLoc);
    ridgeMeshes.forEach(({ buffer, count }, index) => {
      gl.uniform1f(distantRidges.layer, 1 - index);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.vertexAttribPointer(ridgePosLoc, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    });
    gl.disableVertexAttribArray(ridgePosLoc);

    // Pass 3: 3D Level Stat Peaks (Guess cyan + Oracle magenta mountains & peak beacons)
    if (terrainGeom.terrainVertexCount > 0 || terrainGeom.overlayVertexCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      bindCommon(peaksProgram);
      gl.uniform4fv(peaksProgram.race, raceUniform);
      gl.uniform1f(
        peaksProgram.highlightSec,
        live.highlightedPeakSec !== null ? live.highlightedPeakSec : -1,
      );

      const stride = PEAK_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT;
      gl.bindBuffer(gl.ARRAY_BUFFER, peaksBuffer);
      gl.enableVertexAttribArray(peakPosLoc);
      gl.vertexAttribPointer(peakPosLoc, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(peakMetaLoc);
      gl.vertexAttribPointer(
        peakMetaLoc,
        3,
        gl.FLOAT,
        false,
        stride,
        3 * Float32Array.BYTES_PER_ELEMENT,
      );

      // 3a. Solid crystalline terrain facets (write depth)
      if (terrainGeom.terrainVertexCount > 0) {
        gl.depthMask(true);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLES, 0, terrainGeom.terrainVertexCount);
      }

      // 3b. Luminous cross-road peak threshold strips & summit diamond beacons (additive)
      if (terrainGeom.overlayVertexCount > 0) {
        gl.depthMask(false);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.drawArrays(
          gl.TRIANGLES,
          terrainGeom.terrainVertexCount,
          terrainGeom.overlayVertexCount,
        );
      }

      gl.disableVertexAttribArray(peakPosLoc);
      gl.disableVertexAttribArray(peakMetaLoc);
    }

    // Pass 4: 3D Overtaking Solve Racers + Light-Cycle Trails + Player Pace Chevron
    if (racerFrame.solidCount > 0 || racerFrame.glowCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      bindCommon(racersProgram);

      const stride = RACER_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT;
      gl.enableVertexAttribArray(racerPosLoc);
      gl.enableVertexAttribArray(racerColorLoc);
      gl.enableVertexAttribArray(racerEffectLoc);

      const bindRacerAttrs = () => {
        gl.vertexAttribPointer(racerPosLoc, 3, gl.FLOAT, false, stride, 0);
        gl.vertexAttribPointer(
          racerColorLoc,
          3,
          gl.FLOAT,
          false,
          stride,
          3 * Float32Array.BYTES_PER_ELEMENT,
        );
        gl.vertexAttribPointer(
          racerEffectLoc,
          2,
          gl.FLOAT,
          false,
          stride,
          6 * Float32Array.BYTES_PER_ELEMENT,
        );
      };

      // 4a. Solid 3D racer chassis hulls
      if (racerFrame.solidCount > 0) {
        gl.depthMask(true);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(racersProgram.additivePass, 0.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, racerSolidBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, racerFrame.solid, gl.DYNAMIC_DRAW);
        bindRacerAttrs();
        gl.drawArrays(gl.TRIANGLES, 0, racerFrame.solidCount);
      }

      // 4b. Additive glowing light-ribbons, ground underglows, overtake shockwaves & player chevron
      if (racerFrame.glowCount > 0) {
        gl.depthMask(false);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.uniform1f(racersProgram.additivePass, 1.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, racerGlowBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, racerFrame.glow, gl.DYNAMIC_DRAW);
        bindRacerAttrs();
        gl.drawArrays(gl.TRIANGLES, 0, racerFrame.glowCount);
      }

      gl.disableVertexAttribArray(racerPosLoc);
      gl.disableVertexAttribArray(racerColorLoc);
      gl.disableVertexAttribArray(racerEffectLoc);
    }

    gl.depthMask(true);

    if (!painted) {
      canvas.setAttribute("data-ready", "");
      painted = true;
    }
    if (!reduced.matches && !document.hidden) {
      frame = requestAnimationFrame(draw);
    }
  }

  function sync() {
    cancelAnimationFrame(frame);
    previous = 0;
    if (!document.hidden) frame = requestAnimationFrame(draw);
  }

  function placeCabinet() {
    const box = cabinet.getBoundingClientRect();
    bounds[0] = (box.x + box.width / 2) * scale;
    bounds[1] = canvas.height - (box.y + box.height / 2) * scale;
    bounds[2] = box.width * scale;
    bounds[3] = box.height * scale;
    if (!frame) sync();
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    scale = Math.min(
      devicePixelRatio,
      1.5,
      Math.sqrt(2_000_000 / Math.max(1, width * height)),
    );
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, canvas.width, canvas.height);
    placeCabinet();
  }

  function move(event: PointerEvent) {
    target = event.clientX / window.innerWidth - 0.5;
  }
  function pulse() {
    impulse = 1;
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  observer.observe(cabinet);
  window.addEventListener("scroll", placeCabinet, { passive: true });
  window.addEventListener("pointermove", move, { passive: true });
  window.addEventListener("pointerdown", pulse, { passive: true });
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  resize();

  return {
    uploadTerrain(data) {
      uploadTerrain(data);
      if (!frame) sync();
    },
    triggerPulse() {
      impulse = 1;
      if (!frame) sync();
    },
    requestRedraw() {
      if (!frame) sync();
    },
    stop() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("scroll", placeCabinet);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", pulse);
      gl.deleteProgram(background.pipeline);
      gl.deleteProgram(distantRidges.pipeline);
      gl.deleteProgram(peaksProgram.pipeline);
      gl.deleteProgram(racersProgram.pipeline);
      ridgeMeshes.forEach(({ buffer }) => gl.deleteBuffer(buffer));
      gl.deleteBuffer(peaksBuffer);
      gl.deleteBuffer(racerSolidBuffer);
      gl.deleteBuffer(racerGlowBuffer);
      wasm.blood_free(ptr, 16);
    },
  };
}

export function ArcadeScene({
  cabinet,
  cockpitRoot,
  timelineData,
  attemptStartedAt,
  solvedElapsedMs,
  isPaused,
  highlightedPeakSec,
  pulseSignal,
}: ArcadeSceneProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<SceneController | null>(null);
  const stateRef = useRef<LiveSceneState>({
    timelineData,
    attemptStartedAt,
    solvedElapsedMs,
    isPaused,
    highlightedPeakSec,
  });

  stateRef.current = {
    timelineData,
    attemptStartedAt,
    solvedElapsedMs,
    isPaused,
    highlightedPeakSec,
  };

  useEffect(() => {
    controllerRef.current?.uploadTerrain(timelineData);
  }, [timelineData]);

  useEffect(() => {
    if (pulseSignal > 0) {
      controllerRef.current?.triggerPulse();
    }
  }, [pulseSignal]);

  useEffect(() => {
    controllerRef.current?.requestRedraw();
  }, [highlightedPeakSec, solvedElapsedMs, isPaused, attemptStartedAt]);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const abortController = new AbortController();
    let activeController: SceneController | undefined;

    async function load() {
      const response = await fetch(moduleUrl, {
        signal: abortController.signal,
      });
      if (!response.ok) throw new Error("Arcade Wasm failed to load");
      const { instance } = await WebAssembly.instantiate(
        await response.arrayBuffer(),
      );
      if (!canvas.current || !cabinet.current || abortController.signal.aborted)
        return;
      const wasm = instance.exports as Arcade;
      wasm.__wasm_call_ctors?.();
      activeController = startScene(
        canvas.current,
        cabinet.current,
        cockpitRoot.current,
        wasm,
        stateRef,
      );
      controllerRef.current = activeController ?? null;
    }

    function start() {
      void load().catch((error) => {
        if (!abortController.signal.aborted)
          console.warn("Arcade renderer unavailable", error);
      });
    }

    function onContextLost(event: Event) {
      event.preventDefault();
      surface?.removeAttribute("data-ready");
      activeController?.stop();
      activeController = undefined;
      controllerRef.current = null;
    }

    surface.addEventListener("webglcontextlost", onContextLost);
    surface.addEventListener("webglcontextrestored", start);
    start();

    return () => {
      abortController.abort();
      surface.removeEventListener("webglcontextlost", onContextLost);
      surface.removeEventListener("webglcontextrestored", start);
      activeController?.stop();
      controllerRef.current = null;
    };
  }, [cabinet, cockpitRoot]);

  return <canvas ref={canvas} className="rc-scene" aria-hidden="true" />;
}
