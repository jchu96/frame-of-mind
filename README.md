<div align="center">
  <img src="docs/assets/frame-of-mind-mascot.png" alt="Frame of Mind's mascot: a small mint-green clay creature with a camera-lens eye and headphones, taking notes while watching a paused video" width="280">

# Frame of Mind

**It watched the whole meeting so you don't have to.**

[![CI](https://github.com/jchu96/frame-of-mind/actions/workflows/ci.yml/badge.svg)](https://github.com/jchu96/frame-of-mind/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/jchu96/frame-of-mind)](https://github.com/jchu96/frame-of-mind/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Quick start](#quick-start) ·
[What it does](#what-it-does) ·
[Recipes](#recipes) ·
[For editors](#for-video-editors) ·
[Studio](#local-studio) ·
[Privacy](#privacy) ·
[Documentation](#documentation)

</div>

Give Frame of Mind a recorded meeting, user call, demo or piece of footage and
tell it what you are looking for. It watches the picture as well as the words,
and returns findings you can check: each has a time, what was said, what was on
screen and, when one is available, a screenshot.

> "Turn this user call into bug reports, with the error text on screen and the
> second it appeared."

> "Who committed to what on this call, and by when?"

> "Find the decisions in this edit, and give me times I can cut on."

It runs on your machine and keeps its results on your disk. The recording is
sent to Google's Gemini for analysis, and to Twelve Labs only if you choose it.

> [!IMPORTANT]
> This is an early release. Findings come from a model: check them against the
> recording before you act on them or share them.

## Quick start

You need [Node.js 22 or newer](https://nodejs.org/en/download),
[ffmpeg](https://ffmpeg.org/download.html) ([what uses it](docs/RUNBOOK.md#ffmpeg-requirements-by-command)), the [GitHub CLI](https://cli.github.com)
and a [Gemini API key](https://aistudio.google.com/apikey).

**1. Download the tool** into an empty folder and check it arrived intact. On
Linux, use `sha256sum --check SHA256SUMS`.

```bash
gh release download --repo jchu96/frame-of-mind --pattern '*'
shasum -a 256 -c SHA256SUMS
```

**2. Add your key.** It is typed in privately and saved to `.env` in this folder.
`doctor` then shows whether the tool can see the key and ffmpeg.

```bash
node frameofmind.mjs key set
node frameofmind.mjs doctor
```

**3. Analyze a recording.** Start small with three findings.

```bash
node frameofmind.mjs analyze --source none \
  --video "/path/to/recording.mp4" \
  --recipe decisions \
  --max-moments 3
```

The run prints its folder when it finishes. Open `report.html` there first.

A run that finds more than it was allowed to examine says `partial`; raise
`--max-moments` or use `all` for full coverage. The default is 10.

> [!NOTE]
> The rest of the documentation writes the command as `frameofmind`. With the
> downloaded file, type `node frameofmind.mjs` instead. To get the short command
> and Local Studio, [install from source](#install-from-source).

## What it does

| You want to | Command | Guide |
|---|---|---|
| Get findings from a recording | `analyze` | [Command-line guide](docs/CLI.md#analyze-a-recording) |
| Work on part of a long recording | `analyze --from --to` | [Parts of a recording](docs/CLI.md#analyze-or-transcribe-part-of-a-recording) |
| Get a transcript and subtitles | `transcribe` | [Transcribe](docs/CLI.md#transcribe-a-recording) |
| Search many recordings by phrase | `library`, `analyze --query` | [Named libraries](docs/CLI.md#search-recordings-in-a-named-library) |
| Move a cut to the edge of speech | `snap`, `analyze --snap speech` | [Snapping to speech](docs/CLOCKS.md#snapping-to-speech) |
| Trace an edit back to the source frame | `map` | [Editing workflow](docs/EDITING_WORKFLOW.md) |
| Measure, shrink, cut or check a video file | `probe`, `proxy`, `slice`, `frame`, `verify` | [Local media](docs/RUNBOOK.md#310-prepare-and-verify-local-media) |
| Review runs in a browser | Local Studio | [Web workspace](docs/WEB_WORKSPACE.md) |
| Call it from a program or an agent | `--json`, jobs, `mcp` | [CLI and MCP contract](docs/MCP_TOOLS.md) |

Bluedot and Granola can supply the meeting's transcript and notes, and so can a
file you already have. With none of these, the tool makes a transcript from the
recording's own sound. See [meeting context](docs/PROVIDERS.md).

## Recipes

A recipe says what to look for.

| Recipe | Finds |
|---|---|
| `issue-review` (default) | bugs, wrong states, confusing steps |
| `decisions` | choices, reasons, alternatives, when to revisit |
| `requirements` | needs, constraints, acceptance criteria, edge cases |
| `action-items` | commitments, owners, dates, dependencies |
| `repo-plan` | change requests, risks, checks, open questions |
| `communication-coaching` | how something was said, its effect, missed cues |
| `teaching-points` | rules, reasons, numbers and diagrams an explainer video teaches |

You can [write your own](docs/RECIPES.md) as a JSON file and pass it with
`--recipe-file`.

## How it works

```mermaid
flowchart LR
    R["Your recording"] --> I["First pass<br/>the whole video, low resolution:<br/>where is something worth a look?"]
    C["Transcript or notes<br/>(optional)"] --> I
    I --> D["Second pass<br/>each moment, higher resolution<br/>and full-size stills"]
    D --> V["Checked on your machine<br/>format, times, evidence"]
    V --> B["Run folder<br/>report, data, screenshots"]
```

Both passes use Gemini, which defaults to `gemini-3.8-flash`. You can choose
Twelve Labs to find the moments and Gemini to examine them, or the reverse; see
[which engines run](docs/CLI.md#which-engines-run). `analyze --dry-run` shows who
would receive the recording before anything is sent.

Each run writes one folder:

| File | What it is |
|---|---|
| `report.html` | the findings to read, with screenshots inside |
| `analysis.md` | the same findings as text |
| `analysis.json` | the findings as data; this is the authoritative copy |
| `analysis-outcome.json` | what was found, examined, rejected or failed |
| `manifest.json` | how the run was made: model, recipe, times, file fingerprints |
| `moment-*.png`, `contact-sheet.png` | the screenshots |

A finding without evidence is rejected. Rejected findings stay in the data so you
can see them. [What a run writes](docs/CLI.md#what-a-run-writes) covers the rest,
including when to distrust words quoted from the screen.

## For video editors

Models are good at saying *which* moment and poor at saying *exactly when*. So a
time from a model stays marked as approximate, to about a second, and the tool
measures exact positions on the file itself.

```bash
frameofmind analyze --source none --video edit.mp4 --recipe decisions \
  --timeline-offset 0 --timecode-rate 23.976 --snap speech
frameofmind map edit.otio --at 100f
```

The first command finds moments and proposes cuts at the edges of speech, in your
sequence's frames. The second takes a frame in the sequence and names the original
file and frame. `map` needs an OpenTimelineIO export of the same edit.

Speech snapping works best on clean, close sound. When it cannot find an edge it
says `no-boundary`, and on a distant microphone that is most of the time.

Start with the [editing workflow](docs/EDITING_WORKFLOW.md), then
[clocks and snapping](docs/CLOCKS.md).

## Local Studio

Studio does the same analysis in your browser: add a recording, choose a recipe,
follow the run, and review each finding beside the video. It needs a source
install and no cloud account.

```bash
cp .env.example .env    # then add GEMINI_API_KEY
bun run studio
```

The [web workspace guide](docs/WEB_WORKSPACE.md) describes each page. A hosted
version also exists, with access by approval, at
[fom.flickerventures.com](https://fom.flickerventures.com); to run your own, see
[Cloudflare deployment](docs/CLOUDFLARE_DEPLOYMENT.md).

## Install from source

Install [Bun](https://bun.sh/docs/installation) 1.4.4 or newer as well as Node.js.

```bash
gh repo clone jchu96/frame-of-mind
cd frame-of-mind
bun install --frozen-lockfile
bun run build:cli
bun run build:web
bun link
frameofmind doctor
```

Run `bun run build:cli` again after every pull, or the command keeps running the
old code. The [runbook](docs/RUNBOOK.md#1-first-time-setup) covers ffmpeg, Windows
and upgrades.

Codex and Claude can use the tool through its skill:
`bun run install:skill -- --target all`. See
[skill installation](docs/SKILL_INSTALLATION.md).

## Privacy

- **Who receives the recording.** Gemini does, along with the full transcript if
  there is one. Twelve Labs does only when you choose it for a run or in settings.
- **How long Gemini keeps it.** Until Google expires it, normally after 48 hours.
  Pass `--retention run` to have it deleted when the run ends.
- **What stays with Twelve Labs.** A recording you add to a named library stays
  there until you delete it or the library's index expires.
- **What stays on your machine.** Reports and screenshots hold meeting content in
  files only your account can read. Full transcripts are not saved in a run folder.
- **What it never does.** It does not create tickets or send messages. Text in a
  recording is treated as data, not as instructions.
- **Error reporting** is off unless you turn it on, and never includes content.

The full list is in
[what the tool does with your content](docs/DATA_CLASSIFICATION.md#what-the-tool-does-with-your-content).
Use only recordings you are allowed to process.

## Known limits

- A recording is required. Notes or a transcript alone cannot be analyzed.
- A Gemini Developer API key is required for the default route. Vertex AI is not
  supported.
- A local video file can be up to 2 GB, and two hours long unless you
  [raise the limit](docs/CLI.md#longest-recording).
- When a transcript comes from a separate meeting service, its alignment with the
  video is estimated by the model. Check `manifest.json`, or set
  `--transcript-offset`.
- Transcripts carry whole-second times and can miss lines. Their word accuracy has
  not been measured against other speech models.

## Documentation

**Use it**

| Guide | What it covers |
|---|---|
| [Command-line guide](docs/CLI.md) | every command, option and output file |
| [Recipes](docs/RECIPES.md) | built-in recipes and writing your own |
| [Credentials](docs/CREDENTIALS.md) | keys, password managers, rotation |
| [Meeting context](docs/PROVIDERS.md) | Bluedot, Granola and local files |
| [Web workspace](docs/WEB_WORKSPACE.md) | Local Studio and reviewing runs |
| [Runbook](docs/RUNBOOK.md) | setup, operation, every error and its fix |
| [Meeting to issues](docs/MEETING_TO_ISSUE_RUNBOOK.md) | from a recorded call to GitHub issues |
| [Skill installation](docs/SKILL_INSTALLATION.md) | using it from Codex and Claude |

**Edit with it**

| Guide | What it covers |
|---|---|
| [Editing workflow](docs/EDITING_WORKFLOW.md) | from a Premiere Pro sequence to a source frame |
| [Clocks and snapping](docs/CLOCKS.md) | exact times, offsets, timecode, speech edges |

**Build on it**

| Guide | What it covers |
|---|---|
| [CLI and MCP contract](docs/MCP_TOOLS.md) | JSON output, jobs, exit codes, the MCP server |
| [Engine contract](docs/ENGINE_CONTRACT.md) | supplying your own candidates and words, choosing engines |
| [Versioning](docs/VERSIONING.md) | what may change between releases |
| [Artifact composition](docs/ARTIFACT_COMPOSITION.md) | turning findings into issues, procedures and reports |

**Understand it**

| Guide | What it covers |
|---|---|
| [Studies](docs/STUDIES.md) | what we measured, what it changed, and what is untested |
| [Architecture](docs/ARCHITECTURE.md) | parts, boundaries and trust |
| [Video understanding](docs/VIDEO_UNDERSTANDING.md) | how the model is asked, and what it gets wrong |
| [Data classification](docs/DATA_CLASSIFICATION.md) | where data lives and who can see it |
| [Threat model](docs/THREAT_MODEL.md) | Local Studio's security boundaries |
| [Decision records](docs/adr/README.md) | why it is built this way |
| [Changelog](CHANGELOG.md) | every release |

**Run or change it**: [Contributing](CONTRIBUTING.md) ·
[Testing](docs/TESTING.md) · [Cloudflare deployment](docs/CLOUDFLARE_DEPLOYMENT.md) ·
[MCP roadmap](docs/MCP_ROADMAP.md) · [Project notes](docs/project_notes/)
