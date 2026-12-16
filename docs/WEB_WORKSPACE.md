# Nuxt Review Workspace

## Purpose

The optional web workspace makes completed Frame of Mind runs easier to browse.
It is a Nuxt 4 SSR application built with Bun and Nuxt UI.

It does not analyze recordings, fetch provider context, or replace the portable
run directory. The invariant is:

> A database loss must not destroy the only usable copy of an analysis.

`analysis.json` and `manifest.json` remain authoritative. SQLite and D1 are
rebuildable projections.

## Local Studio

As of 2026-08-22 the completed-run workspace and Local Studio are both shipped
local surfaces. The build-time isolated Studio provides per-launch
authentication, Home, Connections, recording/context staging, the complete
composer and Run receipt, durable Activity/recovery controls, review,
reattachment, exports, and maintenance. These claims are exercised by the
[production HTTP contract](../scripts/test-local-studio-http.ts) and
[browser smoke suite](../apps/web/e2e/smoke/studio-smoke.spec.ts):

```bash
cp .env.example .env
bun run studio
```

The command binds to loopback and opens a one-time launch URL. Its capability
is carried in the fragment of an inert `/__studio/launch` page, removed before
the exchange request, and exchanged once for an HttpOnly, SameSite=Strict
session cookie. Home, review/import pages, run APIs, and `/api/studio/*`
require that session in addition to Host/peer validation. A rejected or
replayed link stays on the inert page and starts no dashboard reads.

The Studio-enabled node build selects a local-only Nuxt UI dashboard frame and
Home route for Home, Intent, Context, Recording, Run, Activity, Connections,
Import, and run detail. Home
combines three existing read contracts: operational jobs, rebuildable run
summaries, and sanitized connection presence. It creates no fourth authority
or dashboard-only persistence, revalidates after client navigation, and keeps
one primary New Analysis entry point. Normal review and Cloudflare builds
select the pass-through review frame and original completed-run index at build
time, retain their existing SSR header, and exclude the Studio modules.

The Connections page supports:

- Gemini and Granola environment-key status;
- temporary process-memory Gemini and Granola keys;
- Bluedot and Granola OAuth status and browser initiation;
- source, lifetime, last verification, and sanitized failure display;
- `.env` guidance without writing the file or echoing a secret.

The Recording page uses Nuxt UI's accessible single-file picker/drop zone over
the authenticated resumable media API. It validates extension, declared MIME,
and bytes before create; streams server-advertised fixed parts; counts only
receipt-confirmed bytes; supports pause, retry, abort, and explicit
ephemeral/retained selection; and discloses local storage and the later Gemini
Files transfer before staging begins.

The selected browser `File` remains component-local. Session storage contains
only an opaque media ID. After refresh, Studio reconciles the server receipt,
requires file re-selection, verifies a complete-file binding using bounded
part hashes, and sends only missing parts. Both ephemeral and retained sessions
carry a visible server-owned expiry; browser storage is never cleanup
authority. Startup reconciliation and a non-overlapping lifecycle-owned
periodic sweep enforce that expiry even when the server remains open after the
originating tab closes. If session storage is unavailable, the current page
can finish but Studio explicitly reports that refresh-resume is disabled. The
immutable job/runtime and completed-run projection support deliberate
video-only work without provider credentials. The authenticated `/intent`
page, v2 context draft, shared composer-readiness coordinator, and final Run
receipt are shipped. Intent and sealed Recording are required; the final
receipt additionally requires Context to be explicitly committed as enriched
or video-only. Missing, unreadable, expired, or uncommitted context blocks job
creation in the browser and is never inferred as video-only there:
`deriveContext` blocks every non-committed state, and `buildComposerPayload`
emits `{ mode: "none" }` only from a committed video-only draft. The local,
authenticated composer route intentionally accepts an explicit
`{ mode: "none" }` from its caller; at execution, enriched jobs enter through
the `fetching_context` guard and cannot silently fall back after context
failure. Custom-recipe drafts remain unrunnable until their private staging
contract exists. The authenticated `/activity` page reads the existing bounded
job list and groups it into Active, Finished, and Needs attention.
`/activity/:id` reads the existing bounded detail contract, orders durable
transitions by stage, nests progress under its stage, and keeps cancellation,
warnings, and cleanup as distinct rows while following the bounded event cursor
until exhausted. The list keeps its three-second cadence while visible, even
when empty or all jobs are terminal; a terminal detail stops polling. Both
back off after a failed read, keep the last good result, and provide an explicit
Refresh action. No Activity page stores another copy of job state. The detail
receipt summarizes recipe/revision, context mode, model, and retention without
returning media/context IDs, digests, paths, keys, transcripts, or provider
payloads. A pure permission table combines that job receipt with the current
media status and completed-run availability. Detail renders only permitted
cancel, retained-media retry, provider reconnect, completed-results re-import,
or cleanup-retry controls with inline confirmation and pending state; list
rows expose cancel only. Reconnect preselects the exact provider in Connections
and returns to the detail. The re-import and cleanup-retry handlers are
session-guarded local routes and remain absent from hosted builds.
Technical details and the v1 plain-text support receipt are constructed from
one closed allowlist: job/stage/terminal codes, normalized timestamps,
transition-derived durations, provider/recipe IDs, retention, and cleanup
state. They never copy event messages, source objects, transcripts, paths,
URLs, tokens, emails, meeting IDs, or raw provider errors. The receipt GET
route uses the same per-launch session boundary as Activity.

