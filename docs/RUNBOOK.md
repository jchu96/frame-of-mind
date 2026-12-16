# Frame of Mind Operations Runbook

This runbook covers installation, provider authorization, recipe-driven video
analysis, validation, troubleshooting, incident response, upgrades, and
removal.

For the complete workflow that turns a bounded meeting topic into a grounded,
reviewed GitHub issue, use
[MEETING_TO_ISSUE_RUNBOOK.md](MEETING_TO_ISSUE_RUNBOOK.md).

## Runbook metadata

| Field             | Value                                       |
|---|---|
| Repository        | `jchu96/frame-of-mind`                      |
| CLI               | `frameofmind`                               |
| Skill             | `/frame-of-mind`                            |
| Current version   | `0.6.20`                                    |
| Default model     | `gemini-3.8-flash`                          |
| Gemini backend    | Developer API Files API                     |
| Context providers | Bluedot MCP, Granola MCP/API, local file    |
| Durable outputs   | local `analysis.json` and `manifest.json`   |
| Optional review   | Nuxt SSR with local SQLite or Cloudflare D1 |

On `analyze` and `analyze start`, add `--model gemini-4-hydrogen --thinking-level medium`
to run Hydrogen at medium thinking. The accepted levels are `low`, `medium`, and `high`.
Omitting the flag uses the provider default. An explicit level appears in `manifest.json` as `thinkingLevel`.

## Operating invariant

Context and video are sensitive inputs. The operator controls authorization,
retention, review, and publishing. Frame of Mind produces drafts with
provenance; it does not make product, personnel, or engineering decisions.

Current release status: since v0.5.0 the production adapter bypasses the failing SDK
upload wrapper with Google's documented resumable protocol and derives a
provider-safe response schema from the authoritative local Zod contract. Run
the synthetic canary in section 1.5 before the first sensitive analysis and
after model, SDK, runtime, or upload changes.

Status as of 2026-08-24: Local Studio Phases 1–8 are shipped, including the
composer, durable execution, Activity recovery, retained playback,
digest-verified reattachment, local exports, and unified maintenance. The
[Local Studio plan](../conductor/tracks/local-studio_20260726/plan.md) maps each
claim to focused and full-gate receipts. Hosted creation deployed to the
reference instance on 2026-08-23 and completed its first production analysis.
It uses invite-gated Better Auth email magic links, Cloudflare Email Service,
direct upload, durable Workflows, retained R2, evidence capture, spend controls,
and principal-scoped publication. Cloudflare Access has been retired from that
instance. The implementation and release receipts remain mapped in the
[Hosted Studio plan](../conductor/tracks/hosted-studio_20260822/plan.md).
Use [DATA_CLASSIFICATION.md](DATA_CLASSIFICATION.md) for storage, retention,
visibility, and repository-hygiene rules.

## Responsibility matrix

| Role               | Responsibility                                                                             |
|---|---|
| Operator           | choose authorized inputs/recipe, protect credentials, review output, delete stale runs     |
| Provider admin     | control Bluedot/Granola workspace access and policy                                        |
| Google Cloud owner | approve project, billing, key/IAM policy, quota                                            |
| Maintainer         | preserve contracts, cleanup, tests, docs, and safe defaults                                |
| Reviewing agent    | distinguish observed facts, quotes, and inference; avoid external writes without authority |

## Data lifecycle

```mermaid
stateDiagram-v2
    [*] --> LocalInputs
    LocalInputs --> ProviderContext: OAuth query
    ProviderContext --> RemoteVideo: Gemini upload
    RemoteVideo --> Analysis: Files state ACTIVE
    Analysis --> RemoteDeleted: retention run
    Analysis --> RemoteRetained: retention provider (default)
    RemoteDeleted --> StagedRun
    RemoteRetained --> StagedRun
    StagedRun --> PublishedRun: atomic rename
    PublishedRun --> Reviewed
    Reviewed --> Retained
    Reviewed --> Deleted
```

Normal durable local data:

- analysis records and selected excerpts;
- run provenance and input hashes;
- optional screenshots;
- self-contained HTML;
- OAuth token files.

Normal non-durable data:

- temporary remote downloads;
- staging directories;
- raw provider responses;
- full transcript copies;
- Gemini uploaded video: provider expiry by default; `--retention run` deletes at command completion.

## 1. First-time setup

### 1.1 Confirm authorization

Before cloning or running:

- confirm the recording may be processed by Gemini;
- confirm the intended Bluedot/Granola account may access the meeting;
- confirm the output location is appropriate for the content;
- confirm the chosen Google project/billing owner;
- do not use production-sensitive material as a first test.

### 1.2 Install Node.js and Bun

