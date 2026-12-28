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

## Build and deploy

```sh
pnpm build
pnpm typecheck
pnpm lint
pnpm exec sst diff --stage sansomguy
```

Nitro packages the Lambda and its static assets in `.output`. The caching examples include a build-time prerendered page, a request-time SSR page and a delayed server function. Blog routes read DynamoDB at request time.

After reviewing the diff, use `pnpm deploy:dev` for `dev.joshs.au` or `pnpm deploy:prod` for `joshs.au`. The SST app name stays `showcase-qwik` so these commands use the existing state and resources. For the framework cutover, invalidate the affected CloudFront distribution so cached Qwik HTML and assets are replaced together.