The Run page re-reads the browser drafts, live media receipt, local context
receipt when applicable, and sanitized recipe catalog. It shows the exact
recipe revision, model, optional focus, media digest prefix, context identity,
and server-owned retention deadline. Browser session storage contains only
`{ idempotencyKey }` for the Run retry hint; retention is recomputed from the
live media receipt on every mount. A network retry reuses that key. A
successful 201 create or 200 replay clears the Intent, Context, media-resume,
and Run hints and returns Home with the durable job ID.

The local review workspace seeks the media player from an evidence timestamp,
falling back to the indexed candidate start. Meeting-backed transcript excerpts
apply the manifest's signed alignment offset and remain literal escaped text.
J/K and listbox arrow keys move through the visible findings. If the original
private staging is gone, review accepts a newly selected file only after the
server computes its SHA-256 as a stream and matches the projected run's
manifest digest. The resulting run binding is stored in the private media
receipt, so an imported run does not need an operational job row. Mismatches
are deleted and expose only a sanitized code. Review can copy an allowlisted
Markdown rendering or download a JSON pair containing only `analysis` and
`manifest`; neither action includes media or publishes externally.

Studio distinguishes operational job data from the existing run
projection:

- active job/events in SQLite are operational authority until completion;
- a successful v2 meeting-backed or v3 video-only pair becomes
  completed-analysis authority;
- run/item rows remain rebuildable;
- recording and context bytes never enter SQLite;
- reviewer-authored notes remain out of scope until they have a durable
  sidecar contract.

Sensitive local Studio routes require a per-launch session, not only the
current loopback guard. The Cloudflare build supports hosted review and
creation while excluding every local secret, staging, executor, and
media-serving implementation. See the [Conductor specification](../conductor/tracks/local-studio_20260726/spec.md)
and [ADR log](adr/README.md).

### What each Studio page does

- **Home** — durable job queue, five recent runs, sanitized provider health,
  one primary New analysis action, and shared Intent/Context/Recording
  readiness that routes to the first incomplete required section.
- **Connections** — credential presence/source/lifetime only; keys pasted
  into Studio live in process memory, are never stored in SQLite, and are
  never returned to the browser. A fourth Telemetry card shows whether
  opt-in, codes-only Sentry error reporting is on or off and links to its
  privacy and disable steps.
- **Recording** — one MP4/MOV/M4V/WebM through an accessible picker/drop
  zone. Selection alone uploads nothing; after explicit retention consent,
  Studio streams parts to private local storage with pause, retry, verified
  resume, and a server-owned expiry on every staged copy.
- **Intent** — canonical built-in recipe cards, optional bounded focus, strict
  instruction-only custom-recipe JSON, and the current default Gemini model
  under advanced controls. The refresh-safe draft stores only recipe, focus,
  and model; built-ins pin their catalog revision. Custom recipes can be saved
  as drafts but cannot run until the staging contract ships.
