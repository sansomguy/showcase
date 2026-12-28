import { createFileRoute } from "@tanstack/react-router";
import { BlogPage } from "~/components/blog-page";
import { loadBlog } from "~/utils/db/blog.functions";

export const Route = createFileRoute("/blog/")({
  loader: () => loadBlog(),
  head: () => ({ meta: [{ title: "Blog" }] }),
  component: () => <BlogPage groups={Route.useLoaderData()} />,
});
