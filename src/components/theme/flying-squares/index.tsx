import { useEffect, useRef } from "react";
import "./style.css";

const count = 30;

export default function FlyingSquares() {
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (
      !wrapper.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const elements = Array.from(wrapper.current.children) as HTMLDivElement[];
    const squares: Record<string, Square> = Object.fromEntries(
      elements.map((_, index) => {
        const square: Square = {
          id: String(index),
          x: 0,
          y: 0,
          z: 0,
          opacity: 0,
          progress: 0,
          progressRate: 0,
          initial: { x: 0, y: 0, z: 0, opacity: 0 },
        };
        resetSquare(square);
        return [square.id, square];
      }),
    );
    let previousScroll = window.scrollY;
    let scrollUpdate = 0;
    let previousTimestamp: number | undefined;
    let destinationY = DESTINATION_Y;
    const onScroll = () => {
      const available =
        document.documentElement.scrollHeight - window.innerHeight;
      scrollUpdate =
        available > 0 ? (previousScroll - window.scrollY) / available : 0;
      previousScroll = window.scrollY;
    };
    let frame = requestAnimationFrame(function update(timestamp) {
      const timeUpdate = (timestamp - (previousTimestamp ?? timestamp)) / 5000;
      previousTimestamp = timestamp;
      destinationY = Math.max(
        0,
        Math.min(destinationY - scrollUpdate * 100, 100),
      );
      updateSquares(
        squares,
        timeUpdate + Math.abs(scrollUpdate),
        controlPoint,
        { x: DESTINATION_X, y: destinationY, z: DESTINATION_Z },
      );
      scrollUpdate = 0;
      elements.forEach((element, index) => {
        const square = squares[index];
        element.style.left = `${square.initial.x}vw`;
        element.style.top = `${square.initial.y}vh`;
        element.style.transform = `perspective(500px) translate(${square.x}vw, ${square.y}vh) scale(${1 - square.progress})`;
        element.style.opacity = String(square.opacity);
      });
      frame = requestAnimationFrame(update);
    });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return (
    <div ref={wrapper} aria-hidden="true">
      {Array.from({ length: count }, (_, id) => (
        <div key={id} className="flying-square" />
      ))}
    </div>
  );
}

const START_MIN_X = 0;
const START_MAX_X = 30;
const START_MIN_Y = 0;
const START_MAX_Y = 100;
const START_MAX_Z = 5;
const START_MIN_OPACITY = 0.1;
const START_MAX_OPACITY = 0.3;

const DESTINATION_X = 100;
const DESTINATION_Y = 0;
const DESTINATION_Z = 0;
const DESTINATION_OPACITY = 0;

const CONTROL_POINT_X = 50;
const CONTROL_POINT_Y = 50;

const controlPoint = {
  x: CONTROL_POINT_X,
  y: CONTROL_POINT_Y,
};

function updateSquares(
  squares: Record<string, Square>,
  normalizedDiff: number,
  latestControlPoint: { x: number; y: number },
  latestDestinationPoint: { x: number; y: number; z: number },
) {
  for (const squareKey in squares) {
    const square = squares[squareKey];
    if (square.progress >= 1) {
      resetSquare(square);
    }
    square.progress = Math.min(
      square.progress + square.progressRate * normalizedDiff,
      1,
    );
    const controlPoint = {
      x: latestControlPoint.x + square.initial.x,
      y: latestControlPoint.y - square.initial.y,
    } as const;
    // destination with respect to viewport
    // measured as difference from starting  point
    const destination = {
      x: latestDestinationPoint.x + square.initial.x,
      y: latestDestinationPoint.y - square.initial.y,
      z: latestDestinationPoint.z,
    };

    square.x = bezier(
      square.initial.x,
      controlPoint.x,
      destination.x,
      square.progress,
    );
    square.y = bezier(
      square.initial.y,
      controlPoint.y,
      destination.y,
      square.progress,
    );

    square.z =
      (1 - square.progress) * square.initial.z +
      destination.z * square.progress;

    square.opacity =
      (1 - square.progress) * square.initial.opacity +
      DESTINATION_OPACITY * square.progress;
  }
}

type Square = {
  id: string;
  x: number;
  y: number;
  z: number;
  initial: {
    x: number;
    y: number;
    z: number;
    opacity: number;
  };
  opacity: number;
  progress: number;
  progressRate: number;
};

function resetSquare(square: Square) {
  square.initial.x =
    START_MIN_X + Math.floor(Math.random() * START_MAX_X - START_MIN_X);
  square.initial.y =
    START_MIN_Y + Math.floor(Math.random() * START_MAX_Y - START_MIN_Y);
  square.initial.z = Math.random() * START_MAX_Z;
  square.initial.opacity =
    START_MIN_OPACITY +
    Math.floor(Math.random() * START_MAX_OPACITY - START_MIN_OPACITY);

  square.progressRate = Math.random();

  square.x = 0;
  square.y = 0;
  square.z = 0;
  square.progress = 0;
  square.opacity = 0;
}

function bezier(p1: number, p2: number, p3: number, t: number) {
  return (1 - t) ** 2 * p1 + 2 * (1 - t) * t * p2 + t ** 2 * p3;
}
