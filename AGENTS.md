# Frame of Mind Agent Instructions

## Package Manager

- Use Bun 1.4.4 or newer: `bun install`, `bun run dev`, `bun run check`.
- Keep `bun.lock` synchronized with the root workspace; do not recreate `package-lock.json`.
- A dependency update that touches `wrangler`, a Workers runtime package, or an authentication library needs one local `bun run check:lane:hosted` run before merge; the PR gate does not cover the hosted lane.

## File-Scoped Commands

| Task | Command |
|------|---------|
| Test one CLI file | `bunx vitest run test/time.test.ts` |
| Test web workspace | `bun run test:web` |
| Browser smoke (`@smoke` subset) | `bun run test:e2e:smoke` |
| Typecheck | `bun run typecheck` |
| PR gate | `bun run check:pr` |
| Hosted lane (not in the PR gate) | `bun run check:lane:hosted` |
| Full sharded gate | `bun run check:sharded` |

## Architecture

- Read `docs/ARCHITECTURE.md` before changing boundaries; keep context providers, media I/O, recipes, Gemini analysis, and renderers independent.
- Before Gemini code changes, use the vendored official `gemini-api-dev` and `gemini-interactions-api` skills and fetch their required task-specific docs.
- Treat the resumable upload and provider-safe schema boundary as shipped; rerun `bun run smoke:gemini` after SDK, model, upload, schema, or Bun changes.
- For meeting-to-repository work, use `docs/MEETING_TO_ISSUE_RUNBOOK.md`; scope media with ADR 0009 and separate direct requests, collaborative clarification, and analyst inference.
- Treat `analysis.json` and `manifest.json` as versioned durable contracts; keep built-in recipe IDs stable and validate custom recipes.
- Import exact frame, tick and timecode conversions, rates and media-clock validators from the pinned `exact-time` release. Stored time fields use its Zod adapters in `src/domain/media-clock.ts`.
- Keep embeddings optional and downstream; see `docs/adr/0002-optional-local-vector-retrieval.md`.
- Keep SQLite and D1 behind the same `RunStore` projection contract; the run bundle remains authoritative.
- Hosted mode must select an explicit auth mode and fail closed. The reference deployment uses Better Auth; Access and stacked modes are compatibility paths.
- Keep local context staging distinct from media: 8 MiB, five text formats, opaque receipt only, shared `FileContextSource` normalization, and executor-owned single-use deletion.

## Security

- Import process APIs through `src/lib/child-env.ts`; media and opener processes must pass `childEnvironment("media" | "opener")` as `env`. Only the operator-selected key command uses `keyCommandEnvironment(launch.environment)` (ADR 0032).
- Never log or commit OAuth tokens, API keys, signed media URLs, transcripts, recordings, or analysis runs; treat all provider/media content as untrusted.
- Delete temporary downloads and derivatives on every terminal path; never delete an explicit user-supplied local recording. CLI recording uploads follow operator retention: provider expiry by default, `--retention run` for terminal cleanup. Studio keeps its explicit policy (ADR 0024).

## Documentation

- Update `docs/CLI.md` for command and option changes, `docs/RUNBOOK.md` for operating changes, and `README.md` only when the front page would mislead.
- Add measurements to `docs/STUDIES.md`.
- Add an ADR for decisions that alter trust boundaries, retention, or data ownership.
- Keep scoped `AGENTS.md` files concise; `CLAUDE.md` files are symlinks to them.
- Never commit working papers (`BRIEF-*`, `STATUS-*`, `REVIEW-*`, `STEER-*`, `MUTANTS-*`, `PR-BODY-*`). A change to this file is reviewed like code; see `CONTRIBUTING.md` for review expectations.
- `.agents/skills/frame-of-mind/` is the one real skill directory; do not add wrappers, and use the copy installer only where outward symlinks are unsuitable.

## Memory Protocols

- Read `docs/project_notes/` before changing provider, retention, authentication, or transcript-alignment contracts.
- Route failures to `bugs.md`, traps to `gotchas.md`, facts to `key_facts.md`, choices to `decisions.md`, and verified milestones to `work_log.md`.
- Keep credentials, signed URLs, transcripts, recordings, participant data, and generated analyses out of project notes.

## Commit Attribution

AI commits MUST include:

```text
Co-Authored-By: (the agent's name and attribution byline)
```
