import { fileURLToPath } from "node:url";
import mdx from "@mdx-js/rollup";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import { defineConfig } from "vite";

export default defineConfig({
  define: { "import.meta.env.VITE_BUILD_TIMESTAMP": JSON.stringify(new Date().toISOString()) },
  resolve: { alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: [
    mdx({ remarkPlugins: [remarkGfm], rehypePlugins: [rehypeSlug] }),
    tanstackStart(),
    nitro({
      preset: "aws-lambda",
      serveStatic: true,
      prerender: { routes: ["/experiments/caching/ssg/"] },
      routeRules: {
        "/service-worker.js": { headers: { "cache-control": "no-cache" } },
      },
    }),
    react(),
  ],
});
