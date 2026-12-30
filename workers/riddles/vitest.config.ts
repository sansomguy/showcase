import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./workers/riddles/wrangler.jsonc" },
      miniflare: {
        bindings: {
          RIDDLE_INTERNAL_SECRET: "test-internal-secret",
          OPENCODE_GO_API_KEY: "test-opencode-key",
          OPENCODE_GO_BASE_URL: "https://opencode.test/inference/go/openai/v1",
          OPENCODE_GO_MOCK: "0",
          GLOBAL_LIMIT_5H: "180",
          GLOBAL_LIMIT_24H: "500",
        },
      },
    }),
  ],
  test: {
    include: ["workers/riddles/test/**/*.test.ts"],
  },
});
