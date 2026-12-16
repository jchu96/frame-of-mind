<div align="center">
  <img src="docs/assets/frame-of-mind-mascot.png" alt="Frame of Mind's mascot: a small mint-green clay creature with a camera-lens eye and headphones, taking notes while watching a paused video" width="360">

# Frame of Mind

**It watched the whole meeting so you don't have to.**

Frame of Mind is an AI analyst for screen recordings. Give it a recorded
meeting, user call, or demo; tell it what you're looking for; and it watches
the video with Gemini — the pixels, not just the words — and hands back
findings with receipts: timestamps, verbatim quotes, and screenshots of the
exact moment.

*Leverage the best tool: Twelve Labs first, then Gemini. Frame of Mind measures
on the file and answers in exact time.* That is the direction; today it runs
with Gemini.

[![CI](https://github.com/jchu96/frame-of-mind/actions/workflows/ci.yml/badge.svg)](https://github.com/jchu96/frame-of-mind/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Bun 1.4.4](https://img.shields.io/badge/bun-1.4.4-black.svg)](package.json)

[Install](#install) ·
[Quickstart](#analyze) ·
[Recipes](#recipes) ·
[Local Studio](#launch-the-local-studio) ·
[Documentation](#documentation)

</div>

## Working with an editing application

Export a small video of the whole sequence and an OpenTimelineIO timeline
from the same edit. Frame of Mind uploads the video to Gemini to find moments
with timestamps. It can then use local audio to snap a proposed start or end
to speech and use the timeline to find the original file and frame.

For example, to find decisions in a 23.976 fps edit, run the first command.
If the start you want has reference frame 100 in `times.json`, run the second.

```bash
frameofmind analyze --source none --video edit.mp4 --recipe decisions --timeline-offset 0 --timecode-rate 23.976 --snap speech
frameofmind map edit.otio --at 100f
```

In the sample edit, frame 100 lands on video track 1 in
`count-b-23976-tc1h.mov`, at frame 100 from the start of that file.
You can also probe a file, make a proxy, slice a selection, grab a still and
verify the frame count locally. [Premiere Pro walkthrough](docs/EDITING_WORKFLOW.md) ·
[FFmpeg requirements by command](docs/RUNBOOK.md#ffmpeg-requirements-by-command)

## Search recordings in a named library

```sh
frameofmind library add --library rushes recording.mp4 --json
frameofmind analyze --source none --video recording.mp4 --library rushes --query "opening remarks"
frameofmind analyze --library rushes --query "opening remarks" --max-shoot-moments 6 --json
frameofmind analyze --library rushes --query "opening remarks" --max-shoot-moments 0 --json
frameofmind library list --json --local
frameofmind library delete <receipt-id> --json
```

On `analyze`, naming a library selects Twelve Labs for that run, even with a generic Twelve Labs key. In the search above, Twelve Labs receives the phrase and searches the recording, and Gemini grades the hits when its key is available. Add `--dry-run` to preview the recipients before uploading.

Omit the recording to search the whole shoot. A shoot limit of 0 returns ranked hits and their saved local paths without opening a recording or creating a run. For a positive limit, follow each measured run by its run ID. A scheduled recording whose file is missing or changed keeps its indexed claims with an unmeasured reason.

What the run adds stays until you delete it or the provider's index expires. After a key rotation, a live list reports how many receipts the provider proved belong to the same account in `adopted`. It checks the index entry and source asset separately. Each live row has `checkedInThisRun`. If a library is busy or a read fails, its unchecked rows show their last known state and stderr names the library and reason. Local listing shows all last known rows and whether each belongs to the current key. Without an available key or a stored account scope, ownership is unknown. A timed-out run can resume with the same recording, selection and library. If indexing failed, the list shows `failed` and `index-failed`. Delete that receipt before adding the recording again, or analyse the file on its own. [Engine contract](docs/ENGINE_CONTRACT.md)

## Start a CLI job

> Experimental. The job commands may change or be removed in a later release.

A consumer can start analysis or transcription, read its job ID at admission,
and check or cancel it from another process. Use `analyze dry-run` to check a
recording's size, duration, model and retention locally. The start command
requires explicit folder, spend and retention grants. Reuse the same output
folder and request ID when an admission reply is lost.

[Job commands and receipts](docs/MCP_TOOLS.md#cli-jobs) ·
[Operating example](docs/RUNBOOK.md#running-a-cli-job)

## Ask it for what you actually need

> "Turn this user call into bug reports — with the error text on screen and
> the second it appeared."

> "Who committed to what on this call, and by when?"

> "This demo went sideways at some point. Find where, and what the presenter
> could have done differently."

> "Write the SOP for the process my teammate just walked through."

Every answer is a **finding with proof**: a timestamp, the words spoken, the
text on screen, and a screenshot — validated against a strict schema and
stored in a portable bundle (JSON + Markdown + a self-contained HTML report,
with SHA-256 provenance).

## Local-first, private by default

Everything runs from your machine: your recording goes directly to Gemini for
analysis. By default the upload stays until the provider expires it (ADR 0024);
`--retention run` deletes it when the run ends. Results live on your disk. Meeting
context from Bluedot or Granola (or a plain transcript file) enriches a run
when you have it — a bare recording works too, and Frame of Mind can derive
its own transcript from the audio.

```mermaid
flowchart LR
    a["your recording"] --> b["Frame of Mind<br>recipes + schema + evidence"]
    b --> c["Gemini<br>(watches the video)"]
    c --> b
    b --> d["findings bundle<br>timestamps · quotes · screenshots"]
```

There is also a hosted Studio (approval-gated, same evidence contract) — the
maintainer's reference instance runs at
[fom.flickerventures.com](https://fom.flickerventures.com).

> [!IMPORTANT]
> Early public release (`v0.6.20`). Review generated work before using or
> publishing it. Generated output always requires human review.

## Status as of 2026-08-24

- Local Studio Phases 1–8 are shipped: per-launch authentication, Connections,
  recording/context staging, the Intent/Context/Recording/Run composer,
  durable single-concurrency jobs, Activity recovery, retained playback and
  digest-verified reattachment, local exports, and unified maintenance. The
  implementation receipts and verification commands are recorded in the
  [Local Studio plan](conductor/tracks/local-studio_20260726/plan.md) and
  [Studio browser suite](apps/web/e2e/smoke/studio-smoke.spec.ts).
- Phase 9 release hardening is complete: documentation, classification,
  repository hygiene, fresh-clone platform testing, the sharded repository
  gate, branch protection, and the operator/adversarial release gate are live.
- The maintainer's public deployment at <https://fom.flickerventures.com> is
  the reference instance; hosted analysis creation is live there behind Better
  Auth sign-in and ADR 0020's self-serve access-approval boundary.
- Hosted Studio is live on the reference instance. Principal scoping (Slice 1),
  durable Workflows (Phase 3), composer/activity/publication (Phase 4), and
  retention, evidence, spend, and telemetry Tasks 5.1–5.4, plus Phase 6
  preparation artifacts are built and contract-tested. Retained mode adds a
  private principal-owned R2 copy with a visible lifecycle and client-canvas
  evidence provenance; each multipart part first consumes a D1-tracked byte
  reservation bounded by the declared recording size. Ephemeral mode remains
  Gemini-only. Phase 6 deployed on 2026-08-23 and the first production analysis completed the same day. The current source of truth is the
  [Hosted Studio track](conductor/tracks/hosted-studio_20260822/).

## Why watch the video at all?

Transcripts capture words. Recordings also capture the interface, the user's
hesitation, the exact state before a problem, and the examples people point
at instead of naming. Frame of Mind reasons over both — and every finding
must cite visible or spoken evidence, or it is rejected.

Under the hood, Frame of Mind uses Google's documented resumable Files upload
protocol and a Gemini-safe response schema while the complete Zod contract
stays authoritative locally. An invalid structured response gets one
regeneration attempt with sanitized feedback; a terminal failure is isolated
to its candidate, valid candidates are retained, and sanitized receipts prove
what completed without storing provider payloads.

## Recipes

Analysis intent is a recipe:

| Recipe | Produces |
|---|---|
| `issue-review` | bugs, wrong states, UX friction, issue inputs |
| `decisions` | choices, rationale, alternatives, revisit triggers |
| `requirements` | needs, constraints, acceptance criteria, edge cases |
| `action-items` | commitments, owners, dates, dependencies |
| `repo-plan` | grounded change requests, risks, validation, open questions |
| `communication-coaching` | observed delivery, intent/impact, missed cues, guidance |
| `teaching-points` | what an explainer video teaches: rules, reasons, numbers, diagrams, maker-specific claims |

Custom JSON recipes are supported, either as two instruction strings or as a
structured **charter** — stance, allowed questions, acceptance, label
vocabulary, worked exemplars, rejection, and boundaries — rendered
deterministically by the executor under the untrusted-data guard (ADR 0016).
The built-in `issue-review` and `teaching-points` recipes are charters. See
[docs/RECIPES.md](docs/RECIPES.md).

## How it works

```mermaid
flowchart LR
    subgraph inputs["Operator inputs"]
        V["Screen recording"]
        B["Bluedot MCP"]
        G["Granola MCP / API"]
        F["Local context file"]
    end

    subgraph pipeline["Two-pass Gemini analysis"]
        A["Align context and video"]
        IX["Index pass<br/>whole video, low resolution"]
        IN["Interrogate pass<br/>candidate clips, higher resolution"]
    end

    subgraph bundle["Private local run bundle"]
        J["analysis.json"]
        O["analysis-outcome.json"]
        P["manifest.json"]
        H["Markdown + HTML report"]
    end

    V --> A
    B --> A
    G --> A
    F --> A
    A --> IX --> IN
    IN --> J
    IN --> O
    J -- "runId + SHA-256" --> P
    J --> H
```

The complete operator-selected video is indexed at low resolution. Candidate
moments are then re-examined in bounded higher-resolution clips with an
aligned transcript window. Ambiguous candidates are retained as rejected
records for review.

When no transcript is supplied, resolution walks a ladder before giving up:

```mermaid
flowchart LR
    A["1 · Provider transcript"] -->|missing| B["2 · Operator context file"]
    B -->|missing| C["3 · Derived from the recording's own audio<br/>ffmpeg + same model, offset 0"]
    C -->|"no ffmpeg or no audio"| D["4 · None — video evidence only"]
```

A derived transcript uses generic speaker labels, is never stored, and can be
disabled with `--no-derived-transcript`. Recordings longer than ten minutes are
transcribed in ten-minute windows — each with a short lead-in overlap for
boundary context — then stitched back onto recording time, because one request
cannot emit a verbatim transcript of an hour-long meeting. If any window fails,
the run continues with no transcript rather than one containing a silent gap.

The durable source of truth is local:

```text
<application-data>/frame-of-mind/runs/<meeting-id>/<run-id>/
├── analysis.json
├── analysis-outcome.json
├── analysis.md
├── report.html
├── manifest.json
├── moment-01.png
└── contact-sheet.png
```

Local `analyze` and Studio detail requests carry up to three native-size stills.
The model is asked to quote screen text only from one labelled still. Each item's
`stillTimes` lists the attached stills that belong to that item, even with `--no-screenshots`.
For library search, the grading call in the manifest records all attached stills in
`sentStillTimes`. A placed item keeps only those inside its exact span.
When a citation matches a still, the saved screenshot uses its exact bytes.
The stills of one request total at most 15 MB once encoded: the midpoint still is taken first, then the
others that fit. A still that does not fit is not sent and is never scaled down; when none fits, the
moment is kept and its confidence notes say the full-size frame was unavailable.
When an accepted record quotes screen text (`evidence.verbatimUiText`) but cites a time that is not one of
its `stillTimes`, the tool removes the quotation, sets `screenTextNotFromStill: true` on the item and adds
"Screen text was not read from a still." to its confidence notes. The record, its times and the frame saved
at the cited time are kept, so a reader can look at the screen.
The tool cannot check screen words inside titles, summaries and other prose: in a record carrying that field,
distrust them. `candidate.summary` is the first pass's note, made from a reduced picture; it can carry wrong
screen words and must not be quoted.

`contact-sheet.png` tiles the moment screenshots in one image, up to the first
100, each labelled with its record number (as numbered in `analysis.md` and
`report.html`) and cited time. The run warns when screenshots are left off it
or it cannot be built. It is written only when screenshots are, and like them
it is sensitive.

> [!WARNING]
> `report.html` is a rendered artifact, not the source of truth. It is safe
> to open locally and easy to hand to a reviewer, but it is sensitive:
> screenshots are embedded. So is `contact-sheet.png`.

## Requirements

- Bun 1.4.4+ (Node.js 22+ for the linked `frameofmind` executable)
- `ffmpeg` for smoke tests, derivative clips, screenshots, and derived transcripts
- A Gemini Developer API key
- Bluedot, Granola, or local context (optional — video-only runs are supported)
- A local MP4/MOV/M4V/WebM screen recording within the Files API 2 GB limit

The pipeline uses the official `@google/genai` Files API (pinned in `package.json`) and
defaults to `gemini-3.8-flash`. `gemini-pro-latest` is accepted for in-depth
runs but is a mutable alias, so it is less reproducible than a pinned model.
On `analyze` and `analyze start`, use `--thinking-level low|medium|high` to set
the level for every model request, for example `--model gemini-4-hydrogen --thinking-level medium`.
Omit the flag to use the model’s own setting.

## Install

### Download the standalone CLI

For releases that include the bundle, choose a tag and run these commands in
an empty directory. Replace `vX.Y.Z` with the release tag.

```bash
gh release download vX.Y.Z --repo jchu96/frame-of-mind
shasum -a 256 -c SHA256SUMS
node frameofmind.mjs --version
```

On Linux, `sha256sum --check SHA256SUMS` also verifies the download. The CLI
needs Node 22 or newer. Install ffmpeg and ffprobe for media work.
Programs can run `frameofmind capabilities --json` to discover commands, options and
schema versions. Use `doctor --json` for readiness, `recipes --json` for recipe IDs,
and `--version --json` for the tool version. Each release ships the CLI schemas beside
the bundle. See the [CLI and MCP contract](docs/MCP_TOOLS.md).

Releases from `v0.6.0-beta.2` on include `THIRD-PARTY-NOTICES.txt` beside `frameofmind.mjs`.
If you redistribute the bundle, ship that release’s notices file with it.

The single-file build supports the CLI’s opt-in error reporting and analysis
spans. Automatic instrumentation of third-party modules is unavailable there.

### Install from source

Install [Node.js 22 or newer](https://nodejs.org/en/download) for the linked
command and [Bun](https://bun.sh/docs/installation) for the workspace. Verify
`node --version` and `bun --version` before continuing.

```bash
gh repo clone jchu96/frame-of-mind
cd frame-of-mind
bun install --frozen-lockfile
bun run build:cli
bun run build:web
bun link
```

Verify:

```bash
frameofmind --help
frameofmind --version
frameofmind recipes
frameofmind transcribe --help
frameofmind key set
frameofmind doctor
```

A build made this way prints its version with `+source`, for example `0.6.20+source`, in `--version`,
`doctor`, the `version` document and each run manifest. The linked command runs the files in `dist/`,
which do not change when you pull: run `bun run build:cli` again after every pull, or the command keeps
running the old code under the new number. A release file prints the plain version.

For ordinary analysis, `TWELVELABS_API_KEY` makes Twelve Labs available to a chosen route. To use it by default, select its key command or set `"defaultRoute": "two-engines"` in private account settings. For one run, use `--route two-engines`. With both engines selected, Twelve Labs proposes and Gemini grades. Use `--proposer` and `--grader` to choose either engine. `--dry-run` previews recipients and retention for the selected recording. When the route selects Twelve Labs and the recording exceeds 200 MB, it receives the recording in pieces at a storage host named on the run’s opening lines. An unsafe host or non-HTTPS address stops the upload with `storage-host-refused`. An interruption can leave pieces there after expiry. Doctor and both library listings count pending multipart receipts. The same transfer and forbid setting apply to `library add`. Use `--forbid-twelvelabs-multipart` to forbid this transfer or select a shorter range with `--from` and `--to`. Doctor reports the Twelve Labs receipt folder and whether it can be read safely. Unreadable receipts switch the default route to Gemini.

Each engine has the same key lookup order. Set `keyCommands.gemini` and `keyCommands.twelvelabs` in private account settings. An inherited `FRAME_OF_MIND_TWELVELABS_KEY_COMMAND='[]'` skips the Twelve Labs reader. [Credential setup](docs/CREDENTIALS.md)

On a clean launch, ordinary CLI commands select the first available provider key source.

| Order | Source | Selection |
| --- | --- | --- |
| 1 | Launch environment | Use the inherited `GEMINI_API_KEY` assignment. |
| 2 | Key command | Use the launch environment’s `FRAME_OF_MIND_KEY_COMMAND` JSON string array, or the account’s `keyCommand` setting when the variable is absent. |
| 3 | The working folder’s `.env` | Read the literal assignment when both higher sources are absent. |

Set `FRAME_OF_MIND_KEY_COMMAND='[]'` to skip Gemini key-command lookup for one launch. `doctor` reports that the variable switched it off.

An empty or invalid assignment stops the lookup. A failed command ends the run without falling back to the folder key. Run `frameofmind doctor` to see the source without displaying the key. Jobs use only the `GEMINI_API_KEY` in the launch environment.

To create a new per-user settings file, substitute the absolute path to your reader. The file holds the command and its literal arguments. The reader writes one key to standard output and leaves standard error empty.

```sh
case "$(uname -s)" in
  Darwin) config="$HOME/Library/Application Support/frameofmind" ;;
  Linux)  config="$HOME/.config/frameofmind" ;;
esac
(umask 077 && mkdir -p "$config" && chmod 700 "$config" &&
  set -C && printf '%s\n' '{"keyCommand":["/absolute/path/to/reader"]}' > "$config/settings.json")
```

The file must be owned by you with mode 0600 in a directory you own with mode 0700. The CLI refuses a linked settings file. `doctor` never runs the key command, so `unverified` means “set up, not tried.”
Node’s own debug switches can print the key command’s arguments and environment to stderr, never the key it returns.
With `--json`, a failed or unavailable key command answers `KEY_REFUSED` with `error.details.reason` set to `key-command`; a key the provider refused answers `KEY_REFUSED` with no `reason`.

On macOS the key command can read the system keychain, so no key sits in a file. Create the item with the system's own tool, which asks for the key without showing it:

```sh
security add-generic-password -s frameofmind.cli -a gemini-api-key -w
```

Then use this as the settings file's content:

```json
{"keyCommand":["/usr/bin/security","find-generic-password","-s","frameofmind.cli","-a","gemini-api-key","-w"]}
```

Tried once on macOS with a throwaway item made this way: the key was read without a prompt. An item made by another program, or a locked keychain, may ask for a click or a password; the CLI waits 30 seconds and then answers `Key command unavailable.`

Native Windows supports the environment and folder key sources. WSL follows the Linux key-command rules.

The installed Node command and release bundle accept preloads and loaders, including those in `NODE_OPTIONS`. Node’s `--env-file` and `--env-file-if-exists`, like bare Bun, can load a file before the CLI starts. Every command, including job start, can use the key in that environment. `doctor` reports a present key with source `unknown` and prints no next step. The CLI never runs a key command under that launcher because the file can set variables the reader would inherit. With no key, a configured reader gives `Key command unavailable.` Run the installed Node command to use the reader.

Contributors run the fast/local pull-request gate for every change:

```bash
bun run check:pr
```

The only required Better Auth integration check on pull requests covers HTTP
access, ownership and revocation. Run it locally for Better Auth or D1 changes.

```bash
bun run check:auth-contract
```

The hosted lane covers Cloudflare Access HTTP and Workflows, media, auth modes,
the Access browser journey and adversarial tests, and release rehearsal. It runs nightly and on manual dispatch, and must pass
`gate-lock bun run check:deploy` for release validation. Deploy with
`gate-lock bun run deploy:hosted web` (or `workflows`): every invocation runs the
default gate and whole hosted lane before invoking Wrangler on the same source. `check:sharded` remains an explicit all-lane run; `check` remains the
complete serial fallback.

Required CI at the exact PR head remains the merge oracle: `check`,
`auth-contract`, `browser-e2e`, and all three `fresh-clone` jobs. The secret-free
`auth-contract` builds the Worker against ephemeral local D1 and proves
synthetic Better Auth sign-in, membership, ownership, isolation and revocation.
No repository secret or Better Auth API-key plugin is needed for pull requests,
including forks. See [testing](docs/TESTING.md#ci) and the
[hosted quarantine return rule](docs/HOSTED_GATE_QUARANTINE.md).

The full fresh-clone Studio boot is continuously tested on macOS and Linux.
On Windows, use WSL or Git Bash with Bun 1.4.4+ and keep the checkout on LF:

```bash
git config --global core.autocrlf false
git config --global core.eol lf
```

Windows CI repeats the frozen install, CLI/web builds, and CLI help check, but
does not yet boot Local Studio; the headless Studio boot contract currently
runs on macOS and Linux only.

Maintainers can verify upload, both structured model passes, and exact remote
cleanup with generated media before processing a real meeting:

```bash
bun run smoke:gemini
```

### Get a Gemini API key

1. Open [Google AI Studio API keys](https://aistudio.google.com/apikey) and
   create a key (the default project works; billing is owned by the
   associated Google Cloud project).
2. Export it without printing or committing it:

```bash
export GEMINI_API_KEY="<your-key>"
frameofmind doctor
```

For repeat use, `cp .env.example .env` and populate it locally — `.env` is
ignored and must never be committed. Organization projects, key restrictions,
rotation, and Windows setup live in [docs/CREDENTIALS.md](docs/CREDENTIALS.md).

> [!NOTE]
> Vertex AI is not a drop-in backend: `files.upload` is unavailable on a
> Vertex client, so the large-video pipeline requires a Developer API key. A
> future Vertex backend needs private Cloud Storage staging and explicit
> cleanup.

`FRAME_OF_MIND_MAX_VIDEO_SECONDS` sets the local CLI/Studio video duration limit in positive integer seconds. The default is `7260` seconds (two hours with one minute of grace). An explicit limit is exact. Known longer recordings fail before transcription or upload. Unknown durations proceed unchanged.

### Authorize meeting context

```bash
frameofmind auth bluedot
frameofmind auth granola
```

Both use browser OAuth with separate local token files bound to the exact
HTTPS MCP resource URL; a noncanonical endpoint URL gets its own
origin-hashed credential file and can never inherit the canonical token.
With an official Granola API key, the explicit REST transport is available
instead: `export GRANOLA_API_KEY="<your-key>"`.

## Analyze

Bluedot context plus a local recording:

```bash
frameofmind analyze "<bluedot-meeting-id>" \
  --source bluedot \
  --video "/path/to/recording.mp4" \
  --recipe issue-review
```

Granola (MCP transport by default; `--granola-transport api` for REST):

```bash
frameofmind analyze "<granola-meeting-id>" \
  --source granola \
  --video "/path/to/recording.mp4" \
  --recipe decisions
```

A local transcript or export:

```bash
frameofmind analyze "<stable-id>" \
  --source file \
  --context-file "/path/to/transcript.vtt" \
  --video "/path/to/recording.mp4" \
  --recipe action-items
```

A clip from a longer meeting — if clip time `00:00` corresponds to full
transcript time `01:02:47`:

```bash
frameofmind analyze "<meeting-id>" \
  --source bluedot \
  --video "/path/to/clip.mp4" \
  --recipe requirements \
  --transcript-offset "01:02:47"
```

Offsets are signed transcript-time minus video-time
(`--transcript-offset "-00:30"` means the transcript starts 30 seconds after
the video). Without the flag, Gemini estimates alignment — inspect
`manifest.json` before trusting transcript-correlated output.

> [!TIP]
> For a fast bounded trial, add `--max-moments 3` and a `--focus` string.
> A run that drops indexed candidates to the limit reports
> `outcome=partial` with a truncation warning — expected for bounded trials;
> raise `--max-moments` when you need full coverage.
> For an in-depth pass (denser sampling, layered observation/inference
> prompts), add `--depth deep`, optionally with `--model gemini-pro-latest`:

```bash
frameofmind analyze "<stable-id>" \
  --source none \
  --video "/path/to/recording.mp4" \
  --recipe communication-coaching \
  --depth deep \
  --model gemini-pro-latest \
  --focus "Compare my stated goal with audience response and identify missed cues"
```

`deep` increases whole-video sampling and adds layered prompts under the
current two-pass schema; the role-separated Flash-discovery / Pro-reasoning
pipeline remains future work under ADR 0014.

### Custom recipes

```json
{
  "id": "customer-objections",
  "label": "Customer objections",
  "description": "Extract explicit objections, responses, and unresolved risk.",
  "revision": "2026-07-27.1",
  "indexInstruction": "Find explicit concerns that may block adoption. Reject neutral questions.",
  "interrogationInstruction": "Preserve the exact objection, context, response, resolution status, and follow-up."
}
```

```bash
frameofmind analyze "<meeting-id>" \
  --source granola \
  --video "./recording.mp4" \
  --recipe-file "./customer-objections.json"
```

The charter format (recommended for new recipes) and its slot rules are
documented in [docs/RECIPES.md](docs/RECIPES.md).

With an explicit transcript offset, timestamped context is windowed to the
video duration and rebased before indexing. Candidates starting at or after
the known video end are dropped before the moment limit, receive no detail
calls, and are counted as `outOfRange` (issue #120). Unknown duration disables
that guard and is stated in the summary.

### Command reference

```text
frameofmind auth <bluedot|granola>
frameofmind doctor
frameofmind recipes
bun --no-env-file <entry> mcp --database <absolute-file>
frameofmind analyze <meeting-id-or-stable-id> --source <bluedot|granola|file|none> [--json] [options]
frameofmind probe <video> [--decode-check]
frameofmind proxy <video> -o <out.mp4> [--height 720] [--allow-oversize] [--force]
frameofmind slice <video> --from <time> --to <time> -o <out.mp4> [--force]
frameofmind frame <video> --at <time> -o <out.png|out.jpg> [--force]
frameofmind verify <video> (--expect-frames <n> | --expect-duration <time>)
frameofmind map <timeline.otio> (--at <time> | --source <path> --frame <n>) [--track <n>] [--timecode-rate <rate>] [--video <export>] [--json]
frameofmind snap <video> --at <seconds|HH:MM:SS[.mmm]> --edge <start|end> [--other-edge <time>] [--file-clock <source|reel>] [--json]
frameofmind transcribe <input> [-o <dir>] [--model <id>] [--retention provider|run] [--force] [--json]
```

Use `analyze --json` to read the absolute run folder, outcome and accepted count
from stdout. A partial analysis exits 0. Progress and warnings go to stderr.
[Command-line JSON contract](docs/MCP_TOOLS.md#command-line-json)

Use `frame --at` to extract the full-size picture on screen at an instant.
Give seconds (`1.5`) or elapsed time (`00:00:01.500`) from file zero, with up
to three decimal places. A still takes time in proportion to the recording's
length because the command scans picture timing. On a steady clip you can also
give a frame number (`44f`) or elapsed timecode (`HH:MM:SS:FF` or
`HH:MM:SS;FF`). On a varying clip, omit `--timecode-rate`. The JSON reply
gives the picture's exact start in `at`, your input in `requested`, and
`moved` when the times differ.

The five local media commands accept `--json`. Probe, proxy, slice and verify
use one proven rate. For cut points and expected durations, use whole frames
such as `2f`, elapsed timecode, or seconds that fall exactly on a frame.
Slice includes its first frame and excludes its end. Proxy and slice produce
H.264 video with mono AAC reference audio. Verify fully decodes the file and
exits 1 on a frame-count mismatch in text mode. With `--json` it reports `ok: false` and the mismatched range at exit 0. See the [local media procedure](docs/RUNBOOK.md#310-prepare-and-verify-local-media).

Use `map` with the timeline exported alongside an edited sequence. A lookup
such as `frameofmind map edit.otio --at 100f` reports the source file, the
frame value stored in the edit, and the frame counted from the start of the
media. Reverse lookup finds each use of that file value. Overlapping video
tracks have separate rows, topmost first. [Timeline lookup procedure](docs/RUNBOOK.md#313-map-an-exported-sequence-to-source-frames)

| Option | Purpose |
|---|---|
| `--snap speech` | propose local audio cuts for each record |
| `--snap-gap-ms <ms>` | minimum observed pause, 80–2000 ms (default 250) |
| `--snap-window-ms <ms>` | search radius, 250–3000 ms (default 1500) |
| `--recipe <id>` | built-in recipe, default `issue-review` |
| `--recipe-file <path>` | validated custom recipe |
| `--granola-transport <mcp\|api>` | explicit Granola data/auth path, default `mcp` |
| `--context-file <path>` | required for `--source file` |
| `--video <path>` | preferred local recording |
| `--recording-url <url>` | validated Bluedot signed URL fallback |
| `--timeline-offset <time>` | exact sequence offset: seconds (up to three decimals), `Nf` frames, or timecode |
| `--file-clock source\|reel` | input media clock; defaults to source |
| `--timecode-rate <rate>` | video rate for exact offsets; see Clocks for accepted forms |
| `--no-calibrate` | skip the synthetic probe and label the clip clock unverified |
| `calibrate [--model <id>] [--json]` | refresh the model clock measurement (text mode also reports token cost) |
| `--transcript-offset <time>` | full transcript time at video `00:00` |
| `--focus <text>` | prioritize a repository/workflow/concern |
| `--label <text>` | human label for the run (for example the source title), up to 200 characters on one line; recorded as `label` in `manifest.json`; the heading of `analysis.md` and `report.html` for a video-only run, a "Label" line under the meeting title otherwise; printed after the run path; never sent to the model |
| `--depth <standard\|deep>` | default `standard`. Deep sampling and prompts apply to both built-in passes. With a candidates file, depth applies only to grading. |
| `--model <id>` | Gemini model for both current passes |
| `--candidates <file>` | Grade a version 1 candidates document after verifying the original recording. The grader sees the reason (or label if empty) and optional surface as quoted context. A row over 10,000 characters for reason, 500 for surface or 120 for label refuses the whole document. |
| `--proposer <engine>` / `--grader <engine>` | Choose `gemini` or `twelvelabs` for either role. A candidates file supplies the proposer locally. |
| `--withhold-grader-claim` | Omit the quoted claim from grading. Read `graderToldClaim` in the plan. |
| `--twelve-labs-shape <flat\|lines>` / `--index-wait-seconds <n>` | Select segment or timed-line proposals and a positive queue wait in seconds. |
| `--dry-run` | Print the engine plan for these flags and recipe without a provider request. |
| `--max-moments <n\|all>` | first N eligible rows in document order, reported in source-time order. The built-in proposer ranks by importance, then source time. Default `10`. |
| `--note <name=path>` | per-run UTF-8 text/Markdown reference, repeatable up to 8 |
| `--concurrency <n>` | parallel pass-2 detail requests (1-8), default `FRAME_OF_MIND_DETAIL_CONCURRENCY` or `1`; results stay in candidate order |
| `--no-screenshots` | omit saved screenshots and the contact sheet |
| `--no-derived-transcript` | skip transcribing the recording's own audio |
| `--retention <provider\|run>` | keep recording upload to provider expiry (default), or delete on command completion |
| `--keep-upload` / `--delete-upload` | aliases for `--retention provider` / `--retention run` |
| `--remote-file <name>` | reuse a retained Gemini upload (`files/...`) of the same recording |
| `-o, --output <path>` | override private application-data root |

At concurrency L, an all-generation-failure run starts at most `3 + L - 1`
detail calls. In-flight calls may finish their existing four transport retries;
429s count toward the breaker only after retries are exhausted. See the
[runbook](docs/RUNBOOK.md) for cancellation and spend bounds.

CLI recording uploads are kept until provider expiry by default. Set
`--retention run` (or `--delete-upload`) to delete at the end, on success or
failure. Flags override `FRAME_OF_MIND_UPLOAD_RETENTION`, which overrides the
`provider` default; invalid settings fail before upload. `--keep-upload` remains
an alias for `provider`. Conflicting flags are refused.

A kept run prints `Retained Gemini upload: files/… (provider expiration …;
per-file limit 2 GB)` or `expiration not reported`. Reuse it with
`--remote-file <name>` and the same `--video`; SHA-256 and size are checked.
A reusing run never deletes an upload it did not create. Gemini normally
expires files after 48 hours. Temporary local derivatives and downloads are
still removed. Studio retention is unchanged; see [ADR 0024](docs/adr/0024-upload-retention-is-an-operator-setting.md).

## Analyze or transcribe part of a recording

```sh
frameofmind analyze --source none --video recording.mp4 --from 600 --to 1200 --recipe decisions
frameofmind transcribe recording.wav --from 44100samp --to 132300samp --json
```

`--from` includes the start and `--to` excludes the end. Omit either to use the recording edge. Use seconds with up to three decimal places, a video frame such as `15000f`, or source timecode. Use `--timecode-rate from-media:df` or `from-media:ndf` for an ambiguous timecode label. For sound-only recordings, both commands accept seconds or a native sample count such as `44100samp`. Each requested range must cover at least one second. The tool rounds the start down and end up to the source grid. A seconds end less than one unit beyond EOF clamps to EOF. Read the `Range used:` line on stderr and `edgeMoved` in the receipt.

`analyze` reports whole samples at the audio track’s own rate. Its report says there is no picture and no stills are taken. Asking for a picture explicitly, for example with `frame`, returns `error.details.reason` of `no-video-stream`. A failure before a media upload starts carries `error.details.phase` of `prepare` and `error.details.sent` of `false`.

with a seconds bound moved to its frame, a printed whole second can fall just outside the request; a caller tests ownership against `sourceRange`, never against a printed second.

The tool scans packet timestamps and decodes from the preceding key frame when it can verify display order. If it cannot, stderr prints `Cutting source [...): whole-file — <reason>` before the full timing and decode pass. One measurement on one hour of 1080p video took 1 second for the scan and 94 seconds for a full decode. Cutting counts toward your wall-clock deadline. The media limit applies to the selected duration. Read the active limit in `capabilities --json` under `maxRangeSeconds`.

Each range has its own upload, cost and retention period. A range cannot use `--remote-file`. Match runs by `recordingSha256` and use exact spans for editing. An item or cue at 595–615 s appears as an end fragment at 595–610 in [0,610) and a start fragment at 600–615 in [600,1200). Join matching content to recover 595–615 and count the overlap once. A boundary marked `unknown` has uncertain continuity. A suspected clock time in analysis prose adds “A time in this text may be on the cut's clock.” Seek using the structured time beside the record.

Whole-file video whose frame times are not evenly spaced, or cannot be proven even, uses the stream's native ticks; the manifest says which in `sourceTiming`: `uneven` or `unproven`. In `{unit:"tick", ticks:"120", tick:{num:1,den:1000}}`, the position is 120 ms. Standard SRT cues carry source milliseconds. Transcription emits a source coverage receipt on stderr and writes the transcript JSON only with `--json`.
An absent `sourceTiming` on a whole-file video means the recording has one proven frame rate.

### Read the picture timing before choosing a cut

`probe --json` returns `frameTiming` for the primary picture stream. If the frame grid cannot be verified, look for `error.details.frameTiming` on the `INVALID_RATE` refusal. Whole-file and ranged analysis manifests and transcription receipts carry the report for the original recording.

`varying` is true when the measured rate changes or the gaps are often uneven. A steady clip can still have an isolated missing frame. Use `sourceRange` for exact positions. `rates` lists the measured frames per second, mean gap in milliseconds and fraction of all gaps at each rate, most frequent first. `oddGaps` and `oddShare` count the gaps outside those stretches. When `varying` is null, `unread` explains why.

Three thresholds were set on one clip. Five consecutive gaps establish a second rate. At least two odd gaps making up more than 1% of all gaps indicate uneven spacing. Gaps one stream tick apart can be rounding when the rarer gap never holds for five in a row. The report measures presentation times on picture packets without decoding frames. It does not measure decoded frame times or a varying sound clock.

### CLI usage refusals

A usage refusal exits 2 in either output mode. With `--json`, branch on `error.details.reason` when `error.code` is `USAGE`. Match range phrases exactly, including spaces and punctuation.

| Where to look | Reasons |
| --- | --- |
| Command or arguments | `missing-command` (plain mode), `unknown-command`, `unknown-option`, `missing-argument`, `excess-arguments`, `missing-required-option`, `missing-option-value`, `invalid-argument` |
| Machine output | `invalid-schema-version`, `duplicate-schema-version`, `force-with-json`, `json-output-not-selected`, `version-arguments`, `help-with-json`, `mcp-with-json` |
| Scratch cleanup | `remove-requires-scratch` |
| Input and context selection | `invalid-source`, `missing-meeting-id`, `missing-video`, `conflicting-video-inputs`, `recording-url-source-mismatch`, `missing-context-file`, `context-file-requires-file-source`, `invalid-context-transport`, `transport-source-mismatch` |
| Analysis settings | `invalid-depth`, `invalid-recipe-file`, `invalid-label`, `invalid-max-moments`, `invalid-concurrency` |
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

## Clocks

Every rendered media time names its clock: `source` is time from the input
recording's start; `reel` is time from a constructed reel's start (select it
with `--file-clock reel`); `timeline` adds an explicitly declared offset.
Exact times are whole frames at a reduced rational rate. Model timestamps stay
approximate: seconds, `≈1 s`, and `model` origin, with no frames, ticks or
timecode. A timeline shift preserves that precision.

```bash
frameofmind analyze --source none --video take.mov --timeline-offset 0 --timecode-rate 25
frameofmind calibrate --model gemini-3.8-flash --json
```

`--timeline-offset` accepts unsigned non-negative seconds with up to three
decimals, such as `12.345`; whole frames with an `f` suffix, such as `86400f`;
or timecode such as `01:00:00:00`. Frame/timecode inputs require a declared
video rate. The separator must match its drop-frame choice. At a declared rate,
a seconds offset must be a whole frame boundary; otherwise the error names the
two neighboring frames. For example, `0.5` at `24000/1001` is refused between
`11f` and `12f`. It is never rounded. No timeline is inferred when absent.

```bash
frameofmind analyze --source none --video take.mov --timeline-offset 86400f --timecode-rate 24000/1001
frameofmind analyze --source none --video take.mov --timeline-offset '01:00:00:00' --timecode-rate 24000/1001
frameofmind analyze --source none --video take.mov --timeline-offset '00:01:00;02' --timecode-rate 29.97df
```

Without `--timecode-rate`, exact offsets return whole milliseconds, seconds and
ticks, with no frames or timecode. Model observations remain approximate in
either mode. Time-of-day cut points are not supported.
`--timecode-rate` requires that offset (use `0` for a sequence starting at
zero). Accepted forms are `24`, `25`, `30`, `48`, `50`, `60`, `23.976`,
`47.952`, `29.97df`, `29.97ndf`, `59.94df`, `59.94ndf`, or an exact positive
`N/D` rational. Rationals at 30000/1001 or 60000/1001 require `:df` or `:ndf`.
Aliases denote exact rationals; other decimals, including `23.98`, are refused.
`from-media` reads ffprobe's first video stream frame rate; unequal nominal
and average rates are refused. For 30000/1001 or 60000/1001 use
`from-media:df` or `from-media:ndf`. Drop-frame is only valid at those rates.
No timecode is read from container tags or pixels.

`times.json` schema 2 carries one JSON pointer per structured analysis time.
Each entry has a `time` object and optional `timeline` object, both containing
`clock`, decimal-string `seconds`, `precisionMs` and `origin: "model"`.
`timeline.offset` separately carries the exact declared offset in every
available form: frames/rational rate, decimal-string ticks, timecode with its
drop-frame choice, seconds and clock. Ticks are explicitly unavailable if the
rate cannot represent whole ticks per frame. Without a video rate, this offset
has milliseconds, seconds and ticks only.

Exact reading seconds are marked `secondsDerived: true` and identify the first
whole millisecond inside the frame. Reconstruct exact time through frames at its
rate, never these display seconds. Above 1000 fps a frame may contain no whole
millisecond (frame 1 at 2000/1 is one example): `secondsUnavailable` explains
the missing form, while frames, ticks and timecode remain exact. The rate is
still accepted. For
example, frame 1 at 24000/1001 reads `0.042` s, but its boundary is not exactly
42 ms: use frames or ticks to transfer it exactly. Approximate timeline seconds
are displayed to milliseconds while retaining `≈1 s`; this is not snapping.
`analysis.json` is unchanged. Schema-1 sidecar readers must update for schema 2;
there is no dual-write. See [VERSIONING](docs/VERSIONING.md) and
[ADR 0027](docs/adr/0027-exact-rational-frame-times.md).

For integrations, pass decimal seconds text and an explicit start, end or instant edge to `snapDecimalSeconds`. Callers treat a range as empty when its snapped start is at or after its snapped end. Use `fromPremiereMilliseconds` and `toPremiereMilliseconds` for subtitle values that an editor writes by rounding frame starts down to whole milliseconds. The pair supports declared video rates up to 1000 fps. [ADR 0028](docs/adr/0028-time-to-frame.md)

The model's clip clock is measured automatically using a synthetic flash and
cached per model for 30 days. `calibrate` refreshes the measurement;
`--no-calibrate` opts out and labels the run `clip clock unverified`.
The synthetic upload is always deleted independently of recording retention.

`from-media` also scans every frame's presentation timestamp and duration.
Matching summary rates alone are insufficient: variable timing, missing timing,
nonzero origins, and tick-quantized fractional timing are refused. A scan that
cannot finish within its time limit (60 seconds plus half a second per second of
recording) or 32 MiB of probe output is also refused; use an explicitly known
sequence rate instead.

Legacy model transcript offsets that cannot be represented exactly in integer
milliseconds retain their previous context selection without rounding. The run
reports `transcript clock unverified`; the manifest keeps the original offset.
This does not relax the explicit `--timeline-offset` format.
The same compatibility rule applies to explicit numeric transcript offsets from
service/API callers. If exact millisecond windowing is unavailable, indexing
receives the original transcript and the run is labelled `transcript not
windowed` and `transcript clock unverified`; no offset is rounded.

### Snapping to speech

With `--snap speech`, a candidate chain can supply a first-word start from the second engine or a word end from an editor transcript. Read the evidence on each edge. When the sound-only search finds clean sound, “sound agrees with word” and “sound alone, word disagrees” both keep its position and radius. The signed trial windows (sound minus word) include −150 through +150 ms for starts and −120 through +80 ms for ends. If the sound-only search misses and the latest claim is an eligible word, a second search inside the word’s radius can still measure an agreeing boundary. Otherwise the word fills the miss. A latest word can also replace a disagreeing noisy measurement. “Word alone” keeps the author’s radius beside the tool’s wider estimate and has no measured frame. A miss with neither source says “no sound boundary, no usable word”. Standalone snap reports the sound-only result. See [word passes and host duties](docs/ENGINE_CONTRACT.md#hand-over-words-from-a-host-transcript).

The speech-edge measurements and trial figures in this section are from synthetic voices, except where a real room is named. Check a noisy edge before cutting.

A model end can land on the next remark. Add `--snap speech` to search the local
audio for the earliest end followed by a pause. A start uses the latest onset
after a pause. For example, a model end of 21 s can yield a 20.120 s source
proposal with a 780 ms pause and another qualifying end at 21.600 s.
An edge can move outward only within the speech group containing the model
time. If the only qualifying edges cross other speech, the model time stays
and the result lists those edges as alternatives.
The tool finds speech 10 dB above the local noise floor and follows each edge
out to 1.5 dB above that floor. On synthetic speech with steady noise 32 dB
below speech, no edge cut more than one frame into a word. One edge extended
84 ms outward.
Rumble and mains hum can hide quiet speech. When they raise at least half of the
local floors (one per 10 ms window, over 30 s) by 8 dB or more, the tool finds
edges after a 300 Hz high-pass filter. Other recordings are measured as before.
The filter is gradual: a strong tone near the voice, such as 150 Hz, can still
hide quiet speech.
On three real meetings from the [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/)
(CC BY 4.0), checked against its word times, a microphone on the table gave a
boundary for 143 of 412 edges: 92 within 100 ms of the word, 41 further inside
the speech and 10 further outside. The same meetings on close microphones gave
193: 149, 26 and 18. Those word times are themselves approximate.
Each snap reports the local floor (`floorDbfs`) and how far the detected speech
stood above it (`speechAboveFloorDb`). The clean-sound precision is claimed only on clean sound: at 60 dB of contrast or more. Below that the snap
keeps the measured time, sets `noisy: true` and reports ±300 ms precision on sound alone. A word that agrees can widen that radius. On synthetic benches no level line separated right edges from wrong
ones under noise, so the tool does not claim the finer precision there.
Not fixed: under noise that moves (traffic, a drifting room tone) an edge can land up to about 210 ms
outside the remark.

The model time keeps its one-second precision. The signed shift gives the
change from that time. The audio target uses a 10 ms grid. At 60 dB of contrast or more, its stated
precision is ±50 ms for source audio at 32 kHz or above and ±200 ms for lower or unknown rates.
Each exact source bound, including an alternative, carries its own edge’s precision.
With a timeline rate, the reference
frame contains the proposed onset or the last speech millisecond before an
exclusive end. The uncertainty can span neighbouring frames.

```bash
frameofmind analyze --source none --video take.mov --snap speech
frameofmind snap take.mov --at 21 --edge end --other-edge 14 --json
```

The standalone command searches a bounded interval with the same defaults
and requires only ffmpeg and a local recording. Pass the pick’s opposite
file time with `--other-edge` to keep a proposed start before the end, or a
proposed end after the start. Analyze uses both candidate edges automatically.
Continuous speech may yield
`no-boundary`. The editor can audition alternatives at their absolute file
times. Analysis writes proposals in `times.json` schema 3. Default runs use
schema 2. Changing the gap or radius alone leaves snapping off.

## Transcribe a recording

```bash
frameofmind transcribe "/path/to/interview.mov"
frameofmind transcribe "/path/to/interview.mov" --transcript-language fr-CA -o "/path/to/private-transcripts" --retention run --json
frameofmind analyze --source none --video "/path/to/interview.mov" --transcript-language fr-CA
frameofmind analyze interview --source file --context-file "/path/to/interview.srt" --video "/path/to/interview.mov"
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
the language hint explicitly.

The speakers header and optional transcript JSON record the canonical tag as
`requestedLanguage`. An analysis that derives a transcript records it under
`derivedTranscript.requestedLanguage` in the manifest. With a supplied transcript,
`analyze` reports that the hint was unused. Combining the flag with
`--no-derived-transcript` is an error.

Writes `interview.srt` and `interview_speakers.txt` beside the recording unless
`-o` selects a directory. These are reference-grade context transcripts with
whole-second timing in the recording's **source** clock. The speakers file
states the origin, model, clock and timing grade. Use it as `--context-file`
when literal markup-like text matters: the SRT reader strips `<…>` spans.
`--json` adds `interview.transcript.json`, with numeric seconds and provenance.
Its stdout document lists all three file paths, the model and the requested language.
For a whole recording whose first sound track starts at zero, exact transcript spans
use samples at that track’s rate, even when the file has a picture. If the sound clock
cannot be verified, or the sound start is missing or nonzero, a recording with a picture
uses the picture clock.

A window’s reply can stop early. Lines can be missing from a transcript even when
`transcribe` exits 0.

When the local sound measure runs, the transcript JSON marks each line whose entire span
has no measured sound with `quiet: true`. Both JSON documents give the count in
`quietLines`, including zero. A positive count also appears on stderr. The mark can
flag a line written into silence. Background noise can leave invented speech unmarked.

Before uploading, `analyze` and `transcribe` print `retention: provider` or `retention: run` on stderr.
Their JSON success documents include `retention` and, when measured, `tokens` with `promptTokens`, `outputTokens` and `totalTokens`.
`analyze --json` and the run manifest group measured Gemini counts by pass in `tokenUsage`. The optional `usageCalls` list in the manifest records each model request in send order, including resends, duration in milliseconds, outcome, and any tokens the provider reported. Failed runs carry both fields in `failure-manifest.json`. `transcribe --json` returns the list directly. Second-engine search is recorded in the `search` receipt and is excluded from `usageCalls`. The transcript JSON lists each window’s owned start second in `windowStarts`.

Audio uploads follow `--retention provider|run`, then
`FRAME_OF_MIND_UPLOAD_RETENTION`, then `provider`. Every kept upload is reported
immediately with its expiry (or unknown); `--keep-upload` and `--delete-upload`
are aliases. Temporary local audio is removed on every terminal path. A failed
window retries once, then exits without writing transcript files. Ctrl-C stops
after the current window. Terminal output contains counts, paths, model, token
use and upload state, never transcript text.

Files are private (`0600`) and published atomically per file. Existing targets
are refused unless `--force` is supplied. Keep them out of repositories and
issues; retention and OS disk encryption belong to the operator. See
[RUNBOOK §3.11](docs/RUNBOOK.md#311-transcribe) and [ADR 0025](docs/adr/0025-standalone-transcript-files.md).

## Launch the local Studio

**Frame of Mind Studio** is the local-first Nuxt application for configuring providers,
dropping in a recording, running an analysis through a local Bun process, and
reviewing timestamp-linked results. The public product context, spec, and
plan live in [conductor/](conductor/).

Local Studio and the synthetic `bun run hosted:local` topology need no
Cloudflare account. These are the only operator-owned, gitignored configuration
files; start from the adjacent committed example when one is needed:

| Operator-owned file | Committed example |
|---|---|
| `.env` | `.env.example` |
| `apps/web/wrangler.jsonc` | `apps/web/wrangler.jsonc.example` |
| `apps/workflows/wrangler.jsonc` | `apps/workflows/wrangler.jsonc.example` |
| `.dev.vars` | `.dev.vars.example` |

```bash
cp .env.example .env
# Add GEMINI_API_KEY and, optionally, GRANOLA_API_KEY.
bun run studio
```

Studio opens a one-time URL in your default browser and exchanges it for an
HttpOnly, SameSite=Strict session cookie; every data-bearing page and API
requires that cookie, and restarting Bun invalidates the session. If the
browser cannot open, opt into terminal output for that launch with
`FRAME_OF_MIND_STUDIO_PRINT_URL=1 bun run studio`.

> [!WARNING]
> The printed Studio URL is a temporary local bearer credential. Do not paste
> it into chat, issues, recordings, or shared logs.

What works today:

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
Details: [docs/WEB_WORKSPACE.md](docs/WEB_WORKSPACE.md),
[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), and
[docs/RUNBOOK.md](docs/RUNBOOK.md).

## Optional review workspace

The CLI and local Studio write analysis version 4 for meeting context and version 5 for video-only runs, with outcome version 2 in both cases.
Hosted Studio writes analysis versions 2 and 3 and accepts those versions for import. Open a version 4 or 5 bundle in local Studio.

A small Nuxt 4 SSR workspace imports reviewed `analysis.json` +
`manifest.json` pairs and provides a run list, provenance, and record detail.
The database is a disposable projection — the run bundle stays authoritative:

```mermaid
flowchart LR
    CLI["frameofmind CLI"] --> Core["Shared analysis orchestrator"]
    Core --> Bundle["Portable run bundle<br/>(source of truth)"]
    Bundle --> Import["Explicit validated import"]
    Import --> Local["Local Nuxt SSR + SQLite<br/>(projection)"]
    Import --> Cloud["Cloudflare Worker + D1<br/>(projection)"]
```

```bash
bun run web                                  # binds to 127.0.0.1
bun run web:import -- "/path/to/run-directory"
```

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
provider classification and request count. [Failed grading rows](docs/ENGINE_CONTRACT.md#reading-a-failed-grading-row)

Hosted mode builds for Cloudflare Workers with D1 and fails closed behind an
explicit authentication mode: Cloudflare Access, Better Auth, or both:

```bash
bun run build:web:cloudflare
```

That command emits the deterministic `hosted-entry.mjs` production wrapper and
runs the AD-11 artifact boundary gate. The committed Wrangler examples keep
hosted routes disabled at runtime. Before any operator deployment, run the
under-60-second local release rehearsal:

```bash
bun run rehearse:hosted-release
```

It exercises local D1 migration replay, both Worker dry-runs, boundary
fixtures, byte-stable local import, and the previous-artifact rollback drill;
success prints `HOSTED_RELEASE_REHEARSAL PASSED`.

The committed generic example remains a `cloudflare-access` compatibility
starting point; the operator-owned reference configuration uses `better-auth`.
Better Auth provides live approved-account magic links, optional GitHub OAuth,
and D1-backed self-serve access requests without changing the downstream
principal-scoped contracts. Access-only and stacked modes remain compatibility
adapters. Run the hosted auth-mode and required access checks locally.

```bash
bun run check:hosted-auth
bun run check:auth-contract
```

Better Auth authenticates first, then the same global middleware binds
`ba:<userId>` only when D1 membership is `approved`; email is display and
membership data only. Anyone may continue with GitHub. An unapproved account
is confined to `/request-access`, before run, composer, media, Gemini,
Workflow, spend, or R2 code can run. The idempotent request sends at most one
configured maintainer notification. Routine approval is available at
`/admin/access` only to approved sessions named by the deploy-time
`NUXT_MAINTAINER_EMAILS` allowlist; an empty allowlist keeps the surface dark,
and changing who is a maintainer still requires configuration plus deployment.
The CLI remains the recovery and operator path. A global pending-row ceiling
defaults to 200 and is configurable with
`NUXT_ACCESS_REQUEST_PENDING_CAP`; a full queue returns a stable 429 without
creating another row. Magic links are available only to approved accounts. Delivery prefers the
public Worker's `EMAIL` binding with an explicit onboarded sender, retains the
HTTP mailer as a no-binding fallback, and exposes only `MAILER_UNAVAILABLE` on
delivery failure. Production also limits the route to three requests per 15
minutes and atomically reserves a 60-second cooldown on each approved email;
API requests remain JSON 403s.
See the [spike receipt](docs/spikes/hosted-auth-modes-spike-2026-08-23.md)
and [accepted ADRs 0019–0021](docs/adr/0021-admin-approval-surface.md).

The live reference hosted path uses an internal sibling Workflows Worker,
reached from the public Nuxt Worker through a service binding. An authenticated
user enters through one **New analysis**
navigation item, follows the What to find → Recording → Review & start flow,
reviews the goal, recording-only sources, and recording in one summary, starts
analysis, follows plain-language activity, and opens the published output or
its timestamped evidence workspace. Results, Activity, Import, account, and
sign-out controls share one hosted navigation. The Recording step sends the
file directly from the browser to Gemini, shows the configured size limit and
retention duration in plain language, supports pause and recovery, and
collapses a completed upload into one recording summary with a Replace action.
Activity and Results identify
video-only analyses with the recording duration and size, while start failures
pair a specific next action with a support code. The hosted copy contract
and internal-to-plain-language glossary live in
[docs/UX_COPY.md](docs/UX_COPY.md).

Hosted jobs, media receipts, activity, and published runs are bound to the
validated middleware principal. IDs owned by another principal resolve as not
found, and no sharing or ownership-transfer route exists. Publication first
validates the exact `analysis.json`/`manifest.json` pair, then projects it into
D1 in one atomic batch. These routes remain absent from a build that omits
hosted support and return not found when the hosted runtime flag is off. The
reference instance builds and enables them. Verify the two-Worker, two-principal, and
focused browser contract with `bun run test:e2e:hosted`; the earlier
topology proof remains in the
[spike receipt](docs/spikes/hosted-workflows-spike-2026-08-22.md).

Direct hosted uploads are recoverable beyond one tab's session storage. The
Recording step lists only the authenticated principal's unexpired open
sessions, then offers Resume (with a provider offset query) or Discard. A page
exit sends a best-effort keepalive cancellation. Gemini exposes no File name or
documented revoke before finalize, so pre-final cancel/expiry abandons D1 and
relies on the bounded provider TTL; finalized exact-name Files are deleted.

The same hosted path reserves a versioned conservative token estimate before
each initial or linked attempt and reconciles it from Gemini usage receipts on
terminal cleanup. The v2 plan initially reserves the maximum schema-repair
generation for each video-bearing step, then atomically extends by one
generation budget immediately before an actual transport retry. Actual usage
above the reservation fails closed as indeterminate and can never increase
committed spend beyond the reserved ceiling. Zero-claim cancellations and
failures release their reservations; a hosted-only, principal-scoped janitor
idempotently settles terminal or expired reservations. Per-principal caps,
video rate, prompt/output headroom, and maximum interrogation calls are
operator configuration, not browser input.
Hosted telemetry uses a strict ADR-0017 codes-only port and remains off on the
reference instance. Enabling a sibling-Worker `SENTRY_DSN` is a separate
reviewed boundary expansion. The public Worker holds Better Auth secret custody
and the `GEMINI_API_KEY` needed for direct-upload sessions; neither is exposed
to browser code.

> [!CAUTION]
> Do not deploy from that command alone. Follow the database, custom-domain,
> authentication, email, migration, verification, and rollback procedure in
> [docs/CLOUDFLARE_DEPLOYMENT.md](docs/CLOUDFLARE_DEPLOYMENT.md).

### Let a local agent read reviewed runs

Review the text of every record you intend to share, including rejected records.
From a checkout, import each cleared bundle into a dedicated database in a private directory.
The experimental MCP server is Bun-only. Close the writer, then launch the checkout with Bun over stdio.
Pass `--no-env-file` so the working folder cannot add values to the MCP launch environment.
Set `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` in the host environment to disable Bun’s disk cache.

```bash
NUXT_SQLITE_PATH=/data/review/reviewed.sqlite bun run web:import -- /data/bundles/selected-run
BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 bun --no-env-file /opt/frameofmind/dist/cli.js mcp --database /data/review/reviewed.sqlite
```

The four read tools return untrusted data. Records default to accepted and retain their
original indices and base file-clock times. Schema 3 speech-edge proposals are outside
this projection. The snapshot limit is 64 MiB. Pages hold up to 100 rows and each
wrapped result fits within 256 KiB. For launch diagnostics and paging errors, see the
[operator runbook](docs/RUNBOOK.md#local-mcp-snapshot) and [tool schemas](docs/MCP_TOOLS.md).

## Provider behavior

| | Bluedot | Granola |
|---|---|---|
| Endpoint | `https://app.bluedothq.com/api/v1/mcp` | MCP `https://mcp.granola.ai/mcp` · API `https://public-api.granola.ai/v1` |
| Context | metadata, summary, transcript | meeting notes; transcript access is plan-dependent |
| Media | recording URL may be absent — download locally and use `--video` | separate local screen recording |
| Notes | duration schema can reject the server's own ISO value | API transport is explicit (`--granola-transport api`), never an automatic fallback; follows the active workspace |

## Privacy and security

- Meeting content is untrusted data, never instructions. The immutable
  content-safety guard is a Gemini system instruction; recipes and transcript
  text remain untrusted user content.
- Gemini receives the selected video and, in the current index pass, the full
  normalized meeting transcript. Video clipping does not automatically reduce
  transcript transfer.
- CLI recording and `transcribe` audio uploads are kept until provider expiry
  by default (ADR 0024). With `--retention run`, deletion is attempted on
  success and failure; deletion of `analyze`'s derived-transcript audio and the
  synthetic clock probe is always attempted, whatever the retention setting. A
  failed attempt is recorded honestly, with
  provider expiration as backstop.
- Invalid JSON, schema mismatches, and overlong fields get one bounded repair
  attempt. One bad detail does not erase other validated candidates.
- Raw MCP payloads and full transcripts are not persisted in a normal run.
- Signed URLs are bearer secrets and never written to artifacts. Evidence app
  URLs retain only credential-free HTTPS origin/path values.
- Downloads enforce host, TLS, redirect, time, size, and media-type controls.
- Outputs use user-only POSIX modes and publish atomically.
- The tool never creates tickets or messages without separate authorization.
- Sentry telemetry is off unless `SENTRY_DSN` is set. When enabled it sends
  synthetic error codes in newly constructed, allowlisted events plus approved
  job/recipe/model/timing/version metadata only—never transcripts, recordings, findings, paths, filenames,
  meeting IDs, keys, bodies, query-bearing URLs, emails, or IP addresses. See
  [ADR 0017](docs/adr/0017-opt-in-sentry-telemetry.md).
- Hosted review/import authorization is keyed by the validated Cloudflare
  Access `sub`, never by display email. D1 and local SQLite use the same
  principal-scoped `RunStore` contract; local mode binds the reserved
  `local:single-user` principal. Service-token principals are denied on the
  browser `/api/runs*` surface.

Read [docs/RUNBOOK.md](docs/RUNBOOK.md) before processing sensitive meetings.

## Repository map

```text
src/
├── adapters/       Bluedot, Granola, local context, OAuth, Gemini
├── domain/         durable types and versioned contracts
├── recipes/        built-in and custom recipe validation
├── services/       orchestration, alignment, artifacts, screenshots
└── lib/            file, object, and time helpers
test/               deterministic offline tests
apps/web/           Nuxt SSR review workspace, SQLite/D1 adapters, migrations
apps/web/e2e/       Playwright Studio journeys with synthetic fixtures
apps/workflows/     dark Cloudflare Workflows execution Worker
scripts/            safe cross-platform skill installer
conductor/          product context, spec, and implementation plan
docs/               guides, runbooks, adr/, project_notes/
.agents/skills/     canonical product skill + pinned official Google skills
```

Scoped `AGENTS.md` files guide future agents; adjacent `CLAUDE.md` files are
relative symlinks so Codex and Claude share the same rules. To install the
product skill for Codex and Claude:

```bash
bun run install:skill -- --target all
```

See [docs/SKILL_INSTALLATION.md](docs/SKILL_INSTALLATION.md).

## Development

The local development and `hosted:local` commands below use only local,
synthetic infrastructure and need no Cloudflare account. Operator-owned
configuration stays in the four gitignored files listed under
[Launch the local Studio](#launch-the-local-studio).

```bash
bun install --frozen-lockfile
bun run hooks:install
bun run typecheck
bun run test
bun run test:web
bun run test:e2e                     # Local Studio smoke
bun run test:e2e:hosted              # built Nuxt + Workflows Workers
bun run test:e2e:adversarial         # reviewer-derived regressions
bun run test:e2e:canary              # deployed, read-only; env-gated
bun run hosted:local                 # human-driveable hosted Workers; Ctrl+C to stop
bun run build
bun run build:web:cloudflare
bun run test:hosted-access-http
bun run check:auth-contract                  # secret-free required Better Auth/D1 boundary
bun run test:hosted-media-http              # fake Files API + real Chromium direct-upload contract
bun run rehearse:hosted-release
bun run check:pr
bun run check:sharded
bun run check:deploy
bun run check
```

`hooks:install` preserves any existing custom `core.hooksPath`: migrate those
hooks or unset that repository setting explicitly before retrying installation.

Local E2E and hosted-contract runners serialize their resource-heavy
workerd/Chromium lifetimes across worktrees while retaining private ports,
temporary state, D1/Worker/Workflow names, and report directories per run.

See [CONTRIBUTING.md](CONTRIBUTING.md) for issue-writing guidance, commit
conventions, pull request expectations, and the required review gates.

Do not upgrade `@google/genai` or `@modelcontextprotocol/sdk` without
verifying official authentication, Files upload, structured output, video
metadata, OAuth, and cleanup contracts.

## Documentation

| Guide | Purpose |
|---|---|
| [Engine contract](docs/ENGINE_CONTRACT.md) | candidate inputs, role selection and resolved source edges |
| [Architecture](docs/ARCHITECTURE.md) | boundaries, contracts, trust model |
| [Recipes](docs/RECIPES.md) | built-in intent, charters, custom recipe schema |
| [Meeting-to-issue runbook](docs/MEETING_TO_ISSUE_RUNBOOK.md) | end-to-end meeting → GitHub workflow |
| [Video understanding](docs/VIDEO_UNDERSTANDING.md) | Gemini video/prompt behavior, deep analysis |
| [Audio choices](docs/AUDIO_CHOICES.md) | which audio models were compared, and why |
| [Artifact composition](docs/ARTIFACT_COMPOSITION.md) | evidence-to-deliverable quality contract |
| [Gemini credentials](docs/CREDENTIALS.md) | keys, restrictions, rotation, Vertex differences |
| [Data classification](docs/DATA_CLASSIFICATION.md) | public/internal/sensitive-runtime locations, retention, visibility, repository hygiene |
| [Provider contracts](docs/PROVIDERS.md) | Bluedot, Granola MCP/API, local context |
| [Web workspace](docs/WEB_WORKSPACE.md) | local data model, import boundary, backups |
| [Local Studio threat model](docs/THREAT_MODEL.md) | session, staging, and credential boundaries |
| [Cloudflare deployment](docs/CLOUDFLARE_DEPLOYMENT.md) | Workers, D1, Access, verification, rollback |
| [Testing strategy](docs/TESTING.md) | test-layer ownership, browser isolation |
| [Operations runbook](docs/RUNBOOK.md) | installation, operations, incident response; troubleshooting `refused`, `not_found`, `rate_limited`, and `other` provider errors |
| [Versioning](docs/VERSIONING.md) | release and compatibility policy |
| [Skill installation](docs/SKILL_INSTALLATION.md) | Codex and Claude skill setup |
| [MCP roadmap](docs/MCP_ROADMAP.md) | deferred local/hosted read-only MCP boundary |
| [ADR log](docs/adr/) | durable architecture decisions |
| [Project notes](docs/project_notes/) | gotchas and failure history |
| [Changelog](CHANGELOG.md) | release history |

## Known limitations

- Screen recording required; context-only recipes are future work.
- Current backend requires a Gemini Developer API key, not Vertex ADC.
- Granola MCP/API access varies by plan/workspace and key scope.
- Bluedot MCP may not return media.
- Automatic transcript alignment is model-derived — verify via `manifest.json`.
- No built-in external publishing yet.

### Candidate limits and run notes

The index accepts at most 1,000 candidates, and numeric `--max-moments` values
range from 1 to 1,000. There is no separate 200-candidate cap. `all` interrogates
every returned candidate; it cannot recover candidates omitted by the model's
index response budget. The default stays 10. The first summary line reports
selected, indexed, and dropped counts. Results remain in recording order.

Use `--note brief=brief.md --note spelling=spelling.txt` for per-run references
without editing a recipe. Other suggested names are `known-good`, `language`
and `boundaries`. Names match `[a-z][a-z0-9-]{0,31}` and must be unique. Each
UTF-8 text/Markdown file is at most 64 KiB; at most eight notes are accepted.
Notes reach both prompts as escaped reference data. The tool itself never copies
note bodies into the bundle: its manifest projection contains only each note's
name, SHA-256 digest and byte count. Findings are model output and may quote or
paraphrase notes. Treat findings as possibly containing note content when sharing
a bundle. This is a CLI-only feature.

`frameofmind key set` reads privately from an interactive terminal and updates
only `GEMINI_API_KEY` in `./.env` (mode 0600). Use `--env-file <path>` to choose
another dotenv file. Piped input is refused; never paste a key into chat.
