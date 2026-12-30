import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/experiments/")({
  head: () => ({ meta: [{ title: "Experiments" }] }),
  component: Experiments,
});

function Experiments() {
  return (
    <div>
      <h1>Experiments</h1>
      <article>
        <strong>
          <Link to="/experiments/riddles/">The Riddle Chamber</Link>
        </strong>
        <p>
          A monochrome, multiplayer riddle game powered by Cloudflare Durable
          Objects (SQLite + WebSocket Hibernation) and OpenCode Go. Every level
          keeps a shared durable memory of past challengers and dynamically
          re-ranks as riddles are solved.
        </p>
      </article>
      <article>
        <strong>
          <Link to="/experiments/workflows/queues-poc/">
            Supabase Async Workflow Runners
          </Link>
        </strong>
        <p>
          A simple workflow runs manager with retries. Retries and realtime
          status support.
        </p>
      </article>
    </div>
  );
}