- **Context** — exactly one source (Bluedot MCP, Granola MCP, Granola API,
  or a local file up to 8 MiB in five text formats), stored as an opaque
  content-bound receipt that expires after one hour, never a filename or body;
  recording-only analysis is a separate explicit choice. Context drafts no
  longer own or store a media receipt.
- **Jobs** — a local-only SQLite job/event repository and single-concurrency
  Bun worker share the CLI's typed orchestrator; immutable model and recipe
  receipts bind each job, and staged paths never enter SQLite or an HTTP
  response.
- **Run** — an authenticated final receipt revalidates the live sealed media,
  explicit video-only or committed enriched context, pinned built-in recipe,
  model, focus, and exact server-owned retention lifetime. **Start analysis**
  creates or safely replays one durable local job and then clears the four
  browser resume hints. When Context is absent or still uncommitted, Run can
  commit the same explicit recording-only choice used by the Context page and
  re-evaluate readiness in place. If the retry key is already bound to different input,
  Run links back Home or offers an explicit fresh receipt that replaces only
  the Run key and preserves the prepared Intent, Context, and Recording.
- **Activity** — every bounded local job grouped as Active, Finished, or Needs
  attention, with elapsed time, relative last activity, and honest progress:
  real counts render as counted values, while stages without counts say In
  progress and show their place in the seven-stage flow. Detail adds the current
  stage start and a complete paged job timeline. All timing and progress values
  include full text for assistive technology. List polling stays live while
  Activity is visible, including for empty or all-terminal lists; detail polling
  stops at a terminal job, freezing elapsed time at that transition. Both pause
  in hidden tabs, back off after errors, and preserve the last good result.
  Detail offers only state-permitted actions: cancel,
  retained-recording retry, exact-provider reconnect, completed-results
  re-import, or failed-cleanup retry; each confirms inline and list rows expose
  cancel only. Failure banners show only their sanitized operator message;
  successful jobs link to the completed run. A Technical details disclosure
  and copyable v1 support receipt share one privacy-safe closed allowlist.
- **Review** — successful runs open a responsive findings/video/detail
  workspace with keyboard-operable accepted/rejected filters and candidate
  markers. Selecting a finding seeks its canonical evidence timestamp; J/K and
  arrow-key shortcuts move between findings, and meeting-backed excerpts show
  the signed transcript alignment separately from video time. When a
  server-owned retained recording is still live, the browser plays it through
  a session-protected opaque-run-ID route with bounded single-range responses;
  paths never enter the URL or response. Ephemeral, expired, or cleaned media
  can be reattached from the operator's original file only after the server
  streams its SHA-256 and matches the run manifest. A mismatch returns a
  sanitized code and deletes the private staged copy. Copy Markdown and
  download-bundle actions are built from explicit analysis/manifest
  allowlists, include no media, and never publish to GitHub, Asana, or another
  external service. Analysis and transcript-derived text is rendered
  literally, never as HTML.
- **Maintenance** — one local-only planner runs at startup and on a configurable
  interval, removes expired or abandoned Studio staging, and marks inactive
  jobs interrupted only after the stale horizon passes without a worker
  heartbeat. Live retained receipts and operator-owned source recordings are
  never deleted. Home shows the last changed run, and the authenticated
  diagnostics route returns only sanitized IDs, reason codes, and counts.

The CLI remains available for direct analysis, while Local Studio now exposes
the same shared executor through the deliberate Run receipt. Custom recipe
drafts remain blocked until their private staging contract ships.

### Configuration files you own

Local Studio and the synthetic `bun run hosted:local` topology need no
Cloudflare account. These are the only operator-owned, gitignored configuration
files; start from the adjacent committed example when one is needed:

| Operator-owned file | Committed example |
|---|---|
| `.env` | `.env.example` |
| `apps/web/wrangler.jsonc` | `apps/web/wrangler.jsonc.example` |
| `apps/workflows/wrangler.jsonc` | `apps/workflows/wrangler.jsonc.example` |
| `.dev.vars` | `.dev.vars.example` |

## Deployment modes

