import { Await, createFileRoute } from "@tanstack/react-router";
import { CachingExample } from "~/components/caching-example";
import { getDelayedServerDate } from "~/utils/caching.functions";

export const Route = createFileRoute("/experiments/caching/server-provider")({
  loader: () => ({ date: getDelayedServerDate() }),
  head: () => ({ meta: [{ title: "Server function" }] }),
  component: ServerExample,
});

function ServerExample() {
  const { date } = Route.useLoaderData();
  return (
    <CachingExample
      title="Server function"
      snippet={`export const getDelayedServerDate = createServerFn({ method: "GET" })
  .handler(async () => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return new Date().toISOString();
  });

loader: () => ({ date: getDelayedServerDate() }),`}
    >
      <Await promise={date} fallback={<p>Loading...</p>}>
        {(value) => <p>Dynamic data: {value}</p>}
      </Await>
    </CachingExample>
  );
}
