import { useEffect, useRef } from "react";
import dotsUrl from "./dots.wasm?url&no-inline";
import "./style.css";

const dotCount = 30;

type DotExports = {
  memory: WebAssembly.Memory;
  blood_alloc: (bytes: number, alignment: number) => number;
  blood_free: (ptr: number, bytes: number) => void;
  __wasm_call_ctors?: () => void;
  dots_stride: () => number;
  dots_init: (ptr: number, count: number, seed: number) => void;
  dots_step: (
    ptr: number,
    count: number,
    width: number,
    height: number,
    elapsed: number,
    scrollDelta: number,
    destination: number,
    pointerX: number,
    pointerY: number,
    pressure: number,
  ) => number;
};

export default function FlyingSquares() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let request: AbortController | undefined;
    let stop: (() => void) | undefined;

    function syncMotionPreference() {
      request?.abort();
      stop?.();
      stop = undefined;
      if (reducedMotion.matches) return;

      const controller = new AbortController();
      request = controller;
      void loadAnimation(controller.signal)
        .then((exports) => {
          if (!controller.signal.aborted) stop = animate(canvas!, exports);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn(
              "Could not load the Blood background animation.",
              error,
            );
          }
        });
    }

    reducedMotion.addEventListener("change", syncMotionPreference);
    syncMotionPreference();
    return () => {
      reducedMotion.removeEventListener("change", syncMotionPreference);
      request?.abort();
      stop?.();
    };
  }, []);

  return <canvas className="flying-dots" aria-hidden="true" ref={canvasRef} />;
}

async function loadAnimation(signal: AbortSignal) {
  const response = await fetch(dotsUrl, { signal });
  if (!response.ok) throw new Error(`Wasm request returned ${response.status}`);
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
  );
  return instance.exports as WebAssembly.Exports & DotExports;
}

function animate(canvas: HTMLCanvasElement, exports: DotExports) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ctx = context;

  exports.__wasm_call_ctors?.();
  const stride = exports.dots_stride();
  const bytes = dotCount * stride * Float32Array.BYTES_PER_ELEMENT;
  const ptr = exports.blood_alloc(bytes, 16) >>> 0;
  if (!ptr) throw new Error("Could not allocate particle state");
  exports.dots_init(ptr, dotCount, Math.floor(Math.random() * 2 ** 32));
  const dots = new Float32Array(exports.memory.buffer, ptr, dotCount * stride);

  let width = 0;
  let height = 0;
  let color = "";
  let previousTimestamp: number | undefined;
  let previousScroll = window.scrollY;
  let scrollDelta = 0;
  let destination = 0;
  let pointer:
    { x: number; y: number; hover: boolean; pulseUntil: number } | undefined;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio, 2);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function readTheme() {
    color = getComputedStyle(document.documentElement)
      .getPropertyValue("--text")
      .trim();
  }

  function onScroll() {
    const available =
      document.documentElement.scrollHeight - window.innerHeight;
    if (available > 0)
      scrollDelta += (previousScroll - window.scrollY) / available;
    previousScroll = window.scrollY;
  }

  function onPointerMove(event: PointerEvent) {
    if (!event.isPrimary) return;
    const touch = event.pointerType === "touch";
    pointer = {
      x: event.clientX,
      y: event.clientY,
      hover: !touch,
      pulseUntil: touch ? performance.now() + 360 : (pointer?.pulseUntil ?? 0),
    };
  }

  function onPointerDown(event: PointerEvent) {
    if (!event.isPrimary) return;
    pointer = {
      x: event.clientX,
      y: event.clientY,
      hover: event.pointerType !== "touch",
      pulseUntil: performance.now() + 420,
    };
  }

  function clearPointer() {
    pointer = undefined;
  }

  function onPointerOut(event: PointerEvent) {
    if (event.relatedTarget === null && event.pointerType !== "touch")
      clearPointer();
  }

  function draw(timestamp: number) {
    const elapsed = (timestamp - (previousTimestamp ?? timestamp)) / 1000;
    previousTimestamp = timestamp;
    const pressure =
      pointer && timestamp < pointer.pulseUntil ? 1 : pointer?.hover ? 0.55 : 0;
    destination = exports.dots_step(
      ptr,
      dotCount,
      width,
      height,
      elapsed,
      scrollDelta,
      destination,
      pointer?.x ?? 0,
      pointer?.y ?? 0,
      pressure,
    );
    scrollDelta = 0;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = color;
    for (let i = 0; i < dotCount * stride; i += stride) {
      const x = dots[i];
      const y = dots[i + 1];
      const radiusX = dots[i + 2];
      const radiusY = dots[i + 3];
      ctx.globalAlpha = dots[i + 4];
      if (radiusX <= 0 || radiusY <= 0) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    frame = requestAnimationFrame(draw);
  }

  const theme = new MutationObserver(readTheme);
  theme.observe(document.documentElement, { attributeFilter: ["class"] });
  resize();
  readTheme();
  let frame = requestAnimationFrame(draw);
  window.addEventListener("resize", resize);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerout", onPointerOut);
  window.addEventListener("pointercancel", clearPointer);
  window.addEventListener("blur", clearPointer);

  return () => {
    cancelAnimationFrame(frame);
    theme.disconnect();
    window.removeEventListener("resize", resize);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerout", onPointerOut);
    window.removeEventListener("pointercancel", clearPointer);
    window.removeEventListener("blur", clearPointer);
    ctx.clearRect(0, 0, width, height);
    exports.blood_free(ptr, bytes);
  };
}
