import { createFileRoute } from "@tanstack/react-router";
import PostsList from "~/components/theme/posts-list";
import { Breadcrumbs } from "~/components/breadcrumbs";
import { loadCategory } from "~/utils/db/blog.functions";

export const Route = createFileRoute("/blog/$category/")({
  loader: ({ params }) => loadCategory({ data: params.category }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.category ?? "Blog" }],
  }),
  component: CategoryPage,
});

function CategoryPage() {
  const { category, posts } = Route.useLoaderData();
  return (
    <>
      <Breadcrumbs current={category} />
      <h1>{category}</h1>
      <PostsList posts={posts} />
      <h2>Upcoming</h2>
    </>
  );
}
