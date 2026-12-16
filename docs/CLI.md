# Command-line guide

Every `frameofmind` command and its options, with the rules a run follows. Start
with the [README](../README.md) if you have not run an analysis yet.

- [Analyze a recording](#analyze-a-recording)
- [Options for `analyze`](#options-for-analyze)
- [What a run writes](#what-a-run-writes)
- [Analyze or transcribe part of a recording](#analyze-or-transcribe-part-of-a-recording)
- [Transcribe a recording](#transcribe-a-recording)
- [Search recordings in a named library](#search-recordings-in-a-named-library)
- [Start a CLI job](#start-a-cli-job)
- [Every command](#every-command)
- [When a command is refused](#when-a-command-is-refused)

For exact times, offsets and speech snapping see [Clocks and snapping](CLOCKS.md).
For keys and engine choice see [Credentials](CREDENTIALS.md).
For JSON output and exit codes see the [CLI and MCP contract](MCP_TOOLS.md).

## Analyze a recording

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
documented in [RECIPES.md](RECIPES.md).

With an explicit transcript offset, timestamped context is windowed to the
video duration and rebased before indexing. Candidates starting at or after
the known video end are dropped before the moment limit, receive no detail
calls, and are counted as `outOfRange` (issue #120). Unknown duration disables
that guard and is stated in the summary.

### Model and thinking level

The pipeline uses the official `@google/genai` Files API (pinned in `package.json`) and
defaults to `gemini-3.8-flash`. `gemini-pro-latest` is accepted for in-depth
runs but is a mutable alias, so it is less reproducible than a pinned model.
On `analyze` and `analyze start`, use `--thinking-level low|medium|high` to set
the level for every model request, for example `--model gemini-4-hydrogen --thinking-level medium`.
Omit the flag to use the model’s own setting.

### Which engines run

For ordinary analysis, `TWELVELABS_API_KEY` makes Twelve Labs available to a chosen route. To use it by default, select its key command or set `"defaultRoute": "two-engines"` in private account settings. For one run, use `--route two-engines`. With both engines selected, Twelve Labs proposes and Gemini grades. Use `--proposer` and `--grader` to choose either engine. `--dry-run` previews recipients and retention for the selected recording. When the route selects Twelve Labs and the recording exceeds 200 MB, it receives the recording in pieces at a storage host named on the run’s opening lines. An unsafe host or non-HTTPS address stops the upload with `storage-host-refused`. An interruption can leave pieces there after expiry. Doctor and both library listings count pending multipart receipts. The same transfer and forbid setting apply to `library add`. Use `--forbid-twelvelabs-multipart` to forbid this transfer or select a shorter range with `--from` and `--to`. Doctor reports the Twelve Labs receipt folder and whether it can be read safely. Unreadable receipts switch the default route to Gemini.

### Longest recording

`FRAME_OF_MIND_MAX_VIDEO_SECONDS` sets the local CLI/Studio video duration limit in positive integer seconds. The default is `7260` seconds (two hours with one minute of grace). An explicit limit is exact. Known longer recordings fail before transcription or upload. Unknown durations proceed unchanged.

## Options for `analyze`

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
[runbook](RUNBOOK.md) for cancellation and spend bounds.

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
still removed. Studio retention is unchanged; see [ADR 0024](adr/0024-upload-retention-is-an-operator-setting.md).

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

## What a run writes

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
[RUNBOOK §3.11](RUNBOOK.md#311-transcribe) and [ADR 0025](adr/0025-standalone-transcript-files.md).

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

What the run adds stays until you delete it or the provider's index expires. After a key rotation, a live list reports how many receipts the provider proved belong to the same account in `adopted`. It checks the index entry and source asset separately. Each live row has `checkedInThisRun`. If a library is busy or a read fails, its unchecked rows show their last known state and stderr names the library and reason. Local listing shows all last known rows and whether each belongs to the current key. Without an available key or a stored account scope, ownership is unknown. A timed-out run can resume with the same recording, selection and library. If indexing failed, the list shows `failed` and `index-failed`. Delete that receipt before adding the recording again, or analyse the file on its own. [Engine contract](ENGINE_CONTRACT.md)

## Start a CLI job

> Experimental. The job commands may change or be removed in a later release.

A consumer can start analysis or transcription, read its job ID at admission,
and check or cancel it from another process. Use `analyze dry-run` to check a
recording's size, duration, model and retention locally. The start command
requires explicit folder, spend and retention grants. Reuse the same output
folder and request ID when an admission reply is lost.

[Job commands and receipts](MCP_TOOLS.md#cli-jobs) ·
[Operating example](RUNBOOK.md#running-a-cli-job)

## Every command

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
[Command-line JSON contract](MCP_TOOLS.md#command-line-json)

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
exits 1 on a frame-count mismatch in text mode. With `--json` it reports `ok: false` and the mismatched range at exit 0. See the [local media procedure](RUNBOOK.md#310-prepare-and-verify-local-media).

Use `map` with the timeline exported alongside an edited sequence. A lookup
such as `frameofmind map edit.otio --at 100f` reports the source file, the
frame value stored in the edit, and the frame counted from the start of the
media. Reverse lookup finds each use of that file value. Overlapping video
tracks have separate rows, topmost first. [Timeline lookup procedure](RUNBOOK.md#313-map-an-exported-sequence-to-source-frames)

## When a command is refused

- [Usage refusals](RUNBOOK.md#cli-usage-refusals): every `error.details.reason` for exit code 2.
- [Invalid recipe files](RECIPES.md#invalid-recipe-files): what each `cause` means and how to fix it.
- [Faults and process exits](MCP_TOOLS.md#faults-and-process-exits): all other error codes.

## Install details

### The standalone download

Programs can run `frameofmind capabilities --json` to discover commands, options and
schema versions. Use `doctor --json` for readiness, `recipes --json` for recipe IDs,
and `--version --json` for the tool version. Each release ships the CLI schemas beside
the bundle. See the [CLI and MCP contract](MCP_TOOLS.md).

Releases from `v0.6.0-beta.2` on include `THIRD-PARTY-NOTICES.txt` beside `frameofmind.mjs`.
If you redistribute the bundle, ship that release’s notices file with it.

The single-file build supports the CLI’s opt-in error reporting and analysis
spans. Automatic instrumentation of third-party modules is unavailable there.

### A source checkout

A build made this way prints its version with `+source`, for example `0.6.20+source`, in `--version`,
`doctor`, the `version` document and each run manifest. The linked command runs the files in `dist/`,
which do not change when you pull: run `bun run build:cli` again after every pull, or the command keeps
running the old code under the new number. A release file prints the plain version.
