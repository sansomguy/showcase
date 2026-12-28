import { createFileRoute } from "@tanstack/react-router";
import { CachingExample } from "~/components/caching-example";
import { getServerDate } from "~/utils/caching.functions";

export const Route = createFileRoute("/experiments/caching/ssr")({
  loader: () => getServerDate(),
  headers: () => ({ "Cache-Control": "no-store" }),
  head: () => ({ meta: [{ title: "SSR" }] }),
  component: SsrExample,
});

function SsrExample() {
  return (
    <CachingExample
      title="SSR"
      snippet={`export const getServerDate = createServerFn({ method: "GET" })
  .handler(() => new Date().toISOString());

export const Route = createFileRoute("/experiments/caching/ssr")({
  loader: () => getServerDate(),
  headers: () => ({ "Cache-Control": "no-store" }),
});`}
    >
      <p>Dynamic data: {Route.useLoaderData()}</p>
    </CachingExample>
  );
}
