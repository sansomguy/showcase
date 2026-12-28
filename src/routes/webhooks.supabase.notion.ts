import { createFileRoute } from "@tanstack/react-router";
import { syncNotionPosts } from "~/utils/notion/sync.server";

export const Route = createFileRoute("/webhooks/supabase/notion")({
  server: {
    handlers: {
      POST: () => syncNotionPosts(),
      ANY: () => new Response(null, { status: 405, headers: { Allow: "POST" } }),
    },
  },
});
