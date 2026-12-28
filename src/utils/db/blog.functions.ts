import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { renderToHtml } from "~/components/theme/markdown/renderer";
import { capitalize } from "~/utils/capitalize";
import { groupBy } from "~/utils/groupBy";
import { getPost, getPosts } from "./blog.server";

async function listPosts() {
  return (await getPosts()).map(({ content: omitted, ...card }) => {
    void omitted;
    return card;
  });
}

export const loadBlog = createServerFn().handler(async () => {
  const categories = groupBy((post) => post.category, await listPosts());
  return Array.from(categories, ([category, posts]) => ({
    category,
    posts: posts.slice(0, 3),
  }));
});

export const loadCategory = createServerFn()
  .validator((category: string) => category)
  .handler(async ({ data }) => {
    const category = capitalize(data);
    return {
      category,
      posts: (await listPosts()).filter((post) => post.category === category),
    };
  });

export const loadPost = createServerFn()
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    const post = await getPost(data);
    if (!post) throw notFound();
    return {
      ...post,
      content: post.content ? await renderToHtml(post.content) : "",
    };
  });
