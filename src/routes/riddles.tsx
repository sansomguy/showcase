import { createFileRoute } from "@tanstack/react-router";
import "@fontsource/orbitron/latin-900.css";
import "@fontsource/orbitron/latin-700.css";
import "@fontsource/yellowtail/latin-400.css";
import "@fontsource/chakra-petch/latin-500.css";
import { RiddleChamber } from "~/components/riddles/RiddleChamber";
import "~/components/riddles/style.css";

export const Route = createFileRoute("/riddles")({
  head: () => ({
    meta: [
      { title: "Riddle Chamber" },
      { name: "theme-color", content: "#06031b" },
      {
        name: "description",
        content:
          "Race the clock, ask the Oracle and write riddles for other players in the Riddle Chamber.",
      },
    ],
  }),
  component: RiddleChamber,
});
