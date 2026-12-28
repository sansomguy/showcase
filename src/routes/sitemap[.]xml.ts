import { createFileRoute } from "@tanstack/react-router";
import { getPosts } from "~/utils/db/blog.server";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const posts = await getPosts();
        const categories = new Set(
          posts.map(
            (post) =>
              `/blog/${encodeURIComponent(post.category.toLowerCase())}/`,
          ),
        );
        const paths = [
          "/",
          "/blog/",
          "/contact/",
          "/experiments/",
          "/experiments/caching/ssg/",
          ...categories,
          ...posts.map((post) => post.href),
        ];
        const urls = paths
          .map(
            (path) =>
              `<url><loc>https://joshs.au${encodeURI(path).replaceAll("&", "&amp;")}</loc></url>`,
          )
          .join("\n");
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`,
          { headers: { "Content-Type": "application/xml; charset=utf-8" } },
        );
      },
    },
  },
});