| Mode | Runtime | Database | Authentication | Intended use |
|---|---|---|---|---|
| Local review | Bun + Nuxt SSR | Bun SQLite | loopback Host/peer guard | browse completed runs |
| Local Studio | Bun + Nuxt SSR | Bun SQLite plus private filesystem staging | Host/peer guard plus per-launch session | start from Home, configure providers, stage a recording, and monitor active work |
| Hosted Studio | Cloudflare Worker plus internal Workflows Worker | D1 plus optional private R2 | Better Auth session bound to `ba:<userId>` | principal-scoped creation, activity, publication, review, and retained media |

The run pages and API contracts are shared. The `RunStore`, Nitro preset, and
top-level application frame are selected at build time.

```mermaid
flowchart TB
    Bundle[Reviewed run bundle]
    Validate[Shared Zod contracts]
    API[Nuxt server API]
    Store[RunStore]
    SQLite[(Local SQLite)]
    D1[(Cloudflare D1)]
    SSR[Nuxt SSR pages]

    Bundle --> Validate
    Validate --> API
    API --> Store
    Store --> SQLite
    Store --> D1
    Store --> SSR
```

## What is stored

The `analysis_runs` table stores schema-v2 meeting-backed projections:

- run, meeting, recipe, provider, transport, and model identity;
- start/completion/import timestamps;
- accepted and rejected counts;
- match notes;
- validated `analysis.json` and `manifest.json`;
- optional authenticated importer email.

The `video_analysis_runs` table stores schema-v3 video-only projections and
deliberately has no meeting, provider, transport, transcript, or alignment
columns. `analysis_run_registry` binds each run ID to exactly one schema
version. The corresponding `analysis_items` and `video_analysis_items` tables
store one normalized row per analysis item:

- accepted state;
- kind, title, summary, and importance;
- candidate start/end times;
- screenshot filename, if present;
- candidate and result JSON.

The normalized table supports future filters without rewriting the durable
contract.

Local Studio recording bytes are stored separately under the operating
system's per-user application-data directory. Receipts and responses expose
opaque IDs, byte counts, hashes, lifecycle state, and expiry—not filesystem
paths or original filenames. Override the dedicated staging root only with an
absolute path outside the checkout:

```bash
FRAME_OF_MIND_MEDIA_ROOT="/private/path/frame-of-mind-media" bun run studio
```

Optional local context is a separate, single-use staging class under
`staging/context`. It accepts only JSON, text, Markdown, SRT, or VTT up to
8 MiB, exposes no source name/path/body, and is deleted when its execution
lease ends or its one-hour expiry is swept. Override it independently only with
another absolute private path outside the checkout:

```bash
FRAME_OF_MIND_CONTEXT_ROOT="/private/path/frame-of-mind-context" bun run studio
```

## What is not stored

The import path does not copy:

- recordings;
- screenshot bytes;
- raw Bluedot or Granola payloads;
- complete transcripts;
- signed download URLs;
- Gemini uploads;
- Gemini, Granola, Asana, GitHub, or provider credentials.

The screenshot filename is retained only as a pointer back to the local bundle.
D1 is not blob storage. If shared screenshots are added later, they require an
explicit R2 retention and authorization design.

## Local setup

From the repository root:

```bash
bun install --frozen-lockfile
bun run test:web
bun run typecheck:web
bun run web
```

Open `http://127.0.0.1:3000`.

The default database is:

```text
.data/frame-of-mind.sqlite
```

Override it without changing source:

```bash
NUXT_SQLITE_PATH="/private/path/frame-of-mind.sqlite" bun run web
```

`.data/` is ignored by Git.
The local database is created with user-only permissions on POSIX systems.

## Browser smoke tests

The Playwright suite builds the local Studio, launches it with Bun on an
isolated loopback port, and uses only a temporary database, empty dotenv file,
temporary OAuth configuration root, and synthetic fixtures:

```bash
bunx playwright install chromium
bun run test:e2e:smoke
```

Run the complete browser matrix with `bun run test:e2e`. No provider or Gemini
network call is allowed. See [Testing Strategy](TESTING.md) for project
isolation, current journeys, CI behavior, and the recording-resume contract.

## Import a run

### Which versions import

