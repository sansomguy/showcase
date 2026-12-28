import { useEffect, useRef } from "react";
import dotsUrl from "./dots.wasm?url&no-inline";
import "./style.css";

const dotCount = 30;
const dotRadius = 5;
const dotBox = {
  width: dotRadius * 2,
  height: dotRadius * 2,
  left: -dotRadius,
  top: -dotRadius,
};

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
  const dotsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = dotsRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let request: AbortController | undefined;
    let stop: (() => void) | undefined;

    const syncMotionPreference = () => {
      request?.abort();
      stop?.();
      stop = undefined;
      if (reducedMotion.matches) return;

      const controller = new AbortController();
      request = controller;
      void loadAnimation(controller.signal)
        .then((exports) => {
          if (!controller.signal.aborted) stop = animate(container, exports);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn(
              "Could not load the Blood background animation.",
              error,
            );
          }
        });
    };

    reducedMotion.addEventListener("change", syncMotionPreference);
    syncMotionPreference();
    return () => {
      reducedMotion.removeEventListener("change", syncMotionPreference);
      request?.abort();
      stop?.();
    };
  }, []);

  return (
    <div className="flying-dots" aria-hidden="true" ref={dotsRef}>
      {Array.from({ length: dotCount }, (_, index) => (
        <span className="flying-dot" key={index} style={dotBox} />
      ))}
    </div>
  );
}

async function loadAnimation(signal: AbortSignal) {
  const response = await fetch(dotsUrl, { signal });
  if (!response.ok) throw new Error(`Wasm request returned ${response.status}`);
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
  );
  return instance.exports as WebAssembly.Exports & DotExports;
}

function animate(container: HTMLElement, exports: DotExports) {
  const styles = Array.from(
    container.children,
    (dot) => (dot as HTMLElement).style,
  );
  const count = styles.length;

  exports.__wasm_call_ctors?.();
  const stride = exports.dots_stride();
  const bytes = count * stride * Float32Array.BYTES_PER_ELEMENT;
  const ptr = exports.blood_alloc(bytes, 16) >>> 0;
  if (!ptr) throw new Error("Could not allocate particle state");
  exports.dots_init(ptr, count, Math.floor(Math.random() * 2 ** 32));
  const dots = new Float32Array(exports.memory.buffer, ptr, count * stride);

  let width = window.innerWidth;
  let height = window.innerHeight;
  let previousTimestamp: number | undefined;
  let previousScroll = window.scrollY;
  let scrollDelta = 0;
  let destination = 0;
  let pointer:
    { x: number; y: number; hover: boolean; pulseUntil: number } | undefined;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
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
      count,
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

    for (let index = 0; index < count; index++) {
      const offset = index * stride;
      const x = dots[offset];
      const y = dots[offset + 1];
      const scaleX = dots[offset + 2] / dotRadius;
      const scaleY = dots[offset + 3] / dotRadius;
      styles[index].transform =
        `translate3d(${x}px, ${y}px, 0) scale(${scaleX}, ${scaleY})`;
      styles[index].opacity = String(dots[offset + 4]);
    }
    frame = requestAnimationFrame(draw);
  }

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
    window.removeEventListener("resize", resize);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerout", onPointerOut);
    window.removeEventListener("pointercancel", clearPointer);
    window.removeEventListener("blur", clearPointer);
    for (const style of styles) {
      style.transform = "";
      style.opacity = "";
    }
    exports.blood_free(ptr, bytes);
  };
}
