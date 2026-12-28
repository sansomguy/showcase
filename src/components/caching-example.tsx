import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

const examples = [
  { to: "/experiments/caching/server-provider/", label: "Server function" },
  { to: "/experiments/caching/ssg/", label: "SSG" },
  { to: "/experiments/caching/ssr/", label: "SSR" },
] as const;

export function CachingExample({
  title,
  children,
  snippet,
}: {
  title: string;
  children: ReactNode;
  snippet: string;
}) {
  return (
    <div>
      <h1>{title}</h1>
      {children}
      <ul>
        {examples.map(({ to, label }) => (
          <li key={to}>
            <Link to={to} activeProps={{ className: "current" }}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <h3>Code</h3>
      <pre>
        <code>{snippet}</code>
      </pre>
    </div>
  );
}
