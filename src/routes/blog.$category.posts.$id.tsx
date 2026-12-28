import { createFileRoute } from "@tanstack/react-router";
import { Breadcrumbs } from "~/components/breadcrumbs";
import { loadPost } from "~/utils/db/blog.functions";
import { formatDate } from "~/utils/format-date";

export const Route = createFileRoute("/blog/$category/posts/$id")({
  loader: ({ params }) => loadPost({ data: params.id }),
  head: ({ loaderData: post }) => ({
    meta: [
      { title: post?.title ?? "Blog" },
      { name: "description", content: post?.summary },
    ],
    links: post
      ? [{ rel: "canonical", href: `https://joshs.au${post.href}` }]
      : [],
  }),
  component: PostPage,
});

function PostPage() {
  const post = Route.useLoaderData();
  return (
    <>
      <Breadcrumbs current={post.title} category={post.category} />
      <sub>{formatDate(post.created)}</sub>
      <br />
      <sub>
        <i>Edited {formatDate(post.last_edited)}</i>
      </sub>
      <br />
      <br />
      <h1>{post.title}</h1>
      <div dangerouslySetInnerHTML={{ __html: post.content }} />
    </>
  );
}
