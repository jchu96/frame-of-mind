# Web Workspace Agent Instructions

- Read `docs/WEB_WORKSPACE.md`, `docs/CLOUDFLARE_DEPLOYMENT.md`, and ADR 0005
  before changing storage, imports, authentication, or deployment.
- Build both targets after server changes: `bun run build:web` and
  `bun run build:web:cloudflare`.
- SQLite/D1 are projections. Never make the database the sole run source.
- Do not add automatic cloud sync. Hosted media storage stays in
  `server-hosted/`; unauthenticated routes stay on the reviewed allowlist in
  `server/utils/auth-policy.ts`.
- Hosted mode must select an explicit auth mode and fail closed. Bind the
  reference Better Auth session to one `ba:<userId>` principal; validate Access
  JWTs only in Access or stacked compatibility modes, checking signature,
  issuer, audience and algorithm.
- Local auth-off mode stays loopback-only by default.
