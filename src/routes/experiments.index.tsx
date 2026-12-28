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
