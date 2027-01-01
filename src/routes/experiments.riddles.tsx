import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/experiments/riddles")({
  beforeLoad: () => {
    throw redirect({ to: "/riddles/", replace: true });
  },
});
