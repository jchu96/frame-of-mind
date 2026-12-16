# Hosted Studio Server Instructions

- Registered only in Cloudflare builds with `FRAME_OF_MIND_HOSTED_WORKFLOWS=1`
  (`apps/web/nuxt.config.ts`); typechecked through `tsconfig.server-local.json`.
- Every endpoint is principal-scoped by `server/middleware/00.auth.ts`; a foreign
  ID answers 404, never 403.
- Contracts shared with `apps/workflows/src/` change together with their tests.
- `studio-ui/` utilities need the `@source` line in `app/assets/css/main.css`.
- Extend `scripts/check-cloudflare-boundary.ts` when adding a required marker.
- Gate with `bun run build:web:cloudflare`, `bun run typecheck:web` and
  `bun run check:lane:hosted`; `check:pr` does not run the hosted lane.
