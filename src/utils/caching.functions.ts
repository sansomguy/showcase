import { createServerFn } from "@tanstack/react-start";

export const getServerDate = createServerFn({ method: "GET" }).handler(() =>
  new Date().toISOString(),
);

export const getDelayedServerDate = createServerFn({ method: "GET" }).handler(
  async () => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return new Date().toISOString();
  },
);
