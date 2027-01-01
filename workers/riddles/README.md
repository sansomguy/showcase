# Riddle Chamber Worker (Cloudflare Workers + SQLite Durable Objects)

Backend actor engine for `/riddles/`. Runs five SQLite-backed Durable Objects with WebSocket Hibernation, Alarm-driven dynamic re-ranking, and atomic IP + cookie quotas protecting your OpenCode Go subscription key.

## Durable Objects

| Class | Key | Responsibility |
| --- | --- | --- |
| `LevelSession` | `level:<riddleId>` | Durable multi-user room, WebSocket Hibernation, grounded Oracle memory, unlimited guesses |
| `LadderRegistry` | `registry:global` | Difficulty ordering, current levels, completion results, and speed leaderboard |
| `QuotaGate` | `ip:<hmac(ipPrefix)>` | Rolling 24h ledger (30 tokens/IP, 3 tokens/cookie, 1 new riddle/cookie) |
| `DraftWorkshop` | `draft:<cookieHash>` | Jev validation and publication for post-level contributions |
| `GlobalBudget` | `budget:global` | Rolling 5h/24h caps on the app's OpenCode Go requests |

Solving or giving up opens an optional contribution. Jev checks the clue and answer through OpenCode Go's System One endpoint and returns Accept, Reject or Review without spending a player's AI tokens. A Review verdict lets the author spend one AI token for a Muse Ember 1.1 assessment and optional wording suggestion. Both models count toward the shared service allowance. Publishing accepted wording uses the daily publication slot. Accepted riddles start at level 2 and enter difficulty rebalancing after 10 visitors.

The speed leaderboard averages players' per-level solve-time percentiles. Giving up reveals the answer privately and scores 95. The ranked timer starts on the server at first entry to a level and survives refreshes. The on-page attempt timer still resets on refresh.

## Local Development

```sh
cp workers/riddles/.dev.vars.example workers/riddles/.dev.vars
pnpm dev:riddles-worker   # starts local workerd on http://127.0.0.1:8787
```

In a second terminal, run Showcase:

```sh
pnpm exec vite dev
```

Visit `http://localhost:5173/riddles/`.

Use `OPENCODE_GO_MOCK=1` in `.dev.vars` for offline testing. To hit the live OpenCode Go inference endpoint (`https://opencode.ai/inference/go/openai/v1/chat/completions`), set `OPENCODE_GO_MOCK=0` and provide `OPENCODE_GO_API_KEY`.

## Tests & Typecheck

```sh
pnpm typecheck:worker
pnpm test:worker
```

## Phase 3: Cloudflare Deploy via SST v4

Cloudflare resources (`RiddleWorker`, the 5 SQLite Durable Objects, and `RiddleEdgeLimit`) are wired directly into [sst.config.ts](../../sst.config.ts). Because SST initializes the Cloudflare provider from `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_DEFAULT_ACCOUNT_ID` before `run()`, [scripts/sst-with-cf.mjs](../../scripts/sst-with-cf.mjs) loads those credentials in memory from your encrypted AWS SST secrets vault and forwards them to `sst` (`pnpm deploy:dev`, `pnpm deploy:prod`, `pnpm sst:diff`, `pnpm sst:shell`, `pnpm dev`).

### 1. Store Cloudflare provider credentials once (shared fallback)

Use `pnpm sst:secret` (which passes an AWS-only config via [scripts/sst-with-cf.mjs](../../scripts/sst-with-cf.mjs) so reading/writing the SST vault works without requiring `CLOUDFLARE_API_TOKEN` first):

```sh
pnpm sst:secret set CloudflareApiToken --fallback
pnpm sst:secret set CloudflareAccountId --fallback
```

### 2. Store runtime secrets per stage

```sh
# Dev stage (sansomguy)
pnpm sst:secret set OpencodeGoApiKey --stage sansomguy
pnpm sst:secret set RiddleCookieSecret --stage sansomguy
pnpm sst:secret set RiddleInternalSecret --stage sansomguy

# Production stage (prod) — use fresh random values for cookie/internal secrets
pnpm sst:secret set OpencodeGoApiKey --stage prod
pnpm sst:secret set RiddleCookieSecret --stage prod
pnpm sst:secret set RiddleInternalSecret --stage prod
```

`workers/riddles/src/shared.ts` resolves both Wrangler-style bindings (`LEVEL_SESSION`, `OPENCODE_GO_API_KEY`, etc.) and SST v4's linked bindings (`LevelSession`, `SST_RESOURCE_OpencodeGoApiKey`, etc.) automatically.

### 3. Preview and deploy

```sh
pnpm sst:diff --stage sansomguy
pnpm deploy:dev
```
