import { createFileRoute } from "@tanstack/react-router";
import { CachingExample } from "~/components/caching-example";

export const Route = createFileRoute("/experiments/caching/ssg")({
  loader: () => import.meta.env.VITE_BUILD_TIMESTAMP,
  head: () => ({ meta: [{ title: "SSG" }] }),
  component: SsgExample,
});

function SsgExample() {
  return (
    <CachingExample
      title="SSG"
      snippet={`// vite.config.ts
nitro({ prerender: { routes: ["/experiments/caching/ssg/"] } });

// Route loader runs when the page is prerendered.
loader: () => import.meta.env.VITE_BUILD_TIMESTAMP,`}
    >
      <p>Dynamic data: {Route.useLoaderData()}</p>
    </CachingExample>
  );
}
