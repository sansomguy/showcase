# Showcase

Josh Sansom's personal site, blog and résumé. The app uses TanStack Start with React, Vite and Nitro. SST manages the Lambda, CloudFront router and DynamoDB resources. Blog posts are read from DynamoDB and the existing Notion sync webhook writes them there.

## Run locally

Use Node.js 24 and the pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm exec sst install
pnpm exec sst shell --stage sansomguy -- pnpm exec vite dev
```

The SST shell loads the personal stage's linked resources. A correctly configured AWS profile is needed to read the blog and sitemap locally. The contact form still acknowledges submissions without storing them or sending email.

## Blood animation

The background simulation is in `src/components/theme/flying-squares/blood/dots.blood`. Blood advances the curved motion and calculates each dot's stretch, fade, and recovery when a pointer passes over it or taps nearby. The browser applies the results as CSS transforms and opacity on individual dots and respects the reduced-motion setting.

The checked-in `dots.wasm` lets the normal site build run with Node alone. To regenerate it, put [Blood 0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25), Clang, and `wasm-ld` on your path. The artifact was built with LLVM 20. Run `pnpm build:blood` after editing the simulation. From the `blood` directory, run `blood test`, `blood check`, and `blood lint` to verify changes. The upstream Blood skill is installed under `.agents/skills/blood` from the same release.

## Riddle Chamber (`/riddles/`)

A multiplayer arcade game backed by a Cloudflare Worker and five SQLite Durable Objects (`workers/riddles/`). The old `/experiments/riddles/` route redirects here. Blood generates the landscape mesh and animation state for the WebGL shaders in `src/components/riddles/arcade/`. Run `pnpm build:arcade` with the Blood toolchain above to refresh the checked-in Wasm module.

To run locally with mock AI, use the following commands.

```sh
cp workers/riddles/.dev.vars.example workers/riddles/.dev.vars
pnpm dev:riddles-worker   # Terminal 1 (port 8787)
pnpm exec vite dev        # Terminal 2
pnpm test:worker          # Durable Objects + WebSocket integration tests
```

See [workers/riddles/README.md](workers/riddles/README.md) for the `sst secret` setup (Cloudflare credentials are loaded in memory via [scripts/sst-with-cf.mjs](scripts/sst-with-cf.mjs)).

## Build and deploy

```sh
pnpm build
pnpm typecheck
pnpm lint
pnpm exec sst diff --stage sansomguy
```

Nitro packages the Lambda and its static assets in `.output`. The caching examples include a build-time prerendered page, a request-time SSR page and a delayed server function. Blog routes read DynamoDB at request time.

After reviewing the diff, use `pnpm deploy:dev` for `dev.joshs.au` or `pnpm deploy:prod` for `joshs.au`. The SST app name stays `showcase-qwik` so these commands use the existing state and resources. For the framework cutover, invalidate the affected CloudFront distribution so cached Qwik HTML and assets are replaced together.
