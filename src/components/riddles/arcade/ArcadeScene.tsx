import { useEffect, useRef, type RefObject } from "react";
import moduleUrl from "./arcade.wasm?url&no-inline";
import landscape from "./landscape.frag?raw";
import ridgeVertex from "./ridge.vert?raw";
import ridgeFragment from "./ridge.frag?raw";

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

const fullscreen = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1, gl_VertexID == 2);
  gl_Position = vec4(corner * 4. - 1., 0., 1.);
}`;

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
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
  };
}

function startScene(
  canvas: HTMLCanvasElement,
  cabinet: HTMLElement,
  wasm: Arcade,
) {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
  });
  if (!context) return;
  const gl = context;
  const background = program(gl, fullscreen, landscape);
  const terrain = program(gl, ridgeVertex, ridgeFragment);
  const meshes = [58, 46].map((columns) => {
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
  const position = gl.getAttribLocation(terrain.pipeline, "vertex");
  const ptr = wasm.blood_alloc(16, 16) >>> 0;
  const motion = new Float32Array(wasm.memory.buffer, ptr, 4);
  motion.fill(0);
  let frame = 0;
  let painted = false;
  let previous = 0;
  let target = 0;
  let impulse = 0;
  let scale = 1;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bounds = new Float32Array(4);

  function bind(pass: ReturnType<typeof program>) {
    gl.useProgram(pass.pipeline);
    gl.uniform4fv(pass.motion, motion);
    gl.uniform2f(pass.resolution, canvas.width, canvas.height);
    gl.uniform1f(pass.horizon, 0.425);
  }

  function draw(now: number) {
    frame = 0;
    if (!reduced.matches) {
      wasm.arcade_step(
        ptr,
        4,
        previous ? (now - previous) / 1000 : 0,
        target,
        impulse,
      );
      previous = now;
      impulse = 0;
    }
    bind(background);
    gl.uniform4fv(background.panel, bounds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bind(terrain);
    gl.enableVertexAttribArray(position);
    meshes.forEach(({ buffer, count }, index) => {
      gl.uniform1f(terrain.layer, 1 - index);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    });
    gl.disableVertexAttribArray(position);
    if (!painted) {
      canvas.setAttribute("data-ready", "");
      painted = true;
    }
    if (!reduced.matches && !document.hidden)
      frame = requestAnimationFrame(draw);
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

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    reduced.removeEventListener("change", sync);
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("scroll", placeCabinet);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerdown", pulse);
    gl.deleteProgram(background.pipeline);
    gl.deleteProgram(terrain.pipeline);
    meshes.forEach(({ buffer }) => gl.deleteBuffer(buffer));
    wasm.blood_free(ptr, 16);
  };
}

export function ArcadeScene({
  cabinet,
}: {
  cabinet: RefObject<HTMLDivElement | null>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const controller = new AbortController();
    let stop: (() => void) | undefined;
    async function load() {
      const response = await fetch(moduleUrl, { signal: controller.signal });
      if (!response.ok) throw new Error("Arcade Wasm failed to load");
      const { instance } = await WebAssembly.instantiate(
        await response.arrayBuffer(),
      );
      if (!canvas.current || !cabinet.current || controller.signal.aborted)
        return;
      const wasm = instance.exports as Arcade;
      wasm.__wasm_call_ctors?.();
      stop = startScene(canvas.current, cabinet.current, wasm);
    }
    function start() {
      void load().catch((error) => {
        if (!controller.signal.aborted)
          console.warn("Arcade renderer unavailable", error);
      });
    }
    function onContextLost(event: Event) {
      event.preventDefault();
      surface?.removeAttribute("data-ready");
      stop?.();
      stop = undefined;
    }
    surface.addEventListener("webglcontextlost", onContextLost);
    surface.addEventListener("webglcontextrestored", start);
    start();
    return () => {
      controller.abort();
      surface.removeEventListener("webglcontextlost", onContextLost);
      surface.removeEventListener("webglcontextrestored", start);
      stop?.();
    };
  }, [cabinet]);
  return <canvas ref={canvas} className="rc-scene" aria-hidden="true" />;
}
