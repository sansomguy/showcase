import "@fontsource-variable/fraunces";
import { createFileRoute } from "@tanstack/react-router";
import { RiddleChamber } from "~/components/riddles/RiddleChamber";
import "~/components/riddles/style.css";

export const Route = createFileRoute("/experiments/riddles")({
  head: () => ({
    meta: [
      { title: "The Riddle Chamber | Experiments" },
      {
        name: "description",
        content:
          "A monochrome, turn-based multiplayer riddle game powered by Cloudflare Workers, SQLite Durable Objects, WebSocket Hibernation, and OpenCode Go.",
      },
    ],
  }),
  component: RiddlesPage,
});

function RiddlesPage() {
  return <RiddleChamber />;
}