Install [Node.js 22 or newer](https://nodejs.org/en/download) for the linked
CLI executable, then [Bun](https://bun.sh/docs/installation) for workspace
commands. Open a fresh terminal and check both:

Require Bun 1.4.4 or newer:

```bash
bun --version
node --version
git --version
```

The exact tested release is the root `package.json` `packageManager` pin.
CI and current installation docs must agree with that pin; repository hygiene
checks reject drift. Use the pinned release when reproducing a gate or audit.

Gate build caches remain enabled by default. Nuxt bundles Zod through
`build.transpile` so the relocated Studio server does not depend on locale
modules in the original checkout's Bun package store. After changing bundling,
verify both a cold build and a cache hit from a second checkout, using a private
`FRAME_OF_MIND_BUILD_CACHE` directory under the same parent as the usual cache.
A cache under the OS temporary directory can produce a different import layout
and miss a failure seen under the home directory.

Require Node.js 22+ for the linked CLI executable and Git for cloning. The
repository's install, test, web, and release workflow uses Bun. GitHub CLI is
optional but used by the shortest clone and issue-publishing examples.

### 1.3 Install ffmpeg

macOS with Homebrew:

```bash
brew install ffmpeg
ffmpeg -version
```

Debian/Ubuntu:

```bash
sudo apt-get update
sudo apt-get install ffmpeg
ffmpeg -version
```

Windows:

1. install ffmpeg through an approved package manager or official build;
2. add its `bin` directory to user `PATH`;
3. open a new terminal;
4. run `ffmpeg -version`.

The local media helpers require ffprobe for frame timing and ffmpeg for
encoding and full decode. Check `ffprobe -version` and confirm that
`ffmpeg -encoders` lists `libx264` and `aac` before preparing an MP4.

The tested FFmpeg builds are **8.0.1 in CI** (Ubuntu 26.04, amd64v3)
and **9.0.2 in development**. Support below 8.0.1 is unverified.
The PR and nightly gates cache Ubuntu package archives. On every run the
installer checks each SHA-256, extracts into a fresh directory, and tests
both tools and the H.264 and AAC encoders before adding them to `PATH`.

To move the CI pin, edit `scripts/ci-ffmpeg.lock`. On the target Ubuntu
runner, choose a UTC [Ubuntu snapshot](https://snapshot.ubuntu.com/).
Update APT's signed indexes with `sudo apt-get update -S "$snapshot"`.
Resolve the complete dependency set with
`apt-get -s -S "$snapshot" -o Dir::State::status=/dev/null --no-install-recommends install "ffmpeg=$revision"`.
For each selected package and revision, use
`apt-cache -S "$snapshot" show "$package=$version"` and copy the
`SHA256`, `Version` (including epoch) and `Filename` from its matching
amd64v3 index record. Architecture-independent packages use the
`_all.deb` filename. Set the snapshot in the first line. On the first PR
run, check the cold download duration, both version lines, encoder checks
and real-media pass counts. Rerun that head to verify the warm install.

Analysis can use ffmpeg for clip-clock calibration, transcript audio,
speech snapping, detail stills, moment screenshots and the contact sheet. A failed
screenshot can leave a moment without an image. If sheet generation fails,
the individual screenshots remain available. Use `--no-screenshots` and
`--no-derived-transcript` to skip saving screenshots and extracting transcripts.

In ordinary CLI and local Studio runs, each detail request can carry native PNGs
even when screenshot output is off. A moment under 10 seconds gets its midpoint.
Longer moments also get frames two seconds inside either end. The midpoint has
first claim on the 15 MB base64 budget. Each item's `stillTimes` lists the
recording times actually sent that belong to the item. For library search, inspect
the grader's `sentStillTimes` in `manifest.json` for the complete set before placement.
With no frames available at grading time, the record carries a warning.
A citation matching a carried still saves that exact picture for every recipe.
A screen quotation (`evidence.verbatimUiText`) citing any other time is removed: the item gains
`screenTextNotFromStill: true` and the note "Screen text was not read from a still."; the record, its
times and its saved frame stay. Screen words in titles and prose are not checked, and
`candidate.summary` is a first-pass note that must not be quoted.

For other citations the screenshot uses the previous extraction strategy. For
the `teaching-points` recipe, ffmpeg samples five frames a second within one
second of the cited time, inside the candidate's range, and prefers a settled
frame when the cited one is caught mid-transition (a caption fading, a panel
sliding in). It stops at a strong cut but can miss a low-contrast cut between
shots of similar brightness, and so can show the neighbouring shot. When it
does not move, the screenshot is the exact cited frame. No model call is
involved. Every other recipe, custom recipes included, always uses the frame
at the cited time.

#### FFmpeg requirements by command

The media rows in `doctor` check that the executable names are accessible
on the search path. A distributor can ship the same version with different
codecs. Use the row for the operation you need.

| Command or analysis step | ffprobe needs | ffmpeg needs |
| --- | --- | --- |
| `probe` | Stream inventory, timecode tags when present, decoded frame counts, per-frame timestamps and durations for the primary video. | None for a plain probe. |
| `probe --decode-check`, `verify` | Same frame scan as `probe`. | Decode the primary video and every audio stream to the `null` muxer (`wrapped_avframe` for video, `pcm_s16le` for audio). |
| `proxy`, `slice` | Probe the source and staged MP4 and check the output count, rate, streams and any start label. | Full decode on both files. Encode faststart MP4 with `libx264` (yuv420p) and mono AAC. Video uses `trim`, `setpts`, `fps` and `scale`. Audio uses `lavfi`/`anullsrc` and `atrim`. Mixing the first audio stream also uses `aresample`, `aformat`, `asetpts` and `amix`. |
| `frame` | Scan decoded picture times. Check the staged image contains one frame of the source dimensions and expected codec. | Use `trim` on a steady clip. Otherwise seek near the selected picture, select its timestamp, and check that timestamp at the encoder. Encode PNG or MJPEG and decode the image to `null`. |
| `map` | Optional for source timecode. Read the local source's video rate and start tags from the container, video stream or timecode track. | None. Timeline frame lookup and reading the export's embedded timecode mode use neither tool. |
| `transcribe`, `analyze` with a derived transcript | Read a positive recording duration. Standalone transcription requires it. Analysis can fall back to one extraction window. | Decode the first audio stream and encode mono AAC in ADTS. Analysis can proceed without a derived transcript. |
| `snap`, `analyze --snap speech` | Read the first audio stream's sample rate for the reported precision. | Resample to 8 kHz mono `pcm_s16le`. The `tee` muxer writes `s16le` samples and `framecrc` packet timing to separate pipes. A bounded search also uses `atrim`. |
| `analyze` with a rate from media | Read per-frame timing and the nominal and average video rates to establish a constant frame period. | None for this scan. |
| `analyze` moment screenshots | None for image extraction. | Decode the video, encode PNG with `image2`. The settled-frame search also uses `fps`, `split`, `scale`, `format` and grayscale `rawvideo`. |
| `analyze` contact sheet | None. | Read PNGs, `scale` and `pad` the tiles, pipe RGB24 `rawvideo` and encode the assembled canvas as PNG. |
| `calibrate`, `analyze` on a calibration cache miss | None for calibration. | `lavfi` with `color` and timed `drawbox`, plus `libx264` for a synthetic MP4. |
| Provider smoke and hosted direct-upload fixture generation | None for generating the fixtures. | `lavfi` with `testsrc2` and `sine`, `libx264` and AAC in MP4. The hosted fixture uses faststart. Provider smoke also runs calibration. |

The five local media helpers read self-contained MOV/MP4, Matroska/WebM or
AVI files through the local file protocol. They require a decoder for the
actual source codec and check for constant frame timing from frame zero.
MOV external data references are disabled. [Local media procedure](#310-prepare-and-verify-local-media)

### 1.4 Clone and install

```bash
gh repo clone jchu96/frame-of-mind
cd frame-of-mind
bun install --frozen-lockfile
bun run build:cli
bun run build:web
bun link
```

Without GitHub CLI:

```bash
git clone https://github.com/jchu96/frame-of-mind.git
cd frame-of-mind
```

Verify:

```bash
frameofmind --help
frameofmind --version
frameofmind recipes
```

Expected version:

```text
0.6.20
```

### 1.5 Configure Gemini

Follow [CREDENTIALS.md](CREDENTIALS.md).

Recommended local key entry:

```bash
frameofmind key set
```

The prompt hides the key and atomically updates `GEMINI_API_KEY` in `./.env`
with mode 0600. Use `--env-file <path>` to select another dotenv file.
Non-TTY input is refused. On a clean launch, ordinary commands try the inherited `GEMINI_API_KEY`,
the operator’s key command, then the working folder’s literal `.env` assignment.
For one run without the reader, set `FRAME_OF_MIND_KEY_COMMAND='[]'`. Doctor reports the opt-out. A merged launch with no key then returns `KEY_MISSING`.
A failed reader returns `KEY_REFUSED` with `error.details.reason` set to `key-command` and ends lookup
(a key the provider refused is `KEY_REFUSED` with no `reason`). Run `frameofmind doctor` for the settings
path and permission repair. It never executes the command. The account must own the 0600
regular settings file and its 0700 directory. A linked settings file is refused.
[Credentials](CREDENTIALS.md#set-up-a-key-command) has the setup commands. Native Windows uses the environment
or folder key. WSL supports the reader.
An empty or invalid assignment stops selection. Run `frameofmind doctor` to identify
the selected source. Job start uses only the key in the launch environment.

Node preloads and loaders, including those in `NODE_OPTIONS`, work normally.
Node’s `--env-file` and `--env-file-if-exists`, like bare Bun, allow a file to
supply environment values before entry. Jobs and ordinary commands can use that key.
Doctor reports its source as unknown and prints a next step only when the key is missing.
A missing key with a configured reader gives `Key command unavailable.` (`KEY_REFUSED`
in JSON). With neither a key nor a reader, the consumer returns `KEY_MISSING`.
The reader stays idle because it would inherit the merged environment. To use it,
run the installed Node command without env-file options.

Rules:

- do not paste the key into chat;
- do not commit it;
- do not echo it;
- do not scrape a dotenv file with `grep | cut`;
- prefer a new AI Studio authorization key;
- verify project and billing ownership.

Verify the complete live Gemini boundary with generated media:

```bash
bun run smoke:gemini
```

This explicit maintainer smoke is not part of CI. It creates a temporary
synthetic video, exercises upload, index, detail interrogation, and exact
remote deletion, then removes the local temporary directory. It prints no
provider payload, remote file name, signed URL, or key.

### 1.6 Run preflight

```bash
frameofmind doctor
```

Doctor prints the ffmpeg and ffprobe versions, the media capabilities each
command uses, and any missing encoders, filters or formats. These checks read
the installed tools’ listings. For example, a missing `libx264` disables
`proxy`, `slice` and standalone calibration. Optional analysis features are
listed separately. Doctor also checks the Node version and Gemini key.

```text
ok Node >=22
ok GEMINI_API_KEY (process environment)
Lower-priority sources were skipped.
-- GRANOLA_API_KEY (optional)
ok ffmpeg (optional: screenshots, derived transcript, speech snapping)
ok ffprobe (optional: duration probe, media helpers)
Bluedot MCP: https://app.bluedothq.com/api/v1/mcp
Granola MCP: https://mcp.granola.ai/mcp
Telemetry: off
Artifact root: <platform-specific path>
```

For a missing media tool, check the row for the operation you need in
[FFmpeg requirements by command](#ffmpeg-requirements-by-command).

After an interrupted run, list scratch in the system temporary directory, or
give the real path of the directory containing the media destination or the
settled screenshots. Review the kind, path, byte count, age and owner state
before repeating the same command with `--remove <abandoned-path>`.

```bash
frameofmind doctor --scratch
frameofmind doctor --scratch <directory>
frameofmind doctor --scratch <directory> --remove <abandoned-path>
```

Removal skips links, unmarked folders (including older scratch), live owners
and uncertain process identities. A reused or inaccessible PID can keep an
entry on the list. Each removal reports its outcome. Scratch inspection
works without a Gemini key.

For automation, use `frameofmind doctor --json` and read the top-level `ok`.
The [command-line contract](MCP_TOOLS.md#doctor-report) lists each field and check.
The default scan lists system-temp scratch. Use `--scratch <directory>` for adjacent
scratch and add `--remove <abandoned-path>` to request removal. Only abandoned entries qualify.

### 1.7 Install the agent skill

Both Codex and Claude:

```bash
bun run install:skill -- --target all
```

Restart agent sessions. See [SKILL_INSTALLATION.md](SKILL_INSTALLATION.md).

## 2. Provider authorization

### 2.1 Bluedot

```bash
frameofmind auth bluedot
```

Flow:

1. local callback binds `127.0.0.1:8765`;
2. the default browser opens;
3. operator signs into Bluedot;
4. provider redirects to loopback;
5. tokens are stored under the per-user config directory.

### 2.2 Granola

Before auth, select the intended active workspace in Granola.

```bash
frameofmind auth granola
```

Granola callback uses `127.0.0.1:8766`.

Granola transcript tools may depend on:

- subscription plan;
- workspace settings;
- administrator policy;
- active workspace;
- meeting age/access.

### 2.3 Granola API key

For eligible plans, set the official key locally:

```bash
export GRANOLA_API_KEY="your-key"
```

Use it only with:

```text
--source granola --granola-transport api
```

The API transport requires a documented `not_` note ID. It does not fall back
to MCP and the key is never written to a run.

### 2.4 Local context

No OAuth:

```text
--source file --context-file <path>
```

Accepted text-oriented formats include JSON, Markdown, text, SRT, and VTT. A
JSON file should expose recognizable transcript/title/date keys.

## 3. Standard analysis procedure

Local CLI/Studio analysis refuses known recording durations above `FRAME_OF_MIND_MAX_VIDEO_SECONDS` before transcription, upload, or run creation. The default is `7260` seconds (two hours with one minute of grace). An explicit positive integer limit applies exactly. Unknown durations proceed with the existing fallback.

`FRAME_OF_MIND_DETAIL_CONCURRENCY` (integer `1`-`8`, default `1`) sets how many pass-2 Gemini detail requests the CLI overlaps when `--concurrency` is absent; the flag wins. Results, screenshots, and outcome accounting stay in candidate order. Raise it only within the key's rate limits: each extra slot multiplies request bursts, and per-span token attributes are omitted above `1` because overlapping calls cannot be attributed.

When every detail call fails at generation, limit L starts at most `3 + L - 1`
calls. Admission pauses at three completed generation failures while earlier
results settle in input order; a validated or non-generation failure preserves
the sequential per-candidate isolation policy. In-flight calls are awaited,
not canceled: the detail adapter currently has no abort-signal input. Each
may still spend up to four transport retries. A 429 follows the existing
1/2/4/8-second backoff and counts toward the breaker only after retries are
exhausted. There is no adaptive concurrency or new retry policy. Run cancellation
stops new starts; already-started provider requests may finish. Studio and hosted
callers retain the default of one.


### 3.1 Identify the desired output

```bash
frameofmind recipes
```

Choose:

- issue filing → `issue-review`;
- decision log → `decisions`;
- product/spec input → `requirements`;
- follow-ups → `action-items`;
- implementation planning → `repo-plan`;
- communication, teaching, facilitation, or self-review →
  `communication-coaching`;
- what an explainer video teaches → `teaching-points`.

Read [RECIPES.md](RECIPES.md) when uncertain.

### 3.2 Choose context

The CLI has no fetch-only or transcript-preview command in v0.3. Use the
authorized provider UI, the provider's MCP tools in a compatible client, or an
existing local export to inspect timestamps before a scoped run. Calling
`frameofmind analyze` proceeds from context fetch to upload.

Bluedot meeting/preview ID:

```text
--source bluedot
```

Granola meeting ID:

```text
--source granola
```

Exported/local transcript:

```text
--source file --context-file <path>
```

### 3.3 Choose video

Preferred:

```text
--video /absolute/path/to/recording.mp4
```

The CLI preserves this file.

Bluedot signed URL fallback:

```text
--recording-url <fresh-signed-url>
```

Only use a signed URL in a local shell where history and screen sharing are
controlled. Prefer a local download.

### 3.4 Bound the first run

```text
--max-moments 3
```

Document order is rank. A budget keeps the first eligible rows and reports them
in recording order. The built-in proposer writes its best candidates first,
sorting by importance and then by start time. The default budget is 10.
A candidates file allows up to 10,000 characters for `reason`, 500 for optional `surface`, and 120 for `label`. One overlong field refuses the file with `invalid-candidates`. The grader sees the full reason (or the label when the reason is empty) and surface as context. Items and failure rows keep the submitted proposal.

Use `frameofmind doctor --json` to inspect both keys and compare the three previews under `routes`. With a generic Twelve Labs key, select `--route two-engines` to include it in this run, or set `defaultRoute` in the account settings. Use `--route one-engine` for Gemini alone. When `second-key-missing` appears, the two-engine request ran on Gemini alone. A pending deletion from this account is still retried after a stderr announcement, with zero media bytes. The report also gives `scratchReceipts.path` and `scratchReceipts.readable`. If receipts are unreadable or unsafe, check the files and permissions at that path. The default route uses Gemini, and a chosen Twelve Labs route returns `receipts-unreadable` before sending. The tool leaves the receipts in place. For one recording, run `frameofmind analyze --source none --video recording.mp4 --dry-run` to check which companies receive the selection. When Twelve Labs is selected for an upload over 200 MB, the run names the session’s storage host on its opening lines before sending the recording in pieces. Use `--forbid-twelvelabs-multipart` to require direct upload. An interrupted transfer keeps a pending receipt with the returned expiry. Deletion of its pieces remains unconfirmed even after expiry. Doctor counts these receipts. Choose a time range with `--from` and `--to` to reduce the upload. An explicit route returns `media-limit` and `retryWith` if the selection is too large. The default dual route discloses a switch to Gemini.

After a partial run, inspect the proposer warning and failed and unattempted windows before using the answer. In `library[]`, look for `pending` with a cleanup reason or `unconfirmed` with an unknown creation result. Preserve private receipts for the next start. Avoid attaching run-owned assets to external entities during cleanup. Queue polling uses `--index-wait-seconds`; the default is 900 seconds plus half the selected duration, rounded up.

To grade a finder's file, run `frameofmind analyze --source none --video recording.mp4 --candidates picks.json --grader gemini --json`. Add `--dry-run` to preview the route. For built-in proposals use `--proposer gemini` or omit both the proposer flag and candidates file. Apply `--focus` to the active roles and `--max-moments` to the candidate budget. Read each item's resolved start and exclusive end, including its status and precision, before cutting. [Engine contract](ENGINE_CONTRACT.md)

Use `--max-moments all` to grade up to 1,000 eligible candidates. The first
stdout summary line gives the selected, indexed and dropped counts. Rows beyond
the budget can occur anywhere in the recording. The built-in proposer still
indexes the full video.
“Full video” means the exact operator-selected `--video`, not every recording
available for the meeting.

For a topic- or speaker-scoped request, fetch the timestamped transcript first,
identify every relevant conversational window, and create private derivative
clips before running the CLI. Include collaborators who clarify or complete the
request; do not reduce semantic scope to the named person's airtime. Follow
[ADR 0009](adr/0009-transcript-first-semantic-scoping.md).

Video clipping does not currently clip provider transcript transfer: each
index pass receives the full normalized meeting transcript. Use a bounded local
context file when transcript minimization is also required.

### 3.5 Run by provider

Bluedot issue review:

```bash
frameofmind analyze "<meeting-id>" \
  --source bluedot \
  --video "<recording.mp4>" \
  --recipe issue-review \
  --max-moments 3
```

Granola decisions:

```bash
frameofmind analyze "<meeting-id>" \
  --source granola \
  --granola-transport mcp \
  --video "<recording.mp4>" \
  --recipe decisions \
  --max-moments 3
```

Granola API decisions:

```bash
frameofmind analyze "not_XXXXXXXXXXXXXX" \
  --source granola \
  --granola-transport api \
  --video "<recording.mp4>" \
  --recipe decisions \
  --max-moments 3
```

Local context requirements:

```bash
frameofmind analyze "<stable-local-id>" \
  --source file \
  --context-file "<transcript.vtt>" \
  --video "<recording.mp4>" \
  --recipe requirements \
  --max-moments 3
```

Repository planning:

```bash
frameofmind analyze "<meeting-id>" \
  --source bluedot \
  --video "<recording.mp4>" \
  --recipe repo-plan \
  --focus "Repository example-repo; distinguish requested UX from inferred implementation"
```

In-depth self-review:

```bash
frameofmind analyze "<stable-id>" \
  --source none \
  --video "<recording.mp4>" \
  --recipe communication-coaching \
  --depth deep \
  --model gemini-pro-latest \
  --focus "Compare my stated goal with audience response and identify missed cues" \
  --max-moments 5
```

State the speaker's role, audience, goal, and desired feedback in authorized
context when possible. `deep` uses 1 FPS for the whole-video index and layered
prompting under the current v2/v3 contract. The chosen model runs both passes.
`gemini-pro-latest` is mutable; prefer a stable supported model ID when exact
reproducibility matters.

Video-only analysis:

```bash
frameofmind analyze \
  --source none \
  --video "<recording.mp4>" \
  --recipe issue-review
```

Video-only runs land under a folder named by the recording's digest. Add
`--label "<source title>"` to record a human label in `manifest.json`, head
`analysis.md` and `report.html` with it, and print it after the run path. The
label is never sent to the model.

The core orchestrator and Studio job/projection boundaries support explicit
video-only schema-v3 runs. If a context source is selected, its failure must
fail the run; it cannot silently downgrade to video-only. See
[ADR 0012](adr/0012-explicit-video-only-run-provenance.md).

### 3.6 Align clips

If the video is a clip from the middle of a meeting:

```bash
frameofmind analyze "<meeting-id>" \
  --source bluedot \
  --video "<clip.mp4>" \
  --recipe issue-review \
  --transcript-offset "01:02:47"
```

Offset means: full transcript time corresponding to clip time `00:00`.

If omitted, Gemini estimates it. Review manifest confidence before trusting
nearby transcript excerpts.

Analyze separate windows independently when they use different offsets. Keep
the original recording unchanged and delete only the derived temporary clips
after review.

The transcript offset is separate from the editing timeline. Declare the
sequence location with `--timeline-offset 0` or unsigned seconds up to three
decimals. At a declared `--timecode-rate`, also use whole frames (`86400f`) or
timecode (`01:00:00:00`, or `00:01:00;02` with `29.97df`). Seconds between frame
boundaries are refused with the two neighboring frames: choose the intended
frame explicitly, rather than rounding. Use `--file-clock reel` for a reel.

For default runs read `times.json` schema 2: `entries[].time` and `entries[].timeline` are model
observations with decimal-string seconds, `precisionMs: 1000`, origin and clock.
They have no frames, ticks or timecode, including when a rate is declared.
Markdown, HTML and progress lines retain `≈1 s; model`. The exact declared
offset is separate under `timeline.offset`, with every available form. Use its
frames/rate or ticks for exact transfer. Reading seconds identify the first
whole millisecond inside a frame, not necessarily the exact frame boundary, and
are explicitly marked derived. Do not use them to reconstruct the exact time;
use frames at the rate. If `secondsUnavailable` appears (for example frame 1
at 2000/1), there is no whole millisecond inside that frame. The rate is still
accepted and all other available exact forms remain usable.

With no declared rate, use seconds offsets. Exact values expose milliseconds,
seconds and ticks only; frames and timecode are unavailable. Declare a known
sequence rate, or use the exact `from-media` probe, when video frame forms are
needed. Never infer a rate from a model timestamp. Time of day is not a cut
point; align a time-of-day transcript through its separate transcript offset.
Existing bundles remain valid; update sidecar consumers for schema 2 before
reading new outputs, without relabeling old schema-1 files.
See [Clocks](CLOCKS.md#clocks) for the exact rate forms and `from-media` restrictions.

Run `frameofmind calibrate [--model <id>] [--json]` to refresh the synthetic
flash measurement. Text mode also reports token cost. Analyze normally calibrates on first
use and after 30 days. `--no-calibrate` labels the run unverified. The cache
lives under the platform application-data root's `calibration/` directory;
probe media is temporary and its remote upload is deleted on terminal paths.

When the duration is known, indexing receives only timestamped transcript
lines mapping into `[0, duration)` when an explicit transcript offset is given.
Those lines are rebased to video time. Prose without timestamps remains
unchanged and is labelled `transcript not windowed`. Candidates beyond the
video end are counted in `outOfRange`, before the moment limit; unknown
duration leaves all candidates eligible and the summary says the guard did
not run.

Each candidate set aside before grading is listed in `analysis-outcome.json` under `setAside`, in first-pass order: its number in the first pass, the times it stated (a Gemini moment's `start` and `end` on the clock of the file it was sent; a row's `candidateId`, `startCount` and `endCount`) and a code. `window_outside_recording` means the proposer stated a time that does not exist in what it was sent: Gemini is always sent only the recording or its cut, and the second engine only the cut on a ranged run. A Gemini first-pass reply with such a moment is regenerated once, as any invalid reply is; the job transport does not regenerate. A moment still outside after that is set aside, and the run is `partial`. `window_outside_range` means a caller's file or a library search over whole recordings gave a window outside the range asked for; it is recorded and does not make the run partial. No window is moved into the recording.

### 3.7 Observe progress

For automation, run `analyze --json` and read `runFolder` from stdout. Check
`outcome` even on exit 0. On failure, `error.details.runFolder` locates the
failure manifest when one was published. Progress goes to stderr.

Normal messages:

```text
Uploading recording to Gemini Files API…
Pass 1/2: indexing the whole recording…
Pass 2/2 [1/3] at 00:00:08
Analysis: <run-directory>
2 accepted record(s).
```

`Ctrl-C` requests cooperative cancellation. Frame of Mind finishes the active
provider boundary so it can retain an exact Gemini file identity, then checks
the cancellation signal before continuing. If an upload identity is known, it
attempts exact remote cleanup before returning `Analysis was canceled.` It
also removes its staging directory and any downloaded temporary recording;
the operator-supplied source video remains untouched.

If cancellation arrives after the validated bundle has been atomically
published, the run remains a success: a durable bundle is never relabeled or
removed because a later projection was canceled or failed.

The local Studio executor consumes typed progress events from this same
orchestrator. It must never invoke the CLI and scrape these display strings.

If a later Studio run reports:

```text
Published run could not be added to the review projection.
```

the analysis itself succeeded. Open the returned run directory, validate its
`analysis.json` and `manifest.json`, then retry the explicit projection import.
Do not rerun Gemini merely to repair SQLite or D1.

### 3.8 Inspect local job persistence

The Studio job repository and executor are local-only. Their protected API is
available under `/api/studio/jobs`; the shipped Run composer creates jobs and
the Activity list/detail pages expose bounded progress and state-permitted
recovery actions. Operational tables live in the configured local SQLite file:

```text
studio_job_schema_migrations
studio_analysis_jobs
studio_analysis_job_events
```

These tables contain immutable job configuration, opaque media/context IDs,
digests, state, retry lineage, sanitized messages, and resulting run IDs. They
must not contain media bytes, transcripts, provider payloads, signed URLs,
filesystem paths, or credentials.

Do not copy these tables to D1 or rebuild an active job from `analysis_runs`.
For backup or troubleshooting, stop Studio before copying the SQLite file so
the operational job/event pair is consistent. Media availability must still
be checked against its separate private receipt.

On local worker startup, any attempt left in
`fetching_context` through `cleaning_up` is marked `interrupted`; it is never
silently resumed against an indeterminate provider operation. Queued jobs are
claimed oldest-first and execute one at a time. Normal process shutdown aborts
the active signal and waits for cooperative Gemini cleanup before recording
`interrupted`. A browser close or refresh does not stop the worker.

An `interrupted` attempt requires an explicit linked retry. Do not edit it back
to `queued`, and do not run two local Studio processes against the same job
database. Cancellation and retry use the protected job routes: cancellation
is durable before provider abort, and a new
retry requires the exact retained receipt both at creation and immediately
before execution. Execution atomically leases that receipt as `in_use`, which
keeps the expiry janitor from deleting it, and returns it to `retained` in
cleanup. A release failure gets one immediate retry and emits only the
sanitized `media_lease_release_failed` code; startup media reconciliation is
the final repair path for an abandoned retained lease. An idempotent replay of
an already-created retry does not depend on later media availability. If
cancellation races an indeterminate publication receipt, the attempt remains
`interrupted`; verify whether the run exists before retrying.

### 3.8 Restart recovery

Treat a process restart as a recovery event, not as an automatic retry. The
startup worker applies this matrix before it drains the queue:

| State found in SQLite | Expected recovery |
|---|---|
| `queued` | remains queued and executes oldest-first |
| `fetching_context` through `cleaning_up` | becomes `interrupted` with code `executor_restart` |
| active with cancellation already requested | becomes `interrupted`; the cancellation event and timestamp remain |
| any terminal state | remains unchanged at the job/event contract level |

For every interrupted attempt:

1. inspect the run output root for an already-published bundle;
2. inspect the attempt's sanitized events and terminal code;
3. confirm the retained media receipt still identifies the exact SHA-256;
4. reconnect the provider if authorization expired;
5. use the protected retry action to create a linked attempt;
6. never edit the original row back to `queued`.

The retry gets a new job ID, attempt number, and idempotency key while
preserving the root job ID and immutable input digest. Reusing the retry
idempotency key replays that attempt; it does not create a third execution.

Run the deterministic hard-restart drill after changing job state,
reconciliation, retry lineage, or SQLite lifecycle:

```bash
bun test apps/web/test/studio-job-restart-process.test.ts
```

The drill uses only synthetic metadata. One Bun child commits queued, active,
cancellation-in-flight, and terminal rows, then exits without closing SQLite.
A second child opens the same file, reconciles it, drains the queue, and
creates one explicit linked retry. The parent verifies exact event histories,
no duplicate claims, preserved terminal results, and retry lineage.

The authenticated `/api/studio/jobs` route contracts are registered, bounded,
and configured only after the repository/control/worker singleton starts. A
startup failure prevents Studio from advertising a dead queue. Do not insert
queued rows manually.
Initial execution must own the sealed recording as `in_use`; terminal cleanup
deletes ephemeral staging and returns retained staging to `retained`.
External media deletion returns conflict while that lease is active. The
executor rechecks the current recording SHA-256 before Gemini upload and uses
a separate local-only capability to release ephemeral leased media.
The CLI and the authenticated Local Studio composer are both supported
execution entry points; they share `AnalysisOrchestrator` rather than invoking
one another.

### 3.10 Prepare and verify local media

All five commands run locally. Start with a regular MP4, QuickTime, Matroska,
WebM or AVI file. Probe, proxy, slice and verify need measurable constant frame timing.

```bash
frameofmind probe "take.mov" --decode-check --json
frameofmind proxy "take.mov" -o "upload.mp4" --height 720
frameofmind verify "upload.mp4" --expect-frames 300
frameofmind slice "take.mov" --from 2f --to 26f -o "selection.mp4"
frameofmind verify "selection.mp4" --expect-duration 24f
frameofmind frame "take.mov" --at 2f -o "detail.png"
frameofmind frame "take.mov" --at 00:00:01.500 -o "moment.jpg"
```

Replace the example count of 300 with the count measured on your recording.
`probe` reports `unchecked` until you request a full decode. Duration counts
periods of the primary video. A file start timecode labels its first frame.
The relative source position there is always `0f`. Proxy preserves a validated
label, and slice advances it by the inclusive source start. Conflicting or
unusable tags and wrapped output labels fail verification.

Each command accepts `--json` for one result on stdout. Declare a rate with
`--timecode-rate` when inspecting a one-frame file. At drop-frame-capable
rates, elapsed timecode requires a file label or an explicit mode such as
`29.97df`. Seconds accept up to three decimal places. At 25 fps, `0.041`
lies between `1f` and `2f`. A still gives `1f`. A cut boundary or expected
duration reports the two adjacent frames. The exclusive end is valid for `--to`.

For a still, `--at` accepts seconds or `HH:MM:SS[.mmm]` on both steady and
varying recordings. A steady clip also accepts `Nf` and timecode labels.
Omit `--timecode-rate` on a varying clip. The still shows the last picture
that started by the requested instant, or the first picture if it starts
later. A time at or beyond the end is outside the video. On a varying clip,
`at.count` and `at.tick` give the selected picture's exact source timestamp.

Proxy and slice use software H.264 CRF 28, a 720-pixel default height,
even proportional width, and 64 kb/s mono AAC reference audio. Silent sources
get a silence track. The proxy estimate assumes 0.08 bits per output pixel
per frame, adds the audio allowance over the approximate container duration,
then adds 2% mux overhead. Estimates above 1.8 GB warn on stderr. Predicted
or actual sizes above 2,000,000,000 bytes fail unless you supply
`--allow-oversize` for local use. Upload limits still apply.

Choose a distinct destination. `--force` replaces an existing regular output
only after the staged result passes verification. For dash-prefixed input
names use a path such as `./-take.mov`. Use the resulting file explicitly
with `analyze --video`.

### Running a CLI job

The job commands are experimental and may change or be removed in a later release.

Run jobs with Bun 1.4.4 or a Node runtime with built-in SQLite support for
cross-process locking. When launching the source CLI with Bun, use
`bun --no-env-file src/cli.ts` to use the inherited environment. The job probe
uses FFprobe’s seekable `fd` protocol. Choose existing absolute media and output directories. Keep the grant file
outside both. Its version 1 shape is
`{"schemaVersion":1,"read":["/absolute/media"],"write":["/absolute/output"]}`.
The worker seals the selected recording into private scratch under the output
directory. Keep enough disk space for the recording, audio windows and exports.
Use a fresh UUID generated by the caller for each intentional start.

```sh
frameofmind analyze dry-run /absolute/media/clip.mp4 --json --recipe decisions \
  --out /absolute/output --roots-file /absolute/grant.json \
  --max-media-seconds 600 --max-provider-requests 16 --max-file-bytes 200000000 \
  --allowed-models gemini-3.8-flash --retention run
frameofmind analyze start /absolute/media/clip.mp4 --json --recipe decisions \
  --out /absolute/output --roots-file /absolute/grant.json \
  --max-media-seconds 600 --max-provider-requests 16 --max-file-bytes 200000000 \
  --allowed-models gemini-3.8-flash --retention run --request-id "$request_id"
frameofmind analyze status "$job_id" --json --out /absolute/output --roots-file /absolute/grant.json
frameofmind analyze result "$job_id" --json --out /absolute/output --roots-file /absolute/grant.json
frameofmind analyze cancel "$job_id" --json --out /absolute/output --roots-file /absolute/grant.json
```

Read the admission document through EOF and keep the start process running.
Use `transcribe start` for audio windows, omit the recipe and add
`--transcript-json` when a JSON export is wanted. Use the same family on
subsequent lookups. A result in the active state exits 30 with `JOB_PENDING`.
After a lost provider reply, inspect status before deciding whether to fund a
replacement. For an intentional replacement in the same output folder, pass
`--after-unknown "$job_id"` and a fresh request ID. An unconfirmed deletion
can leave media at the provider until expiry.

### 3.10.1 Analyze or transcribe a source range

Use `analyze --source none --video take.mp4 --from 600 --to 1200` or `transcribe take.mp4 --from 600 --to 1200`.
Both accept seconds, frames and source timecode. On sound-only recordings both commands accept seconds or `Nsamp` at the first audio track's sample rate.
A missing bound uses the start or EOF. Read the used half-open source indices and exact rate from stderr. At 30000/1001 fps, `--from 600` starts at frame 17982.
with a seconds bound moved to its frame, a printed whole second can fall just outside the request; a caller tests ownership against `sourceRange`, never against a printed second.

For a voice recording, pass the file to `analyze --source none --video`. Read whole sample counts and the native rate from the exact bounds. The report says no picture is present and no stills are taken. Picture-dependent operations such as `frame` return `error.details.reason` of `no-video-stream`. On a pre-upload failure the JSON reply carries `error.details.phase` of `prepare` and `error.details.sent` of `false`. If a media request may have started, the upload receipt leaves `sent` absent.

Before a cut, read `frameTiming` in `probe --json`, or `error.details.frameTiming` if exact-rate verification returns `INVALID_RATE`. Analysis and transcription also record it for the original input. A clip can measure steady and still have an odd gap. When `sourceTiming` is present, place edits on the stream clock in `sourceRange`. Whole-file analysis and transcription remain available when a frame grid cannot be proved.

`frames` counts distinct packet presentation times in a measured report. `averageFramesPerSecond` covers the full interval. For each sustained rate, `framesPerSecond` and `gapMs` describe its mean gap and `share` gives its fraction of all gaps. `oddGaps` and `oddShare` cover the remainder. If `varying` is null, read `unread` for the reason and `untimedFrames` for a missing-timestamp count when available.

The three thresholds were set on one clip. Five consecutive gaps establish a rate. More than 1% odd gaps indicate variation only when at least two are odd. A one-tick neighbour that never holds for five gaps can be rounding. The report reads packet presentation times, without using decoded frame times or assessing variation on the sound clock.

Budget time for the local cut. A one-hour 1080p measurement took 1 s for packet timing and 94 s for a full decode.
On `Cutting source [...): whole-file — <reason>`, allow time for the from-zero timing, decode and encode. Local work counts inside wall-clock deadlines.
Check `capabilities --json` for `maxRangeSeconds` (default 7260, override `FRAME_OF_MIND_MAX_VIDEO_SECONDS`). The limit and upload apply to this selection.
Use the manifest or transcription's stderr `Source coverage:` receipt to find the remaining spans. Each range uploads separately.
An item from 595 to 615 s crossing [0,610) and [600,1200) appears in `endFragments` and `startFragments`.
Match the recording digest, exact overlap and content to join those pieces and count 600–610 once. Keep ambiguous matches separate.
A failed one-frame moment retains its exact span even when both labels show the same second. Model support and snap uncertainty appear with the exact position.
Check structured times when prose carries “A time in this text may be on the cut's clock.”

### 3.11 Transcribe

Run `frameofmind transcribe "<recording>" [-o "<directory>"] [--model <id>] [--transcript-language <tag>]`
when you need reusable reference-grade context from the recording's audio.
An adopted contribution supplies this standalone workflow. It uses the same
600-second transcription windows, 15-second lead-in overlap, prompt, schema,
model and merge as the analyze ladder.

For a whole recording, read exact spans and coverage in samples at the first sound
track’s rate when its clock is verified and its start is zero. This also applies
when the recording has a picture. The receipt then says `frameTiming.unread` is
`unavailable`. A sound-only recording says `no picture`.

With a picture present, a nonzero or missing sound `start_pts` keeps the picture
clock. This includes late sound. Such a file still decodes every picture frame,
as does a file whose sound rate or decoded sample continuity cannot be verified.
The same picture scan runs if the sound decoder is unavailable, times out,
exceeds its scan limit or otherwise fails to count the samples.
An empty edit that delays the sound but reports a zero start can leave the tail
outside the planned transcript.

During a fingerprint or a whole-recording decode, stderr prints the applicable
line at the start and every 30 seconds. `BYTES` is the input file size in bytes.
An exact sample count in the sound header needs no decode.

```text
Reading the recording to fingerprint it: BYTES bytes.
Decoding every picture frame to measure its timing: BYTES bytes.
Decoding the sound to count its samples: BYTES bytes.
```

Standalone and derived transcription ask for the original spoken languages,
including switches within a sentence, and instruct the model never to translate.
`Speaker 1`, `[inaudible]` and `[crosstalk]` are format markers for speech in
any language. The CLI and local Studio extract the first audio track. Hosted
Studio sends the resolved media. Live transcription fidelity on real non-English
speech is untested.

On both `transcribe` and `analyze`, pass `--transcript-language <tag>` (for
example, `--transcript-language fr-CA`) to hint at the likely spoken language
in each audio window. Other languages may also be present. The flag reaches
transcription only. Use `--note language=<path>` on `analyze` to give language
instructions to the index and detail analysis prompts. Wrappers must pass
the language hint explicitly. For example,
`frameofmind analyze --source none --video "<recording>" --transcript-language fr-CA`
uses the hint while deriving the transcript from that recording.

The speakers header and optional transcript JSON record the canonical tag as
`requestedLanguage`. An analysis that derives a transcript records it under
`derivedTranscript.requestedLanguage` in the manifest. With a supplied transcript,
`analyze` reports that the hint was unused. Combining the flag with
`--no-derived-transcript` is an error.

- Default output: `<stem>.srt` and `<stem>_speakers.txt` beside the input.
  `--json` adds `<stem>.transcript.json`; its segment times are numeric seconds
  and its clock is `source`. Timing is whole-second reference grade.
  The stdout document lists all three absolute paths, the model, the requested
  language (null when omitted) and the segment and cue counts.
- Pass the SRT to `analyze <stable-id> --source file --context-file "<stem>.srt"
  --video "<recording>"` for repeated recipe runs. The SRT reader strips
  markup-like `<…>` spans. **Literal text fidelity lives in `_speakers.txt`:**
  pass that file as `--context-file` when those spans matter. The header is a
  harmless provenance comment. JSON and speakers retain blank segments.
- SRT cue text flattens line breaks and neutralises `-->`. Blank cues are
  skipped and the remainder renumbered. `blankCues` and `adjustedCues` appear
  in the JSON and terminal summary. A nonpositive cue duration gets a one-second
  SRT end adjustment; JSON preserves original segment seconds.
- The tool measures the whole first audio track once. A window dropping
  more than 600 characters in its lead-in warns.
- A line whose own span holds no measured sound is marked `quiet: true` in the transcript JSON and
  counted in `quietLines`. When the count is above zero, `transcribe` prints
  `note: <n> line(s) sit where no sound was measured.` and derived analysis records the same
  sentence as a run warning. Treat a marked line as worth a look, not as proven wrong: on three real
  meetings recorded from the table, 6 of 215 spoken remarks of three words or more held no measured sound.
- Before uploading, `analyze` and `transcribe` write `retention: provider` or `retention: run` to stderr. Read `retention` and any measured `tokens` (`promptTokens`, `outputTokens`, `totalTokens`) from their JSON success documents.
  For the Gemini breakdown, read `tokenUsage` in `manifest.json`. `usageCalls` lists model sends in chronological order. Group by `call` and look for `attempt` above 1. `resendReason` distinguishes an HTTP status, a missing reply, and a validation repair. `durationMs` measures each send separately. A missing `usage` means the provider supplied no usable counts. Second-engine counts appear only on the individual call. After failure, read both fields in `failure-manifest.json` for usage up to publication. A `no-reply` entry can include a request still open at that point. The JSON error details include `tokens` when measured. The transcript JSON’s `windowStarts` gives the owned source seconds, for example `[0, 600, 1200]` for a 1,500-second recording.
- `--retention provider|run` overrides `FRAME_OF_MIND_UPLOAD_RETENTION`; default
  is `provider`. `--keep-upload` / `--delete-upload` alias those choices.
  Conflicting settings fail before upload. Each kept audio upload is reported
  immediately on stderr with its expiry or `unknown`, including failed jobs.
  `run` attempts deletion for every returned upload, including retry attempts;
  deletion failures are reported as unconfirmed, never silently successful.
- Requires `GEMINI_API_KEY`, `ffmpeg`, `ffprobe`, a readable input and audio.
  Check [§6.20](#620-ffmpeg-unavailable) for media-tool failures. Existing output
  targets fail before upload unless `--force` is given. `--force` never permits
  replacing the input recording itself.
- A failed window gets one retry after 20 seconds. A second failure writes no
  transcript files and exits non-zero; Ctrl-C stops after the current window,
  cleans local temporary audio and exits 130 without publishing. Provider
  exception text and transcript bodies are never printed.
- Transcription adds approximately 32 audio tokens per second, plus output
  tokens, overlap and retries (ADR 0015). The summary reports actual token use
  when the adapter supplies it; provider pricing determines the cost.
- Each output uses a same-directory temporary file, made `0600` before speech
  is written, then atomically published. Without `--force`, a hard link refuses
  concurrent target creation; with `--force`, rename replaces the target.
  Temporary files are removed on failure. Publication is per file, not a
  transaction over the set: a filesystem failure may leave earlier complete
  files, whose paths have already been printed. Resolve permissions and use
  `--force` deliberately for a retry.

These files hold full speech content outside any run bundle. Keep them private,
never attach them to issues or commit them, use OS disk encryption, and delete
only the exact exports you intend to remove. There is no automatic local export
expiry. See [ADR 0025](adr/0025-standalone-transcript-files.md).

### 3.12 Snap record edges to speech

```bash
frameofmind analyze --source none --video take.mov --snap speech --snap-gap-ms 250 --snap-window-ms 1500
frameofmind snap take.mov --at 00:00:21.000 --edge end --other-edge 14 --file-clock source --json
```

Choose a minimum pause of 80–2000 ms and a search radius of 250–3000 ms.
Both flags take whole integers. The defaults above look for at least 80 ms
of speech. Analysis meters the local recording once. The standalone command
seeks around the requested file time. Supply the opposite file time with
`--other-edge` (seconds or elapsed time, like `--at`). A proposed start must
precede that end, and a proposed end must follow that start. Analyze supplies
the opposite candidate edge automatically.
`gapLowerBound: true` means the reported pause extends to the observation limit.

Read the counts over both edges of every validated record, including rejections.
The no-boundary fraction shows how often the search found no permitted edge
beside a qualifying pause (0/0 for an empty run). The median signed shift uses
the nearest-rank 50th percentile over successful snaps. Negative shifts move
the proposed cut earlier. `counts.noisy` counts the noisy subset of successful
snaps. An absent count means zero.

For `ambiguous`, listen to the original range and the listed file-clock
alternatives. These include the refused cut that would invert a record or
worsen overlap. For `no-boundary`, listen around the whole-second model edge.
Listed alternatives would extend the cut across another speech group.
Speech must exceed the local floor by 10 dB for at least 80 ms. The tool then
follows each quiet shoulder out to 1.5 dB above the floor. On the synthetic
bench, noise 32 dB below speech produced no inward error over one 40 ms frame.
The largest outward error there was 84 ms. On a second synthetic bench with noise that moves
(traffic, a drifting room tone) an edge landed up to about 210 ms outside the remark; that is not fixed.
When low sound (rumble, mains hum) raises at least half of the local floors by
8 dB or more, edges and their levels come after a 300 Hz high-pass;
`floorDbfs` and `speechAboveFloorDb` then describe the filtered sound. Other recordings are measured as
before. Real rooms: see the AMI figures in [Clocks and snapping](CLOCKS.md#snapping-to-speech). From a table microphone
about two edges in three have no boundary.

Read `floorDbfs` at the first or last speech window and `speechAboveFloorDb`
for the mean power of the detected speech run in dB relative to that floor.
Below 60 dB, which is any sound with noise under the speech, the snap keeps its time and reports
`noisy: true` with `target.precisionMs: 300`. Otherwise the stated precision
is ±50 ms for audio at 32 kHz or above and ±200 ms at lower or unknown rates.
All measured times use the same 10 ms grid. Uncertainty can span adjacent frames.
An `unavailable` warning means the local decode or its timing could not be
verified. Check ffmpeg and the first audio stream. A standalone unavailable
result sets a nonzero exit status. The reports keep the model range for review.

### 3.13 Map an exported sequence to source frames

Export the timeline and the small video from the same edit. Read the local
timeline (up to 16 MiB) with one of these commands.

```bash
frameofmind map edit.otio --at 100f
frameofmind map edit.otio --at '01:00:02;00' --timecode-rate 29.97df --track 1
frameofmind map edit.otio --at 0f --video export.mp4 --json
frameofmind map edit.otio --source media/take.mov --frame 86500
```

Frame counts and decimal seconds begin at sequence frame zero. Seconds accept
up to three decimals and must fall on a frame boundary. Timecode input uses
the sequence display clock, including its global start. Video track 1 is the
bottom video track. Each row identifies its track. Gaps have no source,
transitions name both neighboring clips, and speed changes and nested
sequences identify the unresolved clip or sequence. Reverse lookup takes
the frame value written in the timeline, including the source start timecode.
A media frame counts from zero at the media reference's available start.

Source paths in the timeline resolve relative to its directory. Give
`--source` relative to the working directory or use the full path in the
forward result. When ffprobe reads an agreeing start tag from local media,
the command also prints source timecode. Otherwise the row explains why
only frames are available.

For sequence timecode, an explicit rate and mode take precedence. Otherwise
the command checks `edit.otio.sequence.json` beside `edit.otio`. Its
ticks per frame must identify a supported editing rate, its zero point must
match the timeline start, and its `dropFrame` must be true or false. The
next source is the exported video's embedded `xmpDM:startTimecode` element
when `--video` is supplied. The reader recognizes the measured 29.97 drop
and non-drop formats. If the mode remains unknown at a drop-capable rate,
the output includes both marked labels. Use a frame count for the lookup
in that case. Results go to standard output.

## 4. Review procedure

### 4.1 Open manifest first

For every run, verify:

- schema version and context mode;
- recipe ID, custom flag, revision, and SHA-256;
- model and media source;
- recording hash;
- analysis SHA-256 and shared run ID;
- remote deletion state;
- artifact inventory.

For a meeting-backed schema-v2 run, also verify the meeting ID, context
provider and transport, transcript hash, and transcript alignment. For an
explicit video-only schema-v3 run, verify `context.mode` is `none` and that no
meeting, provider, transcript, or alignment provenance appears.

### 4.2 Review analysis

Open:

1. `analysis.md` for concise review;
2. `report.html` for visual review;
3. `contact-sheet.png` to scan the screenshots at once (up to the first 100;
   the run warns when more are left off), then `moment-*.png` for frame
   evidence;
4. `analysis.json` for accepted and rejected records.

### 4.3 Human checks

- Is this the intended recording and, for v2, the intended meeting?
- Does the recipe match the desired output?
- For v2, is the transcript offset plausible?
- Is the timestamp supported by video?
- Is every timestamp canonical `HH:MM:SS` and inside the indexed candidate?
- For v2, is the quote exact and owned by the correct speaker?
- Is a URL actually visible?
- Are owner/date/decision status explicit?
- Are implementation implications labeled as inference?
- Was an ambiguous candidate correctly rejected?
- Is private participant information necessary?
- Does a raw provider speaker tag own the text that follows it?
- If attribution was corrected, is the audio/video evidence recorded?
- Does the synthesis distinguish direct request, collaborative clarification,
  and analyst inference?

### 4.4 Publish minimally

Frame of Mind does not publish automatically.

If authorized:

- copy only the necessary record;
- use a source meeting link and timestamp where appropriate;
- remove irrelevant participant data;
- attach one screenshot instead of a whole report when sufficient;
- do not expose local absolute paths;
- do not attach `manifest.json` if hashes/provider metadata are unnecessary.

## 5. Output retention

Default runs live outside the repository.

Retention questions:

- Is there a ticket/spec/decision record that now owns the work?
- Does policy permit storing screenshots?
- Is the HTML report duplicated elsewhere?
- Is a rejected-candidate audit still required?
- Does the output contain participant or customer data?

Delete stale runs through a file manager or exact verified path. Never run a
broad recursive delete against home, application-data root, or repository root.

Hosted D1 projections need an explicit owner and retention period because they
can contain meeting quotes and visible UI text. Frame of Mind does not automate
hosted expiry. Use the ID-validated preview, delete, and verification procedure
in [CLOUDFLARE_DEPLOYMENT.md](CLOUDFLARE_DEPLOYMENT.md#hosted-retention-and-exact-run-purge);
never delete by a partial title or meeting-name search.

## 6. Troubleshooting

### CLI usage refusals

A usage refusal exits 2 in either output mode. With `--json`, branch on `error.details.reason` when `error.code` is `USAGE`. Match range phrases exactly, including spaces and punctuation.

| Where to look | Reasons |
| --- | --- |
| Command or arguments | `missing-command` (plain mode), `unknown-command`, `unknown-option`, `missing-argument`, `excess-arguments`, `missing-required-option`, `missing-option-value`, `invalid-argument` |
| Machine output | `invalid-schema-version`, `duplicate-schema-version`, `force-with-json`, `json-output-not-selected`, `version-arguments`, `help-with-json`, `mcp-with-json` |
| Scratch cleanup | `remove-requires-scratch` |
| Input and context selection | `invalid-source`, `missing-meeting-id`, `missing-video`, `conflicting-video-inputs`, `recording-url-source-mismatch`, `missing-context-file`, `context-file-requires-file-source`, `invalid-context-transport`, `transport-source-mismatch` |
| Analysis settings | `invalid-depth`, `invalid-recipe-file`, `invalid-label`, `invalid-max-moments`, `invalid-concurrency` |
| Engines, candidates and libraries | `invalid-route`, `route-conflict`, `unsupported-engine`, `conflicting-options`, `invalid-candidates`, `candidate-recording-mismatch`, `invalid-library`, `invalid-search-evidence`, `invalid-index-wait` |
| Model, upload and transcription | `invalid-model`, `invalid-retention`, `conflicting-retention`, `invalid-remote-file`, `remote-file-requires-video`, `invalid-transcript-language`, `conflicting-transcript-language`, `invalid-transcript-offset` |
| Reference notes | `too-many-notes`, `invalid-note`, `duplicate-note`, `invalid-note-format`, `invalid-note-file`, `note-too-large`, `invalid-note-encoding`, `binary-note` |
| Clocks, snapping and media commands | `missing-timecode-rate`, `missing-drop-frame-mode`, `missing-timeline-offset`, `invalid-file-clock`, `invalid-edge`, `invalid-snap`, `invalid-snap-gap`, `invalid-snap-window`, `invalid-map-direction`, `verify-expectation`, `missing-output` |
| Job options and grants | `duplicate-job-option`, `invalid-job-limit`, `invalid-file-limit`, `invalid-allowed-models`, `conflicting-job-roots`, `missing-job-roots`. Job retention uses `invalid-retention`. |
| Range bounds | `Invalid range bound.`, `Audio bounds use seconds or Nsamp.`, `Specify the source drop-frame mode or use frames.`, `a bound outside the recording`, `from at or after to`, `a range shorter than the tool can analyse` |
| Range preparation | `A range cannot reuse a remote file.`, `--transcript-offset requires meeting or file context.`, `Range requires a locally verifiable cut.` (see `error.details.frameTiming` when timing was measured) |

### Invalid recipe files

When `analyze --recipe-file` returns `invalid-recipe-file`, `error.details.field` locates the first problem in schema order and `cause` says what to fix. A file with a `charter` field uses the charter shape for this report. All other files use the instruction shape. `otherIssues` counts the additional problems in that shape.

`field` never contains text from the file, only names the schema declares and list positions, such as `charter.exemplars[1].reason`. The path `file` means the whole input. For `unknown-field`, the path identifies the object containing the unknown name.

| `cause` | What to fix |
| --- | --- |
| `not-json` | Supply valid JSON. |
| `missing` | Add the required field. |
| `wrong-type` | Use the expected JSON type. The recipe itself must be an object. |
| `too-long` | Shorten the text. |
| `too-short` | Supply text of at least the minimum length. |
| `too-many` | Remove items from the list. |
| `too-few` | Add items to the list. |
| `not-allowed-value` | Use an allowed value or match the required format. |
| `unknown-field` | Remove or correct an unknown property in the indicated object. |
| `invalid` | Correct another schema violation, such as a duplicate segment definition ID. |

Only the four size causes include `limit` and `actual`, measured in characters for text and items for lists. For text the tool trims, `actual` is the trimmed length. When `field` is `charter` and `cause` is `too-long`, `actual` measures the longer of the two instructions the charter renders, and `limit` is 8,000 characters.

In text mode the CLI prints the same first problem in one sentence, for example `Recipe file is invalid: indexInstruction is too long (8001, limit 8000).`

### 6.1 `frameofmind: Set GEMINI_API_KEY before analysis`

Cause: missing environment variable.

Actions:

1. follow [CREDENTIALS.md](CREDENTIALS.md);
2. set the key in the current shell;
3. run `frameofmind doctor`;
4. do not print the value.

### Provider error classes

CLI provider failures expose a class derived from HTTP status and checked against
structured error status fields, plus the HTTP status when available. Contradictory
HTTP/JSON codes or canonical statuses produce `other`, never key/project advice.
Provider message text is not used for classification.
The same data appears as optional `error.provider: { class, status? }` in
`failure-manifest.json` (schema version 1). Existing records without it remain
valid. No provider message, key, URL, or token is copied into these diagnostics.

| Class | Status | Operator action |
| --- | --- | --- |
| `refused` | 401, 403 | Check key validity and project access. For retained files, use a key from the project that uploaded the file. |
| `not_found` | 404 | Verify the file/resource or model identity. A retained upload may have expired; upload the local recording again. |
| `rate_limited` | 429 | For generation, existing retries have been exhausted; direct uploads do not retry. Check usage, quota and billing; wait for a rate-window reset or adjust quota before rerunning. |
| `other` | Any other status, or none | Check service availability, request configuration and network connectivity. Use the safe status and telemetry code when investigating. |

A 400 remains `other`: the installed SDK exposes no structured invalid-key
reason outside its message. A status alone cannot distinguish quota from billing
or a particular reason for refused access.

If a direct grading call has no HTTP status, the client identifies a network
failure or its own deadline, and a send remains, stderr
prints “The grading call got no reply. Sending it again.” One stalled call can
now cost its full wait twice. A second missing reply ends that generation.
On a `generation_failed` row in `analysis-outcome.json`, read `provider.class`
for the classification above or `no_reply` with `provider.fault: "PROVIDER_UNREACHABLE"`
for that network failure or deadline. An unrecognized stall, a caller cancellation
or an unreadable response with no known status reads `other` and gets no retry.
`sends` counts calls to the client for the failing generation, up to five. For example, `attempts: 1`
and `sends: 2` means the first generation was sent twice.

### 6.2 Gemini returns 400/401 invalid API key

Checks:

- surrounding quotes are not part of the value;
- key was copied completely;
- key is active in AI Studio;
- restrictions permit Gemini Developer API;
- an older standard key is not blocked;
- project has required service access.

Create a fresh AI Studio auth key rather than repeatedly editing an unknown key.

### 6.3 Gemini returns 429

Possible causes:

- rate limit;
- daily/free quota;
- depleted prepaid credits;
- project billing state;
- model-specific allocation.

Actions:

1. read the provider error category without logging the key;
2. inspect AI Studio Usage;
3. inspect approved project billing/quota;
4. reduce candidate count only when token cost is the issue;
5. wait only for genuine rate-window limits;
6. do not retry depleted billing.

### 6.4 Gemini file remains `PROCESSING`

The CLI polls for up to 30 minutes.

The SDK also has finite request deadlines: 20 minutes for the initial upload,
10 minutes for each model generation, and 30 seconds for file status/delete.
The processing loop uses one monotonic 30-minute wall-clock budget rather than
counting polls with unbounded network waits.

Check:

- supported video/MIME type;
- file size under current Files limits;
- stable network;
- provider status;
- video decodes locally.

On timeout, `--retention run` attempts remote deletion; default `provider` retains the recording upload. Do not use retention as a
troubleshooting shortcut.

The production adapter deliberately does not call `@google/genai`
`files.upload()`. It uses Google's documented two-step
resumable protocol, streams the local file, validates the exact Gemini upload
host, keeps the API key in a header, and continues to use the SDK for status,
generation, and deletion.

If an older release returns an empty upload 404, upgrade to the current release
and run `bun run smoke:gemini` with generated media before diagnosing credentials.
If the current release fails, preserve only the sanitized phase/status error
and open a maintainer follow-up.

### 6.5 Gemini model name rejected

Actions:

1. unset an obsolete `GEMINI_MODEL`;
2. verify current official model availability;
3. compare the project/tier;
4. use the documented default;
5. update SDK/model only through the upgrade procedure.

### 6.6 Structured response parse failure

The CLI prints both pass boundaries. If the error names a field that exists
only in an analysis record, such as `where.appUrl`, it occurred during
`Pass 2/2` even if an older CLI's last visible line said it was indexing.

Possible causes:

- model ignored schema;
- unsupported model behavior;
- recipe text was too broad/adversarial;
- SDK/schema conversion regression.

The adapter automatically makes one corrective generation request when the
first response is missing, invalid JSON, or fails strict Zod validation. Its
additional repair feedback contains only sanitized schema paths and issue
codes; it never echoes the rejected value. The same full local schema validates
the second response. There is no third request, coercion, truncation, or silent
field deletion.

An evidence time must be at or after its window's start second and before its
end second. A reply on or past the end second is regenerated once and a
candidate still lost is listed as `evidence_out_of_range` with `attempts: 2`. A
run through the job transport is not regenerated; there such a candidate is
listed with `attempts: 1`. The tool never moves a time into the window.

A timestamp ending in `.000` is normalized to whole seconds because the change
is lossless. A non-zero millisecond timestamp is regenerated, not rounded. An
overlong optional field is regenerated or that candidate fails; it is never
truncated into apparently valid evidence.

If a detail still fails, the orchestrator records a sanitized per-candidate
failure and continues. Review `analysis-outcome.json`:

- `indexed`: all candidates returned by pass 1;
- `selected`: candidates bounded by `--max-moments`;
- `omittedByLimit`: indexed candidates deliberately not interrogated;
- `validated`: schema-valid detail responses;
- `accepted` and `rejected`: recipe disposition among validated responses;
- `failed`: selected responses that exhausted bounded recovery.

`complete` requires full coverage and full validation: zero failed responses
AND zero candidates omitted by the `--max-moments` limit. `partial` means the
run is usable but not the whole story — at least one selected candidate failed
validation, or at least one indexed candidate was never interrogated because
of the limit (any positive `omittedByLimit` prevents `complete`, even when
every interrogated candidate validates). `failed` means at least one candidate
failed and no selected detail validated. Rejected candidates are valid results
and do not make a run partial. A truncated run also emits an
interrogation-stage warning naming the omitted count and the `--max-moments`
remedy.

If the bounded retry also fails:

1. retry with `--max-moments 1`;
2. use a built-in recipe;
3. remove unnecessary focus text;
4. run tests;
5. record a sanitized failure fixture;
6. do not persist raw private model output in an issue.

Gemini accepts only a subset of JSON Schema. The production adapter derives
that subset from the Zod schema, parses every response as `unknown`, and then
validates it against the complete local contract. Sanitized errors identify
only failing field paths and issue codes. The adapter fails closed; it does not
truncate, cast, expose the response, or weaken the durable schema.

On a terminal whole-run failure, the orchestrator attempts exact deletion up to
three times for each upload it does not retain: the recording under
`--retention run`, and always the derived-transcript audio. A recording kept
under the default `provider` retention, or reused with `--remote-file`, is not
deleted and stays until provider expiry. The orchestrator then atomically
publishes only `failure-manifest.json`. The receipt contains sanitized phase/error fields
and one cleanup state:

- `not_obtained` when upload failed before a remote identity was returned;
- `confirmed_deleted`;
- `intentionally_retained` for default `provider` retention or explicit `--keep-upload`;
- `unconfirmed` when deletion did not complete.

If a local cut fails before an upload starts, the CLI reports source coverage on stderr. JSON errors carry the available source fields, empty coverage, `phase: "prepare"` and `sent: false` in `error.details`. This reply is the receipt.

It contains no provider response, error message, transcript, focus text, signed
URL, or local media path. Cancellation remains non-publishing but still attempts
cleanup. If failure-receipt publication itself fails, the CLI emits a sanitized
warning and removes staging without masking the original exception.

### 6.7 OAuth browser does not open

Copy the displayed authorization URL into the intended browser profile.

Check:

- local browser command exists;
- loopback is allowed;
- no remote/headless environment is blocking the flow;
- the terminal remains running.

### 6.8 Port 8765 or 8766 already in use

Identify the local owning process through platform tools. Stop it only if it is
your process and safe to stop. Retry provider authorization.

Do not bind OAuth callbacks to non-loopback addresses.

### 6.9 OAuth uses the wrong account

1. close the CLI;
2. remove only that provider's Frame of Mind token file;
3. use the intended browser profile;
4. re-run `frameofmind auth <provider>`.

Do not delete the whole config directory if the other provider must remain.

Custom MCP endpoints never reuse canonical credentials. They must use HTTPS
and receive an origin-hashed token file. If an endpoint changes, expect a new
authorization flow. Do not copy the canonical token JSON to make it work.

### 6.10 Bluedot meeting is unavailable

Check:

- meeting ID versus preview URL slug;
- intended Bluedot workspace/account;
- meeting access in the Bluedot UI;
- OAuth reauthorization.

### 6.11 Bluedot output-schema duration error

Observed root cause: Bluedot advertised a duration schema that rejected its own
ISO duration value when the MCP SDK used high-level per-tool validation.

The adapter intentionally calls `tools/call` through the raw client request and
validates the MCP envelope. If this error returns:

1. confirm the workaround is still present;
2. capture the advertised schema and sanitized value type;
3. check provider updates;
4. add a contract test before changing behavior.

### 6.12 Bluedot has no recording URL

This is expected for the currently observed `get_meeting` payload.

Use:

```text
--video <local-download>
```

Do not scrape undocumented browser internals or guess storage URLs.

### 6.13 Signed URL rejected

The URL must:

- use HTTPS;
- use the verified Bluedot media hostname;
- survive redirect revalidation;
- return video content;
- remain within size/time limits.

Use a fresh local download instead of weakening host validation.

### 6.14 Granola transcript tool unavailable

Possible causes:

- plan does not include transcript tool;
- enterprise admin disabled scope;
- active workspace is wrong;
- meeting is outside free-plan age/access;
- meeting was not summarized/processed.

Fallback:

1. export/copy the authorized transcript;
2. save it in a private local file;
3. use `--source file --context-file <path>`;
4. retain the Granola meeting ID as the stable local ID if appropriate.

### 6.15 Granola returns the wrong workspace

Switch active workspace in Granola, reauthenticate if needed, and retry. MCP
follows the active workspace.

### 6.16 Granola API key fails

Check:

- `GRANOLA_API_KEY` is present without printing it;
- note ID uses the documented `not_` form;
- the key scope includes the note;
- the note is summarized and transcribed;
- plan/workspace allows API access;
- HTTP 429 rate limits.

Use MCP explicitly when interactive OAuth is preferred. Do not silently swap
authentication paths.

### 6.17 Video and context mismatch

The index pass stops when it determines the video/transcript are unrelated.

Check:

- correct provider meeting ID;
- exact selected video;
- recording is not from an adjacent meeting;
- local context file is correct;
- clip alignment.

Do not override the mismatch without validating identity.

### 6.18 Transcript excerpts are unrelated

Likely cause: clip offset.

Actions:

1. compare clip start with full meeting time;
2. pass `--transcript-offset`;
3. verify manifest;
4. rerun;
5. treat prior transcript-correlated records as invalid.

Offsets are signed transcript-time minus video-time. Use `-MM:SS` or
`-HH:MM:SS` when the transcript begins after the video.

### 6.19 No accepted records

This can be correct.

Review rejected records in `analysis.json`:

- recipe may not match the meeting;
- focus may be too narrow;
- candidates may be ambiguous;
- transcript/video may lack direct support;
- max moments may exclude later items.

Do not weaken rejection criteria solely to produce output.

### 6.20 ffmpeg unavailable

For local `probe`, `verify`, `proxy`, `slice` or `frame` failures, check
`ffprobe -version`, `ffmpeg -version` and the encoders in §1.3. Run
`probe --decode-check` on the original. Unreadable packets, missing or
variable frame timing, timeouts, and decode errors fail the command.
If an interrupted run leaves a hidden `.<destination-name>.fom-lock` directory beside the output, it is safe to remove that directory once you confirm no other `frameofmind` command is writing to that destination.

```bash
frameofmind analyze "<meeting-id>" \
  --source bluedot \
  --video "<recording.mp4>" \
  --recipe issue-review \
  --no-screenshots
```

Add `--no-derived-transcript` when the run supplies no transcript of its own,
so the missing binary produces no warning:

```bash
frameofmind analyze "<stable-id>" \
  --source none \
  --video "<recording.mp4>" \
  --recipe issue-review \
  --no-screenshots \
  --no-derived-transcript
```

Neither failure aborts a run. Without screenshots the accepted records keep
their timestamps and lose their frames; without a derived transcript the
analysis proceeds on recording evidence alone.

Media tools receive only `PATH`, `LD_LIBRARY_PATH`, `DYLD_LIBRARY_PATH`,
`DYLD_FALLBACK_LIBRARY_PATH`, `LANG`, `LANGUAGE`, `HOME`, `TMPDIR`, `TMP`,
`TEMP`, and the locale variables `LC_ALL`, `LC_ADDRESS`, `LC_COLLATE`,
`LC_CTYPE`, `LC_IDENTIFICATION`, `LC_MEASUREMENT`, `LC_MESSAGES`, `LC_MONETARY`,
`LC_NAME`, `LC_NUMERIC`, `LC_PAPER`, `LC_TELEPHONE`, `LC_TIME`.
Windows additionally carries `SystemRoot`, `WINDIR`, `PATHEXT`, `USERPROFILE`;
variable names are matched case-insensitively and keep their original spelling.

The OAuth browser opener additionally receives `DISPLAY`, `WAYLAND_DISPLAY`,
`XAUTHORITY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `XDG_DATA_HOME`,
`XDG_DATA_DIRS`, `XDG_CONFIG_HOME`, `XDG_CONFIG_DIRS`, `XDG_CACHE_HOME`,
`XDG_CURRENT_DESKTOP`, `XDG_SESSION_TYPE`, `DESKTOP_SESSION`, `BROWSER`, and
Windows `ComSpec`. Other variables, including provider credentials, are omitted.
These lists apply to the CLI and local Studio.

A convention check keeps plain process-module access in the shared helper. It
does not detect computed or indirect access; per-site marker tests run the
children to verify the helper environment at each shipped call.

If a tool works in your shell but fails here, report the OS, executable name,
and the **name and purpose** of any required missing variable. Do not include
its value, an environment dump, credentials, media paths, or authorization URLs.
The allow-list must be reviewed before adding a variable; do not forward the
whole environment to work around a failure.

### 6.21 Upload retention and cleanup

If manifest says:

```json
{
  "remoteFile": {
    "deleted": false
  }
}
```

Under default `provider` retention, this is normal: the CLI shows the provider
expiration (or "expiration not reported") and the 2 GB per-file limit.
`--retention run` / `--delete-upload` requests terminal deletion;
`FRAME_OF_MIND_UPLOAD_RETENTION` sets a default overridden by explicit flags.
To delete a kept upload deliberately, or investigate unconfirmed cleanup after
choosing `run`:

1. record the run ID and expiration time;
2. inspect only that run's private `manifest.json` or `failure-manifest.json`;
3. retry cleanup through the exact `remoteFile.name`;
4. never list, share, or broadly delete unrelated files;
5. investigate auth/network errors;
6. do not claim cleanup succeeded.

From the repository clone, with the same `GEMINI_API_KEY` available locally:

```bash
FRAME_OF_MIND_MANIFEST="<absolute-run-directory>/manifest.json-or-failure-manifest.json" \
bun -e '
  import { GoogleGenAI } from "@google/genai";
  const manifestPath = process.env.FRAME_OF_MIND_MANIFEST;
  if (!manifestPath) throw new Error("FRAME_OF_MIND_MANIFEST is required.");
  const manifest = await Bun.file(manifestPath).json();
  const name = manifest.remoteFile?.name;
  if (!name) throw new Error("The receipt has no exact Gemini file name.");
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is required.");
  const ai = new GoogleGenAI({ apiKey });
  await ai.files.delete({ name });
  console.log("Deleted the exact Gemini file recorded in the manifest.");
'
```

Do not rewrite the immutable manifest from `deleted: false` to `true`; record
the later cleanup in the owning incident or work item. If analysis failed
before a manifest/file name existed, the CLI has already exhausted its
identity-scoped retries. Rely on provider expiration and escalate through the
approved account owner rather than listing and deleting by guess.

### 6.22 Staging/temp directory remains

Inspect exact owned names:

```text
frame-of-mind-*
.<run-id>.staging
```

Verify ownership, contents, and age before removal. Never run a broad temp
cleanup.

### 6.23 Skill is not discovered

1. run the installer for the exact agent;
2. verify `SKILL.md` exists;
3. restart the agent session;
4. ensure an unmanaged directory did not block installation;
5. on Windows, distinguish copied skill files from repository symlinks.

### 6.24 A v1 workspace run disappeared after upgrading to schema v2+

This is fail-closed compatibility behavior. Current list/detail queries hide v1
and malformed projection rows rather than attempting to render them as v2.

1. preserve the original v1 run bundle;
2. rerun the authorized source analysis with the current release;
3. import the resulting v2 pair, which replaces the same run ID when retained;
4. verify the v2 detail page and digest;
5. back up, then purge any obsolete exact-ID projection row only when policy
   requires removal.

Never change only `schemaVersion`; that does not create the missing digest,
recipe provenance, or timestamp validation.

### 6.26 Clip clock unverified

`clip clock unverified` means there is no usable measurement for the selected
model, calibration was disabled, ffmpeg was unavailable, or the synthetic
flash response did not identify either clock. Evidence keeps the historical
file-clock interpretation; this label does not establish that interpretation
as correct. Ensure ffmpeg is installed and run `frameofmind calibrate --json`.
An answer near 27 s means absolute, near 7 s means relative, otherwise the
measurement remains unverified. The probe upload is deleted even on failure.

If a cached absolute measurement disagrees with runtime evidence, the run
warns and records the relative-looking response count in `manifest.clock`.
Refresh calibration and inspect the source before relying on those times.
For analysis, a missing ffprobe only blocks `--timecode-rate from-media`; declare the exact
sequence rate explicitly if known. Never approximate a fractional rate.

`from-media` requires the full video to have constant presentation boundaries
and durations from zero, exactly representable in the stream time base. Equal
summary rates do not establish that. Missing, variable, or quantized timing,
and scans exceeding their time limit (60 seconds plus half a second per second
of recording) or 32 MiB, are refused before provider work.

`transcript clock unverified` is separate from clip calibration: a legacy model
alignment could not be represented exactly in milliseconds. Context selection
keeps its historical behavior and original offset; it is not rounded into a
verified clock. `manifest.clock.transcriptClock` is `exact-ms` when conversion
is representable, `unverified` otherwise. Neither value verifies the model's
alignment against the recording.

Explicit numeric transcript offsets supplied through the service/API follow the
same rule before indexing: unrepresentable offsets or mapped times retain the
original transcript, labelled `transcript not windowed` and `transcript clock
unverified`. Exact offsets still window and rebase timestamped lines when the
video duration is known. This does not change CLI offset parsing.

## 7. Security and incident response

### 7.1 Lost or reassigned device

1. revoke Bluedot and Granola sessions/tokens through provider controls;
2. rotate Gemini key;
3. remove or remotely wipe local runs;
4. revoke password-manager/device access;
5. inspect usage and billing;
6. follow organization incident policy.

### 7.2 Signed URL exposure

1. assume bearer access until expiration;
2. stop sharing/logging;
3. invalidate/regenerate through provider if possible;
4. remove it from shell history, logs, or tickets;
5. prefer local video next run.

### 7.3 API key exposure

Follow [CREDENTIALS.md](CREDENTIALS.md):

- replace;
- verify replacement;
- revoke leaked key;
- audit usage/billing;
- remove from git history;
- update every authorized secret store.

### 7.4 Analysis/report exposure

1. identify every shared copy;
2. restrict/delete at destinations;
3. notify data owner;
4. assess participant/customer content;
5. remove unnecessary screenshots and HTML;
6. retain only the incident record required by policy.

## 8. Upgrade procedure

```bash
git status --short
git pull --ff-only
bun install --frozen-lockfile
bun run check
bun run build:cli
frameofmind --help
bun --no-env-file scripts/test-fresh-clone.ts upgrade
```

The linked `frameofmind` command runs this checkout's `dist/cli.js`; a pull
changes nothing it runs until `bun run build:cli` does. `bun run check` also
builds, but only if every earlier step passes, so run the build explicitly and
confirm `--help` prints usage.

The upgrade proof clones the previous release tag (or the current branch's
`origin/main` merge-base), installs it with its frozen lockfile, fast-forwards
that isolated checkout to the current `HEAD`, reinstalls, rebuilds both CLI and
web artifacts, and boots Studio against the same temporary SQLite database.
The authenticated composer request must migrate the legacy local projection
and initialize the current job schema before the script prints:

```text
UPGRADE install=PASS build=PASS studio_boot=PASS migration=PASS
```

Set `FRAME_OF_MIND_UPGRADE_FROM=<ref>` only when validating a specific
supported starting point. The script removes its exact OS-temporary checkout,
database, and Studio staging roots on success and failure.

For a standalone clean-install receipt at the current commit:

```bash
bun --no-env-file scripts/test-fresh-clone.ts fresh
```

macOS and Linux CI run the complete headless Studio boot. Windows support uses
WSL or Git Bash with Bun 1.4.4+ and an LF checkout:

```bash
git config --global core.autocrlf false
git config --global core.eol lf
```

`windows-latest` CI runs `install-only`, which repeats the frozen install,
CLI/web builds, and CLI help check without claiming native Local Studio boot
coverage.

Check pinned/current versions:

```bash
bun pm ls @google/genai @modelcontextprotocol/sdk
npm view @google/genai version
npm view @modelcontextprotocol/sdk version
```

Read official release notes before changing pins.

### Google Gen AI upgrade checks

- constructor/auth;
- Files upload/get/delete;
- file processing states;
- video metadata offsets/fps;
- media resolution constants;
- structured response schema;
- model default availability;
- cleanup behavior.

### MCP SDK upgrade checks

- OAuth provider contract;
- Streamable HTTP transport;
- callback completion;
- tool listing/calling;
- Bluedot envelope workaround;
- Granola argument discovery;
- transport close.

### Dependency advisory note

The exact `sharp` 0.35.5 override clears GHSA-rgj7-g3m4-5g8c and
GHSA-wq5f-xc86-pv6w. Miniflare's latest stable 4.20260730.0 and the Miniflare
alpha bundled with Wrangler 4.129.0 both require vulnerable 0.35.2. Remove the
override after upgrading both parents to supported releases that resolve
patched sharp without it, then rerun the frozen-install audit with CI's Bun
1.4.4. Newer Bun releases can classify this dependency differently under
`--production`, so a host-only audit is insufficient.

The Better Auth 1.7.7 security update requires migration
`0013_better_auth_provider_identity.sql` before deploying the new Worker.
Back up D1, apply all pending migrations locally, and verify the hosted auth
contracts before a remote upgrade. Migration 0013 preserves account data and
user ownership while allowing new accounts without the retired issuer field.
A duplicate `(provider_id, account_id)` aborts migration: review the conflicting
identities; do not delete or merge rows automatically. Rolling back to Better
Auth 1.7.2 requires the reviewed pre-upgrade database backup as well as the old
artifact. See [ADR 0023](adr/0023-better-auth-provider-account-identity.md).

Before applying migration 0013 to a live database, inspect the live schema for
foreign keys from every table to `better_auth_account` and **stop if any exist**:
the table rebuild can cascade-delete referencing rows. The migration-file test
does not establish this precondition for a live database. Take a database backup
before applying the migration. Use `gate-lock bun run check:deploy` for release
validation without deployment. Deploy through
these commands at the committed revision, sibling first:

```bash
gate-lock bun run deploy:hosted workflows
gate-lock bun run deploy:hosted web
```

> [!NOTE]
> `gate-lock` is a wrapper on the maintainers' shared machines that stops two
> heavy gates running at once. It is not in this repository; elsewhere, run the
> command without it.


Only these named targets are accepted; unset `CLOUDFLARE_ENV` in the process
and root dotenv files. Each deploy invocation runs fast/local and the whole hosted lane itself; only
successful checks with unchanged HEAD and source inputs continue to Wrangler.
A failed gate or source change refuses deployment. Tracked edits refuse,
except screenshots regenerated by hosted contracts. This is enforced by
`scripts/hosted-deploy-gate.ts`. It neither reads nor writes deployment success
files: hand-written or old receipts and prior nightly/preflight success cannot
substitute for checks in this invocation.

The pinned MCP SDK currently brings transitive Hono advisories that affect its
static-server path. Frame of Mind does not use that path. Pull-request CI fails a
high or critical advisory in packages shipped in the CLI file; the full production
audit runs nightly. Moderate findings are reviewed and documented.
Do not apply forced audit fixes without reviewing breaking changes.

## 9. Maintainer validation

| Scenario                          | Required                       |
|---|---|
| Build/typecheck/unit tests        | every change                   |
| Bluedot helper contracts          | every adapter change           |
| Granola helper contracts          | every adapter change           |
| Non-zero transcript offset        | every alignment change         |
| Built-in recipe registry          | every recipe change            |
| Custom recipe rejection           | every schema change            |
| Markdown/HTML escaping            | every renderer change          |
| Gemini cleanup success/failure    | every analyzer change          |
| Skill validator                   | every skill change             |
| Installer temporary-home test     | every installer change         |
| Local SQLite import/list/get      | every web data change          |
| Local Nuxt SSR build              | every web change               |
| Synthetic Playwright Studio smoke | every Studio UI/auth change    |
| Cloudflare/D1 Nuxt build          | every web or deployment change |
| Access missing/invalid JWT denial | every auth change              |
| No tracked sensitive artifacts    | every release                  |
| Repository hygiene checker        | every `bun run check`          |
| Fresh clone and Studio boot        | every install or release change |
| Previous-tag upgrade and migration | every migration or release change |

## 10. Release procedure

Use [VERSIONING.md](VERSIONING.md).

Pre-release:

- package/changelog/version aligned;
- README/runbook/architecture current;
- all symlinks resolve;
- skill below 500 lines and validates;
- installer works in temporary home;
- `bun run check` passes;
- audit reviewed;
- `npm pack --dry-run` contains only intended files;
- no credentials, recordings, transcripts, provider payloads, or runs tracked.
- `bun run check:repo-hygiene` passes; run the documented history sweep for a
  new public-release baseline.

For a CLI release, bump the package versions, update the changelog and complete
the release checklist above. Merge the reviewed release PR, then wait for green
CI at the release merge commit on main. Tag that exact commit and push the tag:

```bash
git tag -a vX.Y.Z <release-merge-sha> -m "Frame of Mind vX.Y.Z"
git push origin vX.Y.Z
```

For a version with a pre-release suffix (`vX.Y.Z-beta.N`), the tag job marks the
release as a pre-release and keeps it out of Latest. Plain versions use GitHub’s
default Latest selection.

The tag job checks the package version, builds the standalone CLI and its
third-party notices, verifies their checksums and runs the CLI in an empty
directory before publishing. From a fresh
directory, verify the published files and the commit recorded in the manifest:

```bash
gh release download vX.Y.Z --repo jchu96/frame-of-mind
shasum -a 256 -c SHA256SUMS
node -p 'require("./release.json").commit'
node frameofmind.mjs --version
```

To reproduce the assets, check out the recorded commit in a clean directory
and use the Node and Bun versions in `release.json`. Run
`bun --no-env-file install --frozen-lockfile` followed by
`node scripts/build-release.mjs vX.Y.Z`. Verify the downloaded
`SHA256SUMS` against the files in the new `release/` directory.

## 11. Complete removal

### CLI link

```bash
bun unlink frameofmind
```

### Skill

Remove only exact managed skill directories after confirming marker files. See
[SKILL_INSTALLATION.md](SKILL_INSTALLATION.md).

### Provider tokens

Remove only Frame of Mind's provider token files through a file manager or
exact verified path.

### Runs

Review each known application-data run root and remove only confirmed Frame of
Mind run directories.

### Clone

Delete the repository clone only after confirming it contains no uncommitted
work you need.

## 12. Review workspace

The optional Nuxt workspace is operated independently from video analysis.

Local quick start:

```bash
bun run web
bun run web:import -- "/path/to/run-directory"
```

It binds to loopback and uses `.data/frame-of-mind.sqlite`.

For data model, local backup, imports, and troubleshooting, use
[WEB_WORKSPACE.md](WEB_WORKSPACE.md).

For Cloudflare Workers, D1 migrations, a custom hostname, Access policies,
JWT audience verification, deployment, and rollback, use
[CLOUDFLARE_DEPLOYMENT.md](CLOUDFLARE_DEPLOYMENT.md).

A local agent can read reviewed runs over MCP; see [the next section](#local-mcp-snapshot).
A hosted MCP server is future work: [MCP_ROADMAP.md](MCP_ROADMAP.md).

Removing the clone does not revoke provider OAuth or Gemini keys.

### Local MCP snapshot

1. Create a dedicated directory that you control. On POSIX systems use mode `0700`.
   Use its canonical absolute path, including on systems where a temporary directory is a symlink.
2. Review every public value for this agent, including run and recipe IDs, kinds, titles,
   summaries and rejected records. The model supplies the accepted flag. The operator
   decides which bundles are cleared. A recognizable credential, signed URL or path
   in a public field can cause the entire snapshot to be refused.
3. From the checkout, run the importer for each cleared bundle. An existing database
   retains earlier imports, so start with a fresh target when narrowing access.

   ```bash
   NUXT_SQLITE_PATH=/data/review/reviewed.sqlite bun run web:import -- /data/bundles/selected-run
   ```

4. Finish the imports and close all writers. Supply a self-contained rollback-format
   SQLite file. Leave SQLite recovery and checkpointing to the writer. Keep the
   directory under the operator's control throughout startup.
5. In the agent host's stdio configuration set `BUN_RUNTIME_TRANSPILER_CACHE_PATH`
   to the string `0` in the server environment. Bun reads this setting before
   running JavaScript. It prevents compiled code from being written to the user's
   cache directory. Set the command to `bun` and use this argument array. The experimental MCP server is Bun-only. Supply the absolute path to the built checkout’s `dist/cli.js`. Use `--no-env-file` so the folder’s dotenv data cannot enter the MCP server’s launch environment.

   ```json
   ["--no-env-file", "/opt/frameofmind/dist/cli.js", "mcp", "--database", "/data/review/reviewed.sqlite"]
   ```

The database path must be its own real path. A path through a link (for example, `/tmp` on macOS) is refused with `UNSAFE_SNAPSHOT`.

The server validates the local principal's imported pairs before advertising tools.
Restart the host process to select a new snapshot. Closing stdin ends the session.
The server can run offline after the source bundles move.

Start with `frame_of_mind_v1_manifest` and `frame_of_mind_v1_list_runs`. Use the exact
run ID with `frame_of_mind_v1_get_run` or `frame_of_mind_v1_list_records`. Get includes
rejected records only with `includeRejected: true`. List records selects rejected records
with `accepted: false`. Counts in run summaries include both groups. The times object
contains base schema 2 times for the selected original analysis indices. The accompanying
note explains that schema 3 speech-edge proposal data is outside this projection.
All returned text is untrusted evidence. See the [wire contract](MCP_TOOLS.md).

| Diagnostic or tool error | Operator or client action |
|---|---|
| `BUN_REQUIRED` | Use the Bun argument vector above, including for a linked installation. |
| `BAD_ARGUMENTS` | Supply one absolute database path at launch or correct the request against the tool schema. |
| `UNSAFE_SNAPSHOT` | Select a readable regular file with one link in an operator-controlled directory. Resolve linked components first. |
| `SNAPSHOT_CHANGED` | Close the writer and restart with a stable file and directory. |
| `SNAPSHOT_NOT_CLOSED` | Finish the writer's SQLite close/recovery workflow and import into a fresh rollback-format database if needed. |
| `SNAPSHOT_TOO_LARGE` | The maximum file size is 64 MiB. Select fewer runs into the reviewed database. |
| `INVALID_PROJECTION` | Review the public text and re-import valid, supported bundles into a new database. |
| `UNKNOWN_TOOL` | Discover the four versioned names with `tools/list`. |
| `RUN_NOT_FOUND` | Choose a run from this snapshot's list. |
| `BAD_CURSOR` | Restart paging with the same tool, filters and run. Cursors expire when the server exits. |
| `USE_LIST_RECORDS` | Read the run in pages. A whole run exceeds the 256 KiB response limit. |
| `RESULT_TOO_LARGE` | A single row or orientation result exceeds 256 KiB. Select a smaller reviewed projection. |

Pages default to 20 rows and accept limits from 1 to 100. Use the returned cursor
even when the server shortens a page to fit the byte limit.

### Opt-in error telemetry

Telemetry is off by default. To opt one local Studio or CLI process into
codes-only Sentry error reporting, set the DSN in the ignored `.env` or the
launch environment:

```bash
SENTRY_DSN="<your-public-sentry-dsn>"
bun run studio
```

The Connections page reports **Telemetry: On (Sentry)** or **Off**, and
`frameofmind doctor` prints the same state. When enabled, Frame of Mind sends
only sanitized error codes, job stage and opaque job ID, recipe ID/revision,
model ID, duration, version/mode, and platform. It never sends transcripts,
recordings, findings or analysis output, paths, filenames, meeting IDs, keys or
tokens, request/response bodies, query-bearing URLs, emails, or IP addresses.
Replay, profiling, logs, and user feedback remain disabled.

CLI runs may additionally opt into content-free analysis tracing
([ADR 0022](adr/0022-content-free-analysis-tracing.md)):

```bash
SENTRY_DSN="<your-public-sentry-dsn>"
FRAME_OF_MIND_TRACING=1
# optional, 0–1, default 1
FRAME_OF_MIND_TRACES_SAMPLE_RATE=1
```

With both set, each `frameofmind analyze` emits one `gen_ai.invoke_agent`
transaction with `gen_ai.chat` spans per provider call (transcribe window,
index, per-candidate interrogation) and `analysis.stage` spans for upload and
publish. Spans carry only fixed vocabulary names, provider/model identifiers,
token counts, durations, and the sanitized outcome arithmetic (status plus
candidate counts, so truncation and failure rates are queryable in Sentry's
AI agents views). Prompt, response, transcript, and tool content attributes
are never set and are stripped by construction if a regression adds one. A
DSN without `FRAME_OF_MIND_TRACING=1` stays codes-only errors exactly as
before. Studio and hosted surfaces do not trace.
The current Cloudflare build excludes the Sentry Nuxt module and DSN. Hosted
execution uses a separate strict event port: Nuxt forwards codes/structural
fields over its internal service binding. The reference release keeps hosted
Sentry delivery off. Do not set `SENTRY_DSN` on either Worker unless a
separately reviewed telemetry deployment preserves the codes-only boundary.

Disable telemetry by removing `SENTRY_DSN` from `.env` and the process
environment, then restart Studio or rerun the CLI. No local database or run
bundle contains the DSN or a telemetry payload. The complete boundary and
scrubbing policy are recorded in
[ADR 0017](adr/0017-opt-in-sentry-telemetry.md#disable-telemetry).

### Hosted authentication

The public Worker recognizes `cloudflare-access`, `better-auth`, and
`cloudflare-access+better-auth`. Keep the value explicit whenever hosted
workflows are enabled; unset or unknown values fail closed. The reference
instance uses `better-auth`; its former Access application is deleted. Access
and stacked modes remain compatibility options for other deployments.

For Better Auth modes, apply every D1 migration through
`0013_better_auth_provider_identity.sql`, set
`NUXT_BETTER_AUTH_URL` to the exact HTTPS application origin, and store
`NUXT_BETTER_AUTH_SECRET` as a public-Worker secret. Add
`NUXT_BETTER_AUTH_GITHUB_CLIENT_SECRET` only when GitHub login is enabled. To
enable magic-link email, onboard the sender domain,
add the public Worker `send_email` binding named `EMAIL`, and set
`NUXT_BETTER_AUTH_MAILER_FROM` to its exact sender address. The binding sends
first; `NUXT_BETTER_AUTH_MAILER_ORIGIN` plus the secret
`NUXT_BETTER_AUTH_MAILER_KEY` remain an optional HTTP fallback when no binding
is present. Keep the GitHub client ID, sender, and mailer HTTPS origin as
non-secret configuration. Never use a remote email binding in a local test,
and never place these authentication secrets on the internal Workflows Worker.
Install `GEMINI_API_KEY` on both Workers: the public Worker mints and manages
direct-upload sessions, while the internal Worker performs analysis.

Production accepts at most three magic-link requests per 15 minutes and uses a
conditional D1 update to reserve each approved email for 60 seconds before the
send begins. `MAGIC_LINK_COOLDOWN` means the existing link should be used or
the operator should wait one minute; it must not be bypassed by switching
mailer transports.

Manage app-owned membership through the D1 invite table:

```bash
bun scripts/studio-users.ts --mode better-auth list
bun scripts/studio-users.ts --mode better-auth list-requests
bun scripts/studio-users.ts --mode better-auth add "<email-address>"
bun run approve "<email-address>"
bun scripts/studio-users.ts --mode better-auth deny "<email-address>"
bun scripts/studio-users.ts --mode better-auth remove "<email-address>"
```

Set `FRAME_OF_MIND_WRANGLER_CONFIG` and `FRAME_OF_MIND_D1_DATABASE` for the
target account. Commands default to remote D1; set
`FRAME_OF_MIND_D1_LOCAL=1` only for an isolated local rehearsal. The legacy
`scripts/access-users.ts` entry remains Access-only. In stacked mode, manage
both the outer Access group and the Better Auth membership list.
`add` pre-approves an email. GitHub-authenticated people without approval are
confined to the request page; `approve`, `deny`, and `remove` record a state
transition instead of deleting the audit row. Set `NUXT_ACCESS_REQUEST_NOTIFY`
to the maintainer destination for one request notification, or leave it unset
to record requests without sending mail. `NUXT_ACCESS_REQUEST_PENDING_CAP`
defaults to `200`; when that many rows remain in `requested`, new applicants
receive `429 access_request_capacity_reached` until a maintainer transitions a
row.

### Hosted access administration

Set the public Worker variable `NUXT_MAINTAINER_EMAILS` to the comma-separated
emails that may open `https://<hostname>/admin/access`. Values are trimmed and
lowercased. Leaving it unset, empty, or whitespace-only creates zero
maintainers and makes the page plus `/api/admin/*` indistinguishable from
unknown routes. A listed email must also have approved Better Auth membership;
Access identities, service principals, and unapproved sessions never receive
the capability.

The page groups Pending, Members, and Revoked rows. It can approve, deny,
revoke, and re-approve through the same transition rules as the CLI. It refuses
to revoke the last approved member and does not offer self-revocation. These
actions record the maintainer email and timestamp in `actioned_by` and
`actioned_at`. They do not send requester email.

There is no role-management endpoint. To add or remove a maintainer, edit
`NUXT_MAINTAINER_EMAILS` in operator-owned Worker configuration and redeploy.
The CLI remains available for every membership action and is the recovery path
when the allowlist is empty or the admin page is otherwise dark:

```bash
bun scripts/studio-users.ts --mode better-auth list
bun run approve "<email-address>"
bun scripts/studio-users.ts --mode better-auth deny "<email-address>"
bun scripts/studio-users.ts --mode better-auth remove "<email-address>"
```

CLI transitions record `actioned_by='cli'`. Admin POST requests require JSON,
an exact same-origin `Origin`, and `Sec-Fetch-Site: same-origin`; absent headers
are rejected. Better Auth cookies remain HttpOnly, SameSite=Lax, and Secure on
HTTPS, but the cookie setting does not replace those explicit CSRF checks.

In Better Auth modes, anonymous HTML page requests redirect to
`/sign-in?next=<same-origin-relative-path>`. The page offers GitHub OAuth and a
magic-link form. If the mailer is not configured, the form reports that email
sign-in is unavailable without exposing configuration details; GitHub remains
available. API requests, including `/api/session`, continue to return a JSON
403 with `better_auth_session_missing`. The stacked mode still requires a
valid Access assertion before any sign-in page or auth endpoint is served.

The required Better Auth PR check covers HTTP access and revocation. Release
validation also runs the hosted lane, covering Cloudflare Access HTTP and
Workflows, media, auth modes, the Access browser journey and adversarial tests,
and release rehearsal. Run both checks before release.

```bash
bun run check:auth-contract
bun run check:deploy
```

Session cookies are HttpOnly, SameSite=Lax, Secure on HTTPS, and cached in a
signed cookie for five minutes. Account revocation can therefore take up to
five minutes to reach a cached request; remove the invite/session and outer
Access membership where applicable, then wait through that bound before
calling revocation complete.

### Hosted spend and telemetry controls

Task 5a is deployed on the reference instance. Apply D1 migration
`0005_hosted_spend_telemetry.sql` as part of any new reviewed hosted release.
The public Nuxt Worker reads these runtime values; the shown defaults are safe
global defaults for a newly seen principal and never overwrite an existing
principal-specific D1 cap:

| Variable | Default | Purpose |
|---|---:|---|
| `NUXT_HOSTED_SPEND_PRINCIPAL_CAP_UNITS` | `10000000` | initial per-principal estimated-token ceiling |
| `NUXT_HOSTED_SPEND_VIDEO_TOKENS_PER_SECOND` | `300` | conservative default-resolution video rate |
| `NUXT_HOSTED_SPEND_PROMPT_OUTPUT_HEADROOM_PER_CALL` | `8192` | versioned text/output reserve per planned call |
| `NUXT_HOSTED_SPEND_MAX_INTERROGATION_CALLS` | `5` | enforced interrogation-call maximum in the reserved call graph |

The 300 tokens/second figure follows Google's current
[Gemini video understanding guidance](https://ai.google.dev/gemini-api/docs/video-understanding).
If duration, rate, headroom, call graph, cap state, or estimate is invalid, job
creation fails closed. Cap exhaustion returns
`principal_spend_cap_exceeded` before dispatch, so no Workflow instance is
created. If some allowance remains but the recording estimate cannot fit,
creation instead returns `spend_estimate_exceeds_remaining_allowance`. Linked
retries reserve the immutable prior attempt plan. Terminal
cleanup commits provider usage when every billable claim has a usage receipt;
otherwise it commits the full reservation rather than understating spend. The
`hosted-video-v2` plan initially reserves both possible structured generations
(initial plus schema repair) for every video-bearing step. Immediately before
each real transport retry, D1 atomically extends the same reservation by one
generation budget; a cap or CAS loss prevents the retry. A retry without a
usage receipt keeps settlement on the full-reservation fallback. If observed
usage still exceeds the reservation, the attempt becomes
indeterminate with `spend_actual_exceeds_reservation`, publication is blocked,
and committed spend is capped at the reserved amount. A failed or canceled
attempt with zero provider claims releases its reservation.

The authenticated `POST /api/hosted/spend/janitor` route is available only in
the hosted build. It is principal-scoped and idempotently settles reservations
left in `reserved` when their attempt is already terminal or their sealed media
receipt has expired. Zero-claim rows are released; rows with incomplete usage
commit the full reservation. Run it through the same authenticated principal
as the affected hosted activity. A second invocation should report zero
changes.

The authenticated `POST /api/hosted/media/janitor` route is the companion
upload cleanup pass. Invoke it per affected principal. It queries and deletes
expired finalized Gemini Files and marks cleanup failures for the next pass.
For an upload that never finalized, Gemini exposes no File name or documented
session-revoke operation; the janitor marks D1 `abandoned`, refuses any later
seal, and relies on the provider session TTL instead of reporting a false
deletion failure. It skips a freshly claimed seal; only a seal stuck beyond the
bounded grace interval is eligible. Success returns an `abandoned` count, and
an immediate replay should return zero.

`GET /api/hosted/media?state=open` is principal-scoped recovery for lost
tab-local state. The Recording step offers Resume (after querying Gemini's
authoritative offset) or Discard. Page exit and hidden-tab transitions issue a
best-effort keepalive DELETE, but operators should expect the recovery list to
remain the fallback when a browser cannot deliver it.

Future telemetry enablement requires a separately reviewed secret-custody
expansion. If approved later, `SENTRY_DSN` belongs only on
the internal Workflows Worker; optional `SENTRY_ENVIRONMENT` and
`SENTRY_RELEASE` values must remain structural identifiers. Never put the DSN
or hosted spend values in browser state, committed Wrangler files, or
per-user source code.

Verify both controls before any release:

```bash
bun test apps/web/test/hosted-workflows.test.ts apps/web/test/hosted-telemetry.test.ts
bun run test:hosted-workflows-http
bun run test:hosted-media-http
```

The hosted commands must print `HOSTED_SPEND_CONTRACT PASSED`,
`HOSTED_RETENTION_CONTRACT PASSED`, and `HOSTED_EVIDENCE_CONTRACT PASSED`, and
confirm the telemetry contract accepts codes/structural fields while rejecting
content.

### Access compatibility canary

The automated deployed canary currently exercises only Access compatibility
deployments. It is not the canary for the Better Auth reference instance,
whose Access application was retired. Before expanding traffic on an Access
deployment, keep hosted creation disabled and run:

```bash
FRAME_OF_MIND_CANARY_URL="https://<YOUR_HOSTNAME>" \
CF_ACCESS_CLIENT_ID="<service-token-id>" \
CF_ACCESS_CLIENT_SECRET="<service-token-secret>" \
bun run test:e2e:canary
```

Require `CANARY ...=PASS` for the unauthenticated 302, deliberate service-token
403 on `/api/runs`, sanitized `/api/session` shape, disabled hosted pages
returning 404, `/api/health`, and the static favicon. The command is not part of
`bun run check`; missing URL or token input must print `CANARY environment=SKIP`.
Pointing the URL at an unprotected local Studio must fail the unauthenticated
302 check. Keep the token only in the release shell and never paste it into the
receipt.

### Hosted release enablement and canary

The generic committed example builds hosted routes but keeps
`NUXT_HOSTED_WORKFLOWS_ENABLED=false` as a safe starting point. The reference
instance sets it to `true`. The deterministic `hosted-entry.mjs`
delegates to Nitro and contains no upload interception. Do not enable the
runtime flag until the direct-upload and Workflow contracts both pass.

Release preparation:

1. Run `gate-lock bun run check:deploy`; require `CHECK_DEPLOY status=PASS`,
   `HOSTED_RELEASE_REHEARSAL PASSED` and every hosted contract receipt.
2. Record the hosted media session cap, declared-size ceiling, upload TTL, and
   retained-media days. Stop
   if the ceiling exceeds the current provider or approved product policy.
3. Export D1 to private storage and record only the export checksum in the
   release receipt. D1 has no down migrations.
4. Configure the private `RETAINED_MEDIA` R2 binding plus matching object-delete
   and incomplete-multipart lifecycle rules. Require no public bucket domain.
   Dry-run the sibling and public Wrangler configurations. Require the module
   entry, `DB`, `ASSETS`, `RETAINED_MEDIA`, `HOSTED_WORKFLOWS`, and
   `HOSTED_WORKFLOW`, with no `100329`.
5. Install `GEMINI_API_KEY` as a secret on both Workers, deploy the sibling
   first through `gate-lock bun run deploy:hosted workflows`, then the public Worker
   through `gate-lock bun run deploy:hosted web`.
   Each invocation reruns both gates. Keep the runtime flag false. Verify
   authenticated requests to `/api/hosted/jobs`, `/api/hosted/media`, and
   `/hosted/activity` all return 404. Record status codes only.

After the Phase 2 upload gate passes, a reviewed canary may set
`NUXT_HOSTED_WORKFLOWS_ENABLED=true` in the ignored public Wrangler config and
redeploy the public Worker. Use one generated, non-sensitive recording and one
allowlisted test principal. The canary receipt contains no resource IDs and
records only:

- creation and final HTTP status codes;
- terminal job stage and publication success;
- `hosted_cleanup_succeeded` plus `cleanup_completed=true`;
- reservation state, `actual_units <= reserved_units`, and reconciliation
  code; and
- foreign-principal lookup status 404.

Prove the cost cap separately before expanding access: lower only the canary
principal's D1 cap below the immutable estimate, submit the same generated
input, and require HTTP 429 with `principal_spend_cap_exceeded`, zero new
attempts, and zero new Workflow instances. Restore the reviewed cap, invoke
the principal-scoped spend janitor twice, and require the second invocation to
report zero changes. Do not paste principal, media, attempt, Workflow, Gemini,
or run IDs into the release receipt.

Rollback on any failed condition: set the runtime flag false and redeploy the
public Worker, then dry-run and redeploy the previous known-good artifact. Use
a forward repair migration when possible. If schema recovery is required,
restore the pre-migration `wrangler d1 export` into a replacement empty D1,
verify counts privately, and repoint both `DB` bindings together. Never invent
or run a down migration.

### Local Studio Home, Connections, and analysis composer

Launch the authenticated local configuration surface:

```bash
cp .env.example .env
# Populate GEMINI_API_KEY and optionally GRANOLA_API_KEY.
bun run studio
```

Operational expectations:

- Studio opens the one-time loopback URL in the default browser;
- the URL lands on an inert fragment-exchange page; every data-bearing page
  and API requires the resulting HttpOnly session;
- Home shows active jobs, five recent completed runs, and sanitized provider
  presence without introducing a dashboard-only data store;
- Studio-enabled pages share the responsive sidebar; ordinary review and
  Cloudflare builds retain the existing SSR review header;
- do not paste or share that URL while its fragment is present;
- restarting Bun invalidates the session and all temporary keys;
- environment values take precedence over keys entered in the page;
- temporary keys are process-memory only;
- OAuth tokens remain in the CLI's private exact-resource files;
- the Connections API never returns secret values;
- the Connections page discloses whether opt-in codes-only Sentry telemetry is
  on or off without returning the DSN;
- the Recording page stages authenticated resumable media locally;
- the Intent page selects one canonical built-in recipe or validates strict
  custom JSON before saving recipe, optional focus, and model in session
  storage; built-in drafts pin the selected catalog revision;
- Home and all three composer sections read one readiness coordinator:
  Recording and Intent are required, while Context is optional and explicit;
- the local API stages optional bounded context separately from recordings;
- selecting or dropping a recording does not start local staging or contact
  Gemini;
- one local durable job runtime starts with Studio and backs the protected
  `/api/studio/jobs` routes;
- the authenticated Run page revalidates all composer receipts and creates or
  replays one job through `POST /api/studio/composer/jobs`;
- the Activity list and detail pages read that existing bounded job API,
  preserve the last good read after polling errors, pause in hidden tabs, and
  keep the visible list live while stopping detail polling at a terminal job;
- elapsed and relative times refresh on that same poll tick; terminal elapsed
  time stops at the terminal transition, and progress shows counts only when an
  event supplies a real numerator and denominator;
- Activity actions appear only when the current job, media, connection, and run
  state permit them.

Home refreshes its three status sources when opened and through its Refresh
action. If one source fails, its section reports that failure without
displaying credential or provider payload details. A newly imported run should
appear after returning Home; if it does not, use Refresh once, then inspect the
local server log and `GET /api/runs` before touching SQLite. The portable run
bundle remains authoritative.

If the bootstrap link fails, stop the process and run `bun run studio` again.
An invalid or replayed link shows **Launch link expired** without opening Home
or requesting run, job, or connection data.
If automatic browser opening fails, stop Studio and rerun with
`FRAME_OF_MIND_STUDIO_PRINT_URL=1`. This opt-in fallback prints a sensitive
one-time bearer URL; do not record or share it. Do not reuse an old link:
bootstrap capabilities are one-use.

If a provider status fails, verify that its custom MCP URL is a valid HTTPS URL
and use the provider's connect or verify action. **Verify OAuth** checks an
existing token; it does not switch accounts. Follow section 6.9 to change the
provider identity. Public diagnostics may include the sanitized failure code,
never the endpoint query, authorization URL, token, or key.

`bun run web` remains the unauthenticated loopback completed-run viewer.
`frameofmind analyze` remains available for direct CLI execution. Local Studio
now exposes deliberate job creation through the Run receipt; it accepts exact
unexpired local context receipts and explicit video-only intent but still
rejects custom recipes until their separate staging contract is implemented.

Open **Intent**, **Context**, or **Recording** in any order. A page refresh
restores only typed browser drafts and opaque receipts; it never restores a
`File`, provider response, transcript, credential, or prompt catalog. Home's
primary **New analysis** action routes to Intent until Intent is ready, then to
Recording until media is sealed, then to Context until enriched or video-only
intent is committed, and finally to the Run receipt. Context remains
order-independent, but the final Start action fails closed without an explicit
committed choice.

On **Intent**:

1. Select one keyboard-accessible built-in recipe card. Labels and
   descriptions come from the protected `/api/studio/recipes` projection; the
   projection never returns recipe instructions.
2. Optionally add a focus note of at most 10,000 characters.
3. For a custom recipe, paste instruction-only JSON and select **Validate
   custom recipe**. Unknown keys, charter fields, and schema errors fail before
   any browser save. Studio accepts a valid custom recipe as a draft but cannot
   run it until the custom-recipe staging contract exists.
4. Open **Advanced model selection** to verify the current default model. No
   provider key or secret is displayed there.
5. Select **Save intent**. The
   `frame-of-mind:studio:intent-draft` value contains exactly `recipe`, optional
   `focus`, and `model`; a built-in `recipe` contains its `id` and `revision`.

On **Run**:

1. Resolve every **BLOCKED** item through its Intent, Context, or Recording
   link. A missing, expired, unreadable, or uncommitted Context never appears
   as video-only in the browser composer. The authenticated local route accepts
   an explicit `{ mode: "none" }` as caller intent; `deriveContext` and
   `buildComposerPayload` are the creation-time guard against inventing it.
   For an absent or uncommitted Context, **Continue without context** commits
   that same explicit recording-only receipt and re-evaluates Run in place;
   **Open context** remains available for enrichment. This action is not shown
   for an expired or unreadable enriched-context receipt.
2. Verify the sealed recording size and SHA-256 prefix, exact context identity,
   pinned recipe revision, optional focus, model, and staging retention
   deadline. The retention choice was locked when staging began; Run cannot
   extend it. If the live retention receipt cannot be converted or the Run
   retry key cannot be stored, retention reads **Unavailable** beside the live
   server expiry and **Start analysis** remains disabled.
3. Read the plain-language Gemini Files transfer and cleanup disclosure.
   Enriched execution resolves and normalizes context during
   `fetching_context`, before recording upload. Context failure terminates the
   job and cannot authorize a video-only retry.
4. Select **Start analysis** once. The browser persists only
   `frame-of-mind:studio:run-draft` with `{ idempotencyKey }`; Run recomputes
   retention from the live media receipt on every mount. A network retry
   reuses that key, so it cannot insert a duplicate job. Reusing the same key
   with different input is rejected as 409 `idempotency_conflict`; it never
   creates or replays a different job. Run then links Home to the job that may
   already exist and offers **Start a fresh receipt**; that explicit action
   replaces only the Run key, preserving Intent, Context, and Recording.
5. A 201 create or 200 replay clears all composer resume hints and returns Home
   with a success notice naming the durable job ID. A 409/422 keeps every draft
   and links the sanitized recipe, context, or media failure to its section.

On **Activity**:

1. Open **Activity** from the sidebar, Home's Active jobs card, an active Home
   row, or the post-create success notice.
2. Confirm the job appears under **Active**, **Finished**, or **Needs
   attention**. Each row shows the recipe, creation time, current stage in
   plain words, and relative last activity; its group derives only from the
   durable job stage.
3. Open the row to inspect its ordered transition timeline. Progress messages
   remain nested under their stage; cancellation requests, warnings, and
   cleanup outcomes remain separate timestamped rows. No completion percentage
   or progress bar is inferred.
4. The detail offers only actions allowed by the current receipts and state:
   **Cancel** for active unpublished work; **Retry** for failed or interrupted
   work whose retained recording still matches; **Reconnect Bluedot** or
   **Reconnect Granola** for that provider's connection failure; **Re-import
   results** when completed results are absent from the review workspace; and
   **Retry cleanup** only after local recording deletion failed. Each action
   confirms in the page and remains disabled while its request is running.
   Active list rows expose **Cancel** only.
5. A retry creates or replays a linked attempt and opens that attempt. Provider
   recovery opens Connections with the provider selected and returns to the
   original detail. Re-import reads the existing completed run files; it never
   reruns analysis. Cleanup retry reports the media adapter's actual result and
   never claims deletion early.
6. Expand **Technical details** for allowlisted codes, timestamps, stage
   durations, provider/recipe IDs, retention, and cleanup state. **Copy support
   receipt** writes the same v1 plain-text allowlist through the Clipboard API;
   if clipboard access is unavailable, copy the selected visible fallback
   text. `GET /api/studio/jobs/:id/support-receipt` returns that same receipt
   only inside the current local Studio session. Never add transcripts, paths,
   URLs, tokens, emails, meeting IDs, or raw provider errors to this contract.
7. For a succeeded job, use **Open completed run**. Failure banners show only
   the sanitized operator message and permitted recovery controls. Raw provider
   payloads/errors, paths, keys, transcripts, and media identifiers are not
   shown.
8. If automatic refresh fails, the last good result remains visible with a
   notice. Use **Refresh** once. A hidden browser tab pauses polling. While the
   Activity list is visible it keeps polling every three seconds, even when it
   is empty or all jobs are terminal; a terminal detail stops automatically.

The accepted boundaries and phased plan are in the
[ADR log](adr/README.md) and
[Conductor track](../conductor/tracks/local-studio_20260726/).

### Local Studio maintenance

Studio starts one maintenance controller after the durable worker is ready and
before the job API is exposed. The controller first builds a pure dry-run plan
from the job repository plus the media and context staging inventories, applies
its stale-job compare-and-swap actions first, and rebuilds a cleanup-only plan
only after a stale transition succeeds. It then starts a non-overlapping
interval. Nitro shutdown cancels the timer and waits for an active run.

The defaults are deliberately conservative:

| Variable | Default | Meaning |
|---|---:|---|
| `FRAME_OF_MIND_MAINTENANCE_INTERVAL_MS` | `900000` | scheduled-run interval; set to `0` to disable scheduled runs while retaining the startup run |
| `FRAME_OF_MIND_MAINTENANCE_ORPHAN_GRACE_MS` | `86400000` | minimum age before an unreferenced Studio staging receipt is orphaned |
| `FRAME_OF_MIND_MAINTENANCE_STALE_JOB_MS` | `86400000` | inactivity horizon before a nonterminal, unpublished job without a recent worker heartbeat is interrupted |

Every plan action carries an opaque sanitized ID and a fixed reason code. It
may remove an expired Studio media/context copy, remove an old unreferenced
Studio copy, or atomically append `maintenance_stale_job` warning evidence and
mark an inactive job `interrupted`. Replays are idempotent. Action logs contain
only a code and opaque ID; errors never add a path, file name, transcript,
provider payload, or source content.

These are hard deletion gates:

- an operator-selected local recording is outside the staging inventory and is
  never a maintenance target;
- a retained staging receipt whose server-owned expiry is still live is never
  deleted, even when no job references it;
- every nonterminal job remains a context/media reference owner until its
  stale-job compare-and-swap succeeds;
- every media receipt currently marked `in_use` is preserved, even if it was
  not in use when the plan was built;
- a job with a published run receipt is not stale-terminalized.

The worker has concurrency one, so its one recent heartbeat is process-liveness
evidence for every queued sibling. An old queued job is eligible for stale
interruption only when no worker heartbeat is recent. Active non-queued jobs
still require their own recent heartbeat. If a planned stale transition loses
its stage/update compare-and-swap, no follow-up cleanup is planned for that job.

Use the session-protected, local-only diagnostic read without applying it:

```text
GET /api/studio/maintenance
```

The response contains the current dry-run `plan` and the last applied run's
sanitized counts/failures. It is `no-store`, unavailable without the per-launch
Studio session, and absent from the Cloudflare artifact. Home renders one line
(`Maintenance ran …, removed …`) only when the last run changed something.

### Local Studio media staging

The default staging root is private per-user application data:

- macOS: `~/Library/Application Support/Frame of Mind/staging/media`;
- Linux: `${XDG_DATA_HOME:-~/.local/share}/frame-of-mind/staging/media`;
- Windows: `%LOCALAPPDATA%\Frame of Mind\staging\media`.

`bun run studio` also keeps its SQLite job/run database in per-user
application data by default:

- macOS: `~/Library/Application Support/frame-of-mind/studio.sqlite`;
- Linux: `${XDG_DATA_HOME:-~/.local/share}/frame-of-mind/studio.sqlite`;
- Windows: `%LOCALAPPDATA%\Frame of Mind\studio.sqlite`.

Set `NUXT_SQLITE_PATH` to override that location. A relative override is
resolved from the process working directory, so prefer an explicit absolute
private path for regular use. The database stores job receipts, sanitized
events, and completed-run projections—not recordings, paths, transcripts,
provider payloads, or credentials.

Set `FRAME_OF_MIND_OUTPUT` to an absolute private directory to override the
Studio run-bundle root. Relative Studio output roots fail startup so generated
meeting artifacts cannot silently land in the public checkout.

For isolated testing or an alternate private volume, set an absolute path
outside the checkout before launch:

```bash
FRAME_OF_MIND_MEDIA_ROOT="/private/path/frame-of-mind-media" bun run studio
```

Do not place this root in the repository, a shared synchronized folder, or a
world-readable directory. The server creates user-only session directories on
POSIX systems. It reserves the declared recording size plus a free-space
margin before creation, enforces a 2 GB maximum, and records only opaque IDs.

Browser procedure:

1. Open **Recording** from the authenticated Studio sidebar.
2. Choose or drop one authorized MP4, MOV, M4V, or WebM.
3. Review the local-storage and future Gemini-transfer disclosures. Selection
   alone performs neither transfer.
4. Choose **Ephemeral** or **Retained**. Retained media may last one hour, one
   day, or seven days and is still private local application data.
5. Select **Stage locally**. The visible byte count advances only after the
   server durably records a part receipt. Before create, the browser reads the
   file in bounded parts to bind that exact recording to the upload session.
6. Use **Pause** to stop the current request. Use **Resume** to continue from
   confirmed parts.
7. After a browser refresh, reselect the same source file. Studio verifies the
   complete file binding before sending missing parts. If it differs,
   choose the correct file or explicitly delete the old upload and restart.
8. Use **Delete staged copy** when the recording is no longer needed.

Review procedure after retained media expires or is deleted:

1. Open the completed run's **Review findings** workspace.
2. Select **Reattach original recording** and choose the operator-owned source
   file. The browser keeps the `File` only in component memory.
3. Wait for bounded-part staging and the server's streamed SHA-256 check. Do
   not close the tab while verification is active.
4. If Studio reports a digest mismatch, confirm that the staged copy was
   deleted and choose the exact recording used by the run. Never override the
   manifest digest.
5. After playback appears, select a finding or marker to seek its evidence
   time. Use J/K or listbox arrow keys to move between findings.
6. **Copy Markdown** and **Download run bundle** are local-only exports. The
   JSON download contains `analysis` and `manifest`, never recording bytes;
   neither action publishes to GitHub, Asana, or another service.

The browser stores only the opaque resumable media ID in per-tab session
storage. It does not store the recording name, path, bytes, or `File` object.
Closing the tab loses the browser receipt, but the private server session
remains subject to its server-owned expiry. Unified Studio maintenance enforces
that expiry at startup and on the configured schedule.
Ephemeral media uses the upload lifetime as a sealed-media cleanup backstop;
retained media uses the explicit one-hour, one-day, or seven-day choice.
Session-storage denial does not fail a live upload, but the page warns that
refresh-resume is unavailable and should remain open until seal or deletion.

On startup, Studio first plans and applies expired/orphan cleanup, then
reconciles each remaining durable receipt with its partial or sealed file.
Extra bytes from an interrupted part are truncated to the last receipt; an
interrupted atomic seal is completed; retryable permission failures remain
`cleanup_failed` instead of being reported as deleted. Never edit
`session.json` manually.

After startup, the unified lifecycle-owned controller performs non-overlapping
maintenance runs. A slow run is never stacked with another, and Nitro shutdown
waits for it. A deletion that cannot prove byte removal remains
`cleanup_failed`, emits only a sanitized code/opaque ID, and is retried by the
next plan; repeated failures require operator intervention.

| Symptom                                 | Meaning                                                   | Operator action                                                     |
|---|---|---|
| HTTP 409 on a part                      | wrong order, conflicting replay, or another active writer | refresh status; resend only the exact next part                     |
| HTTP 409 on delete                      | a part write or seal still owns the session               | wait for authoritative status, then retry deletion                  |
| HTTP 413                                | declared recording/part exceeds a bound                   | select a smaller supported recording                                |
| HTTP 422 on completion                  | incomplete bytes, digest mismatch, or MIME mismatch       | reselect/verify the source; restart rather than overriding          |
| HTTP 507                                | reservation or streaming write exhausted disk             | free private disk space, then restart or abort the session          |
| `cleanup_failed`                        | deletion was attempted but not proven                     | repair permissions and retry abort; do not claim deletion           |
| terminal `failed`                       | receipt/file corruption or irrecoverable inconsistency    | preserve sanitized diagnostics and create a new session             |
| `Reselect the same recording`           | browser refreshed and intentionally forgot the `File`     | choose the original file; Studio verifies the complete file binding |
| `The selected recording does not match` | size, MIME, or complete-file fingerprint differs          | choose the original file or explicitly delete and restart           |
| `digest_mismatch`                        | reattached bytes do not match the run manifest             | confirm cleanup, then choose the exact original recording            |

### Local Studio context-file staging

Context files are not media sessions. They use one bounded request, a short
opaque receipt, and a single execution lease:

- macOS root:
  `~/Library/Application Support/Frame of Mind/staging/context`;
- Linux root:
  `${XDG_DATA_HOME:-~/.local/share}/frame-of-mind/staging/context`;
- Windows root:
  `%LOCALAPPDATA%\Frame of Mind\staging\context`;
- maximum declared and received size: 8 MiB;
- receipt lifetime before execution: one hour;
- expiry cleanup: unified startup and configured maintenance schedule;
- execution cleanup: delete in the executor `finally` path after success,
  failure, or cancellation;
- durable job storage: opaque context ID and expected SHA-256 only—never body,
  path, or receipt.

Override the root only with an absolute private path outside the checkout:

```bash
FRAME_OF_MIND_CONTEXT_ROOT="/private/path/frame-of-mind-context" bun run studio
```

Open **Context** at any point. First choose either explicit **Recording only**
or **Context enriched**. Absence, expiry, or failure of enriched context never
silently becomes recording-only. For enriched analysis, choose exactly one
source:

- **Bluedot** uses the configured MCP OAuth identity. Use **Browse recent** or
  search when the catalog is available, or enter the exact video ID.
- **Granola MCP** uses the configured OAuth identity and exact meeting/note ID.
- **Granola API** uses the configured API key and exact `not_…` note ID.
- **Local context** accepts one bounded file and does not require provider
  credentials.

An unavailable Bluedot catalog does not block exact-ID entry for Bluedot MCP.
It also does not fall back to Granola, a different account, or another
transport. Granola catalog browsing is not implemented in this release; its
exact-ID path is deliberate.

For a local file:

1. Select **Local context**.
2. Choose or drop one JSON, text, Markdown, SRT, or VTT file no larger than
   8 MiB.
3. Review the bounded prefix preview; it is not persisted in browser storage.
4. Select **Stage context locally** and verify the format, byte count, digest
   prefix, and expiry receipt.
5. If transcript time and recording time differ, open **Advanced transcript
   alignment** and enter a signed `HH:MM:SS` value. Leave it blank to let the
   model align evidence.
6. Select **Save context step**. A refresh rechecks the opaque local receipt
   before showing the draft as saved.
7. Use **Delete staged context** before replacing it or when it is no longer
   needed.

The browser draft stores only the explicit context mode, typed
identifiers/receipts, committed state, and optional alignment value. It does
not store a media-session ID, transcript text, provider responses, catalog
results, local paths, file names, or preview content. Deleting or expiring
staged media therefore leaves valid Intent and Context drafts intact.

The protected backend contract is:

| Format header | Accepted content type | Content validation |
|---|---|---|
| `json` | `application/json` | valid UTF-8 JSON |
| `text` | `text/plain` | valid UTF-8 without NUL |
| `markdown` | `text/markdown` or `text/plain` | valid UTF-8 without NUL |
| `srt` | `application/x-subrip` or `text/plain` | at least one timed cue |
| `vtt` | `text/vtt` | at least one timed cue |

`POST /api/context-files` requires the per-launch session cookie,
same-origin headers, exact `Content-Length`, and `X-Context-Format`. It returns
only:

```json
{
  "id": "context_<opaque>",
  "format": "vtt",
  "bytes": 1234,
  "sha256": "<64 lowercase hex characters>",
  "expiresAt": "2026-07-27T13:00:00.000Z"
}
```

`GET /api/context-files/:id` refresh-verifies an exact unexpired receipt.
`DELETE /api/context-files/:id` removes an unused staged copy and is
idempotent. It returns HTTP 409 while the executor owns the receipt. Do not
retry by editing private files or copying an old receipt: stage the authorized
source again and create a new attempt.

Execution rechecks file identity, size, and digest, then passes the derived
private path only to the shared `FileContextSource`. JSON/text/Markdown/caption
normalization therefore stays identical to the CLI. The original selected file
is never deleted.

| Symptom | Meaning | Operator action |
|---|---|---|
| HTTP 401 | no valid per-launch session | stop and relaunch Studio |
| HTTP 403 | foreign-origin or cross-site mutation | use the local Studio origin; do not disable the guard |
| HTTP 411 | missing/invalid `Content-Length` | resend one exact bounded body |
| HTTP 413 | body exceeds 8 MiB or declared size | select a smaller authorized context file |
| HTTP 415 | unsupported format or MIME mismatch | use one allowlisted header/content-type pair |
| HTTP 422 | invalid UTF-8, JSON, caption cues, or byte count | repair the source; never bypass validation |
| Catalog HTTP 501 | selected provider/transport has no catalog capability | enter the exact ID for that same transport |
| Catalog HTTP 502 | provider connection or catalog call failed | reconnect that provider or enter its exact ID |
| HTTP 409 on delete | context is executing or its digest changed | let execution finish; restage if the receipt was altered |
| `context_file_not_found` | receipt is missing, expired, or already consumed | stage the source again and create a new attempt |
| `context_cleanup_failed` | deletion could not be confirmed | repair private-root permissions; expiry will retry |

Maintainers validate the production-built boundary with:

```bash
bun test apps/web/test/local-context-staging.test.ts
bun test apps/web/test/studio-maintenance.test.ts
bun test apps/web/test/studio-job-runtime.test.ts
bun test apps/web/test/studio-media-staging.test.ts
bun test apps/web/test/studio-media-upload.test.ts
bun test apps/web/test/studio-media-controller.test.ts
bun run test:studio-http
bun run test:e2e:smoke
FRAME_OF_MIND_E2E_SUITE=smoke bun --no-env-file scripts/run-playwright-e2e.ts apps/web/e2e/smoke/studio-upload.spec.ts
bun run build:web:cloudflare
```

The Cloudflare gate must report that all local media classes, paths, files, and
route markers are absent.

## 13. Escalation payload

Provide only sanitized facts:

- Frame of Mind version;
- Node/OS;
- provider class, not meeting content;
- recipe ID;
- failing phase;
- error class/status with secrets removed;
- whether remote cleanup completed;
- whether a staging directory remains;
- reproducible command with IDs/paths/URLs redacted;
- relevant unit-test result.

Never include keys, tokens, signed URLs, transcripts, screenshots, recordings,
raw provider payloads, or raw model responses in a public issue.

### 3.13 Run notes

```bash
frameofmind analyze --source none --video "<recording.mp4>" \
  --note brief="<brief.md>" --note language="<language.txt>"
```

Supply up to eight uniquely named UTF-8 text/Markdown notes (64 KiB each).
Names match `[a-z][a-z0-9-]{0,31}`; `brief`, `spelling`, `known-good`, `language`
and `boundaries` are suggestions. The notes are escaped reference data in the
index and detail requests and cannot override evidence requirements or schemas.
The tool itself never copies note bodies into the bundle: the manifest records
only their names, SHA-256 digests and byte counts. Findings are model output and
may quote or paraphrase notes, including a complete note body in a valid response.
When sharing a bundle, treat findings as possibly containing note content.
Studio context staging remains a separate policy.

## Named recording libraries

To search one recording, use `frameofmind analyze --source none --video recording.mp4 --library rushes --query "opening remarks"`. Naming the library selects Twelve Labs for that run. Use `--dry-run` to inspect the proposer and grader. A one-engine account setting requires a run override such as `--route two-engines`. If the CLI returns `route-conflict`, check the one-engine flag and the roles. A caller-supplied phrase requires Twelve Labs as proposer.

Use `library list --json --local` to inspect the private catalog offline. Check `ownedByKeyInUse` to distinguish your current key’s receipts from another key’s. `"unknown"` means the receipt lacks a scope or the key is unavailable offline. The local list can use a key already available to the CLI and leaves an unstarted credential helper idle. Use `library list --json` with the Twelve Labs key to check each entry and source. If the entry has expired and the source is present, the receipt still identifies that source for deletion. The list includes the known index expiry date.

After rotating the key, run `library list --json` with the new key. The `adopted` count names how many kept receipts passed the provider ownership check. Each successful adoption appends a dated line with the receipt ID and both key scopes to `library-adoptions.log` in the parent of the private receipt directory. A named add, analysis, search or delete stops if verification is unavailable. Retry when the provider is reachable. If two uploads match, the `duplicate-entry` message gives both receipt IDs. Choose the copy to remove with `library delete <receipt>`.

If the entry shows `failed` with reason `index-failed`, the provider could not index the recording. Use `library delete <receipt>` to remove the entry and its source. After it reports `deleted`, add the file again, or analyse it on its own.

When indexing times out, keep the receipt ID and repeat the original analyze command with the same bytes, range, account and library. The default wait is 900 seconds plus half the selected duration, rounded up. Set `--index-wait-seconds N` to choose another limit. If identity is uncertain, inspect the live listing. A pending deletion names the outstanding resources. Resolve any shared use before repeating `library delete RECEIPT --json`. Two concurrent users can still change an entity link between a link check and deletion.

`library add` uses whole files. Above 200 MB it uses the same disclosed multipart transfer as analyze. Pass `--forbid-twelvelabs-multipart` to require direct upload. Both live and local library listings count unfinished multipart receipts. A time range applies only to analysis. The local catalog is private to the operating-system account. Only that catalog associates receipt IDs with local paths.

### Search the indexed shoot

The finder sends only the query and entry filters. A scheduled Twelve Labs grade checks the verified source against the same size policy as single-recording analysis. With multipart allowed, the grader uses the asset already stored for that cut. The storage-host announcement belongs to the original transfer. With `--forbid-twelvelabs-multipart`, a source over 200 MB fails before its grading request.

Run `frameofmind analyze --library rushes --query "opening remarks" --max-shoot-moments 6 --json`. The first lines on stderr give the finder’s media volume and the maximum number of recordings that can enter grading, the smaller of the shoot limit and the number present. The duration bound sums that many longest recordings. The Gemini byte bound sums that many largest files. Twelve Labs grades indexed assets with zero new recording bytes. Before grading, check the actual recording fingerprints, spans, durations and bytes. The reply and run manifests carry the disclosure in the engine plan.

Use `--max-shoot-moments 0` for hits alone. It opens no recording, creates no output folder and requires only the finder key. Read `ranked` in scheduling order by best member rank, query ordinal, recording fingerprint and source start. Each row carries the local path saved for its own library entry, or null if absent. Only stdout shows the path. Rank is per query: the provider ranks the hits of each query on their own, so rows of two different queries are not comparable by rank. The order across queries is the scheduling order above, not rank alone.

Read each result alongside its fingerprint’s candidates document. For `file-missing` or `fingerprint-mismatch`, restore the indexed recording to its catalog location to grade those claims. An unmatched hit belongs to an entry outside the local catalog. A queue timeout preserves the library. Retry with a longer wait, or analyse each file on its own with `analyze --source none --video FILE`.