The CLI and local Studio write analysis version 4 for meeting context and version 5 for video-only runs, with outcome version 2 in both cases.
Hosted Studio writes analysis versions 2 and 3 and accepts those versions for import. Open a version 4 or 5 bundle in local Studio.

Only the two JSON contracts are stored — never recordings, screenshots, full
transcripts, provider payloads, or credentials. Meeting-backed v2 bundles are
cryptographically paired (`manifest.json` carries the SHA-256 of the exact
canonical analysis JSON); v3 records explicit video-only runs with
`context.mode: "none"` and no fabricated meeting provenance. Imports reject
mismatched IDs, modified analyses, malformed timestamps, and contradictory
provenance. `analysis-outcome.json` separates indexed, selected,
limit-omitted, validated, accepted, rejected, and failed candidates; a
whole-run failure after upload publishes only a sanitized
`failure-manifest.json`. Version 1 bundles are unsupported — rerun the
analysis to migrate. For a failed grading call, the outcome can also report the
provider classification and request count. [Failed grading rows](ENGINE_CONTRACT.md#reading-a-failed-grading-row)

### Browser

1. Open **Import run**.
2. Select `analysis.json`.
3. Select the matching `manifest.json`.
4. Select **Validate and import**.
5. Review the run detail page.

The request is limited to 2 MiB and must use `application/json`. Browser
requests with cross-site Fetch Metadata or a foreign `Origin` are rejected.
Both files are parsed as one versioned pair. The importer recomputes the
canonical analysis SHA-256 and rejects mismatched schema/run/recipe/model
identity, invalid timestamps, contradictory provenance, and modified content.
V2 additionally binds meeting/provider/transport; v3 requires explicit
no-context provenance and local media.

### Terminal

```bash
bun run web:import -- "/path/to/runs/<meeting-id>/<run-id>"
```

The command reads only `analysis.json` and `manifest.json`. Re-importing the
same run ID refreshes the projection and its normalized items.

The import response's `created` flag is a user-interface hint, not a concurrency
primitive. D1 checks for an existing row immediately before its atomic batch;
two simultaneous first imports of the same run can both report `created: true`
while still converging on one correct primary-keyed projection.

The D1 batch has bounded query shape: run upsert, item delete, and one or more
byte-bounded `json_each` item expansions. It does not issue one statement per
analysis item. The request cap plus 900 KB expansion cap keeps the statement
count safely below the Worker invocation query limit; regressions cover both
1,000 small items and a sub-2 MiB multi-batch payload.

## Local authentication behavior

`NUXT_AUTH_MODE=off` is the local default. It is not equivalent to public
anonymous access.

When auth is off, server middleware requires one of these Host values:

- `localhost`;
- `127.0.0.1`;
- `::1`.

It also requires a loopback peer address. If Bun's Node compatibility layer
does not expose that address, the middleware requires the server's explicit
`NITRO_HOST`/`HOST` listener binding to be loopback. Starting Nuxt on
`0.0.0.0` does not bypass the guard. A remote Host receives 403 unless
`NUXT_ALLOW_UNAUTHENTICATED_REMOTE=true` is explicitly set.

That override is intentionally awkward. Do not use it for a public deployment.
Use an explicit fail-closed hosted auth mode; the reference instance uses
Better Auth.

## Local production build

```bash
bun run build:web
bun run --cwd apps/web preview
```

The local server bundle externalizes `bun:sqlite`; run it with Bun, not Node.

## Backup and restore

For the review-only server, stop the process before copying its SQLite file:

```bash
cp .data/frame-of-mind.sqlite "/private/backup/frame-of-mind-$(date +%Y%m%d).sqlite"
```

Restore by placing a valid copy at `NUXT_SQLITE_PATH`, or delete the projection
and re-import the authoritative run bundles.

For Local Studio, stop `bun run studio` before copying the configured
`NUXT_SQLITE_PATH` (the default platform-specific `studio.sqlite`). Back up the
private run-bundle root separately: it is the completed-analysis authority,
while SQLite also contains operational job/event state that cannot be rebuilt
from an unfinished run. Media and context staging are short-lived inputs, not
backup sources; preserve the operator-owned recording/context instead of
copying a possibly active staging directory. The default paths and exact
retention rules are listed in
[DATA_CLASSIFICATION.md](DATA_CLASSIFICATION.md) and the
[operations runbook](RUNBOOK.md#local-studio-media-staging).

Do not commit a database backup. It contains meeting-derived analysis.

## Schema changes

The projection schema exists in two checked-in forms:

- `apps/web/server/data/sql.ts` for automatic local bootstrap;
- append-only files under `apps/web/db/migrations/` for D1. Migration 0002 adds
  the video-only table family and shared run-version registry.

The Bun test suite compares the normalized SQL text and fails when they drift.

For a new migration:

1. add a numbered SQL file under `apps/web/db/migrations/`;
2. update local bootstrap behavior without changing prior migration files;
3. add a migration test;
4. apply locally;
5. build both targets;
6. back up D1 before applying remotely.

## API surface

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | authenticated liveness |
| `GET` | `/api/session` | current auth mode and verified email |
| `GET` | `/api/runs?limit=50&cursor=...` | keyset-paginate projected run summaries |
| `POST` | `/api/runs` | validate and import a run |
| `GET` | `/api/runs/:id` | fetch one projected run |
| `POST` | `/api/studio/media` | create an authenticated local upload session |
| `GET` | `/api/studio/media/:id` | read its resumable receipt |
| `PUT` | `/api/studio/media/:id/parts/:part` | stream one exact part with `Upload-Offset` |
| `POST` | `/api/studio/media/:id/complete` | verify and atomically seal media |
| `DELETE` | `/api/studio/media/:id` | abort and clean the staged copy |
| `POST` | `/api/studio/media/:id/cleanup-retry` | retry deletion only from `cleanup_failed` and return the actual media status |
| `GET` | `/api/runs/:id/media` | stream one authenticated local review range from a matching live receipt |
| `GET` | `/api/runs/:id/media-status` | report whether matching review media is available without reading bytes |
| `POST` | `/api/runs/:id/media/reattach` | bind a sealed local receipt only after its streamed digest matches the run manifest |
| `GET` | `/api/studio/jobs` | list bounded local operational jobs |
| `POST` | `/api/studio/composer/jobs` | validate one browser composer receipt and create/replay a job |
| `GET` | `/api/studio/jobs/:id` | read one job and bounded event history |
| `GET` | `/api/studio/jobs/:id/support-receipt` | read the same job's allowlisted v1 plain-text support receipt |
| `POST` | `/api/studio/jobs/:id/cancel` | persist cancellation intent |
| `POST` | `/api/studio/jobs/:id/retry` | create or replay a linked retained-media retry |
| `POST` | `/api/studio/jobs/:id/reimport` | idempotently re-import one succeeded job's existing run pair |

Every data route must pass the selected authentication middleware. Better Auth
sign-in and callback routes are the bounded public exception; `/api/health`
returns no run or identity data. The `/api/studio/*` rows above are local-only
and are absent from Cloudflare artifacts.

## Troubleshooting

### 403 in local mode

Use `http://127.0.0.1:3000` or `http://localhost:3000`. Check whether a reverse
proxy changed the Host header.

### `bun:sqlite` cannot be resolved

Run the local bundle with Bun:

```bash
bun run --cwd apps/web preview
```

Do not run `.output/server/index.mjs` with Node.

### Import returns 422

Confirm both files came from the same run directory and use supported schema
version 2 or 3.
Do not hand-edit either file: the manifest binds the exact canonical
`analysis.json` bytes. For a v1 run, rerun the original source analysis under
the current release rather than relabeling the schema.

Existing v1 projection rows are hidden from list/detail queries, including
malformed legacy JSON. Re-running and importing the source analysis now
replaces the same run ID in place. If regeneration is impossible, retain the
authoritative v1 bundle outside the workspace and purge the obsolete projection
only through the exact-ID backup/purge procedure.

### Cloud build references SQLite

Build through the checked-in command:

```bash
bun run build:web:cloudflare
```

It selects the D1 adapter before Nuxt bundles the server. A raw `nuxi build`
uses local defaults and is not the hosted build contract.

### Empty page after a successful import

Refresh `/api/runs`. Check server logs for database errors. If the API returns
the run but the page fails, preserve the JSON bundle and report the UI issue;
do not mutate the analysis to make the renderer accept it.
