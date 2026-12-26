# Changelog

All notable changes to Frame of Mind are documented here. The project follows
Semantic Versioning.

## [Unreleased]

## [0.6.21] - 2026-12-26

A release for one fault: **the detail pass failed with `NOT_FOUND` on some variable-frame-rate recordings.** For a moment of 10 seconds or more, the detail pass attaches up to three stills, each named after the picture it shows. On a variable frame rate a still is the next picture displayed after its sampled instant, so where one picture is held across two sampled instants, both stills are the same picture. Through 0.6.20 the second still was written over the first and the cleanup after the detail call deleted that file twice; the second delete failed the run with `NOT_FOUND` after the model had answered. The provider file was then deleted by the run's own cleanup.

### Fixed

- **A picture held across sampled instants is kept once on disk, under every label it was sampled at.** The request carries the same stills and labels as before, and a reply may cite any of them. A sampled still can no longer be written over a kept one.

### Not changed

- Recordings with a constant frame rate, whose sampled instants always show different pictures.
- Options, output fields, the number and size limit of stills and the contract version.

### Also in this release

- The Local Studio accepts the analysis versions the orchestrator writes (4 and 5).
- Runtime dependencies: @nuxt/ui 4.13.2, vue 3.5.46, commander 15.1.0, dotenv 18.0.10; development tooling moves to miniflare 5 and Wrangler 4.177.0. A stale nested Vite 8.1.6 (GHSA-p4f5-76q4-ffq7) is gone from the lockfile.
- Documentation: the README is a front page, with reference detail in `docs/CLI.md`, `docs/CLOCKS.md` and `docs/STUDIES.md`; `docs/AUDIO_CHOICES.md` records the audio models compared.

## [0.6.20] - 2026-12-16

A release for one fault: **low rumble hid quiet speech.** Through 0.6.19, the quiet-line marks and the speech snap compare each moment with the local noise floor over the whole band. On a recording with steady rumble or mains hum under quiet speech, the rumble set that floor, so audible lines were marked `quiet` and most speech edges came back as `no-boundary`.

### Changed

- **When low sound sets the floor, level is measured after a 300 Hz high-pass.** The tool now meters both the whole band and the filtered sound. When at least half of the first measure's local floors stand 8 dB or more above the second's, `snap` and `--snap speech` take every edge from the second, and `floorDbfs` and `speechAboveFloorDb` describe the filtered sound.
- **On such a recording a line is marked `quiet` only when neither measure hears sound in it,** so no line is marked that was not marked before.

### Not changed

- A recording whose floor is not set by low sound. Using the filter everywhere was tried and not taken: on synthetic room tone it moved edges as far as 745 ms outside the remark, and the full band keeps them.
- Options, output fields, the 10 dB and 1.5 dB thresholds, the ffmpeg call and the stated precisions.

### What was measured

| | Through 0.6.19 | Now |
|---|---|---|
| Synthetic, rumble under quiet speech: edges within 40 ms (of 128) | 24 | 94 |
| Synthetic, mains hum (of 128) | 98 | 128 |
| Synthetic, traffic (of 128) | 71 | 92 |
| Synthetic, clean, hiss and room tone (of 264) | 213 | 213 |
| Three real meetings, table microphone: edges within 100 ms (of 412) | 46 | 92 |
| The same, spoken remarks wrongly marked quiet (of 215) | 24 | 6 |
| The same meetings, close microphones: edges within 100 ms (of 412) | 151 | 149 |

- The meetings are from the AMI Meeting Corpus (CC BY 4.0), checked against its word times, which are themselves approximate. None of its audio or text is in this repository.
- An edge found before can be lost on such a recording, when its sound is mostly low. The result is then `no-boundary`, or the nearest edge of another remark within the search window, as for any remark the measure misses.
- Still open: rumble that raises fewer than half of the local floors is measured as before; a strong tone near the voice (150 Hz, say) can still hide quiet speech; from a table microphone about two edges in three have no boundary, and traffic can still place an edge up to about 210 ms outside the remark.
- Not run for this release: a full `analyze` or `transcribe` against the provider. These figures come from the measuring code run on local audio.

## [0.6.19] - 2026-12-10

A release for one fault: **candidates dropped before grading were invisible, and the run still read complete.** Through 0.6.18, a first-pass moment whose start is at or after the end of what the engine was sent was dropped before grading. Only a count was kept (`candidates.outOfRange`), and the status ignored it. In use, a run on a one-minute film indexed 9 candidates, graded 1 and reported `complete`; the other 8 had been set aside with no time or reason kept.

### Changed

- **A first-pass reply with such a moment is invalid** and gets the one regeneration that every invalid reply already gets, under the same note. If the only fault left in the second reply is such moments, the reply is kept and those moments are set aside; any other fault still fails the run, as before. The job transport does not regenerate: there a reply whose only fault is such moments is kept.
- **The record.** `analysis-outcome.json` (schema 2) gains the optional `setAside`: every candidate dropped before grading, in first-pass order. Each entry has its first-pass `ordinal`, its times as stated (`start` and `end` for a Gemini moment; `candidateId`, `startCount` and `endCount` for a row from a file or the second engine) and a code:
  - `window_outside_recording`: a time that does not exist in what the proposer was sent (Gemini always; the second engine on a ranged run; a row past the probed duration).
  - `window_outside_range`: a caller's file or a library search over whole recordings gave a window outside the requested range.
  - Its length equals `outOfRange`, and it is absent when nothing was set aside. The outcome's validator is strict, and the web import route uses it: roll readers forward before importing such bundles.
- **Not complete.** A run with any `window_outside_recording` entry is `partial`. A `window_outside_range` entry does not change the status, because the range is the caller's limit.
- **Said.** The log line (`…; K out of range (J stated past the end of the recording, so the run is partial)`), `analysis.md`, the HTML report and Studio's notice and export give the reason.

### Not changed

- No window is moved into the recording. A moment that starts inside the recording and ends past its end is graded as before, with its end at the recording's end.
- The first-pass request as first sent: the stored 0.6.8 digest test is unchanged. A regeneration differs from it only by its note, as before.
- Grading, items, times, stills, `analysis.json` and exit codes. Contract version 1, additive.
- Cost: one more first-pass call, only when the first reply states such a moment.

### What was run, and what was not

- The release owner ran the merged change once on a made-up film, with no real recording: 16 of 16 candidates graded, the run `complete`, nothing set aside.
- That run did not meet a set-aside candidate. The regeneration, the record and the `partial` status are proven by the tests with a stand-in engine.
- Not run here: a recording from the field.

## [0.6.18] - 2026-12-10

A release for one fault: **a finding lost on the last second of its window.** Through 0.6.17, the detail request told the engine to cite an evidence time "within the indexed candidate range START through END", and the reply check accepted END. The exact check that places the finding on the file treats END as the first second after the window, and it ran after the reply was accepted, so the candidate was dropped with no second attempt (`evidence_out_of_range`, `attempts: 1`). On one-minute films, where windows are a few seconds long, this left two of three runs `partial` in use.

### Changed

- **The request states the range as it is checked:** an evidence time at or after the window's start second and before its end second, on the file clock and on the clip clock.
- **A reply on or past the end second is invalid** and gets the one regeneration that every invalid reply already gets, with the fault named as before. No flag asks for it.
- **The record.** A candidate still lost only for its evidence time is listed in `analysis-outcome.json` as `evidence_out_of_range` with `attempts: 2`. A run through the job transport is not regenerated; there such a candidate is listed with `attempts: 1`. Before, an evidence time past the end was listed as `schema_validation` with the path `evidence.timestamp`. A format fault at that path is still `schema_validation`.
- **The second-pass request differs from 0.6.8's by that one sentence.** The stored 0.6.8 digest test now proves it: with the old sentence put back, the request hashes to the 0.6.8 digest.

### Not changed

- The tool never moves an evidence time into the window.
- Placement windows (the second engine's search route): their request, check and record are as in 0.6.17.
- The exact check, an item's times, the still's time, `analysis.json`, the outcome's shape and exit codes. Contract version 1.
- Cost: one more detail call only for a candidate whose first reply is on or past the end second.

### What was run, and what was not

- The release owner ran both versions on two made-up one-minute films, with no real recordings, using a recipe that asks for many short moments.
- 0.6.17: 18 runs, 239 candidates, 1 lost (`evidence_out_of_range`, `attempts: 1`).
- This change: 12 runs, 185 candidates, none lost, every run `complete`.
- These films trigger the fault about once in 240 candidates, so the figures show that the corrected request breaks nothing, not how much the change recovers. No regenerated reply was seen in these runs; the regeneration is proven by the tests with a stand-in engine.
- Not run here: a recording from the field.

## [0.6.17] - 2026-12-09

A release for one question: **what is on screen at this moment?** Through 0.6.16, `frame --at` took a frame number, a timecode label, or seconds that fell exactly on a frame. A time in seconds between two frames was refused, and at 30000/1001 almost every whole second is between frames. A recording whose frame rate varies was refused for every form, with a sentence naming `--timecode-rate from-media`, a flag the caller had not used.

### Changed

- **`frame --at` in seconds gives the picture on screen at that instant:** the last frame whose own time is at or before it. It is never refused for falling between frames. `--at` also takes `HH:MM:SS` and `HH:MM:SS.mmm` from file zero, the form an analysis writes, with two or more digits for hours.
- **A recording whose frame rate varies now gives a still.** When no one rate is proven for the picture (the rate varies, the gaps are uneven, or the timing cannot be verified), the still is placed on the file's own clock. This is the same test that puts an analysis on that clock. The tool cuts the chosen frame by its own time stamp and reads the stamp back from the encoder. If the two differ, the command fails and writes nothing.
- **The reply.** The `frame` JSON gains `requested` (the `--at` text, unchanged) and `moved` (true when the instant was not on the frame's own start). On a recording with no one proven rate, `at` is `{"clock": "source", "unit": "tick", "count", "tick", "seconds"}`. `count` is the frame's own stamp in the stream's time unit `tick`, and `seconds` is the same instant, a decimal when it terminates and otherwise `n/d`. The reply also carries `frameTiming`, the report `probe` gives. The text line says `(asked …)` when the still moved. On the file's own clock it states the count and says either "The frame rate varies" or "The frame timing is not proven", so there is no frame number.
- **Refusals on a recording with no one proven rate.** A frame number or a timecode label is refused because the clip has no frame numbers or timecode. `--timecode-rate` is refused because the clip has no one rate. Both use code `INVALID_RATE` with `details.reason` (`no-frame-numbers` or `no-one-rate`) and `details.frameTiming`, and the sentence also appears in the `--json` error.
- **`proxy`, `slice` and `verify`** still need one proven rate. They now say "This clip has no one proven frame rate (…). <command> needs one." in place of a sentence naming `--timecode-rate from-media`. Codes and exits are unchanged.

### Not changed

- `frame --at Nf` and a timecode label on a steady clip give the same picture bytes, the same `at` object and the same text line as 0.6.16, apart from the two added fields.
- `slice --from/--to`, `proxy`, `verify`, `probe`, `analyze`, `transcribe`, run folders and manifests are unchanged. No flag is added, no rate is guessed and no provider is called.
- Contract version 1, additive. A reader that refuses unknown fields must allow `requested`, `moved` and `frameTiming` in the `frame` reply, and the second shape of `at`.

### Cost

- On a recording whose frame rate varies, the time scan is the one `frame` already runs on a steady clip. The cut decodes only near the chosen frame. A still takes time in proportion to the recording's length.

### What was run, and what was not

- The release owner ran the pull request's head on made-up clips, with no provider and no upload: 26 of 26 checks passed. On a varying clip with B-frames and a four-second hole, and on a two-rate clip, each still was the last frame at or before the asked instant. Each reply stated that frame's stamp, and each picture matched an independent decode byte for byte. The refusals named no flag the caller had not used. On a steady 30000/1001 clip, `--at 44f` and a drop-frame timecode gave the same bytes, reply and text line as 0.6.16, and `1.5` gave frame 44, marked moved. A still at 5:00 of ten minutes of varying 1080p took 19 seconds. The same position on a steady clip took 39 seconds in 0.6.16.
- Not run outside made-up clips: a camera or screen recording from the field.

## [0.6.16] - 2026-12-09

A release for one question: **what did a run cost?** Through 0.6.15 a run folder held each pass's token counts summed (`tokenUsage`) and the JSON reply a grand total (`tokens`), but not the requests behind them. A resend after a provider status, a resend after no reply and a repair of a reply that did not validate were folded into one figure; the transcript and calibration requests had no record of their own; a failed run recorded no usage at all; and the second engine's token counts were not read.

### Added

- **`usageCalls`, every request the tool sent to a provider's model, once each, in send order.** An optional list in `manifest.json` and in `failure-manifest.json`, at most 16,384 entries. Each entry has:
  - `call` and `attempt` (whole numbers from 1): which logical call the request belongs to and which send of that call it was. Retries are the entries with `attempt` above 1; there is no separate counter;
  - `resendReason` (absent on attempt 1): `status` (the provider answered 429 or a 5xx), `no-reply`, or `repair` (the reply did not validate and was asked again);
  - `pass` (`transcript`, `index`, `detail`, `calibration` or `other`, the same words as `tokenUsage`), `engine`, `model`, `utc` (when it was sent);
  - `durationMs`: whole milliseconds from the send to the end of the reply or to the failure, by the tool's own clock;
  - `result`: `reply` (the provider returned a completed answer, whether or not the tool could use it), `refused` (the provider answered with an error status, then `status` holds it, or the second engine's task ended failed or cancelled) or `no-reply` (the tool read no answer, including a request still open when the manifest was written);
  - `candidateId` on a `detail` request: the candidate it graded;
  - `usage`, only when the provider stated valid counts: `promptTokens`, `outputTokens`, `totalTokens` computed as `tokenUsage` computes them, and, each only when the provider stated it, `cachedTokens`, `thoughtsTokens` and `promptByKind` (the provider's own split of the input into `picture`, `sound` and `text`).
- **A failed run reports what it spent.** `failure-manifest.json` now carries `tokenUsage` and `usageCalls` for everything sent before the failure, and the JSON error document of `analyze` and `transcribe` carries `tokens` in its details when anything was measured. Codes and exits are unchanged.
- **The replies.** `analyze --json` gains `tokenUsage` (per pass) beside `tokens`; the list stays in the run folder the reply names. `transcribe --json`, which writes no manifest, carries `usageCalls`. The `shoot` reply is unchanged; each recording's run folder carries its own list.
- **A cancelled run** that writes no run folder prints one line on stderr with the measured total: `tokens: {"promptTokens":P,"outputTokens":O,"totalTokens":T}`, and nothing when nothing was measured.
- **The second engine's counts.** Its analyze requests are listed with engine, model, attempt and result, and with `usage` only when its reply states both the input and the output count. They are not added to `tokenUsage`, which stays the first engine's.
- **Jobs.** A run started as a job now writes `tokenUsage` and `usageCalls` like a CLI run. A request the job's own grant stops before it leaves is not listed.

### Not changed

- `tokenUsage`, `tokens` and `engineCalls` keep their names, shapes and values. No new request is sent to any provider, and no count-tokens request. The tool computes no money.
- Nothing in an entry comes from the recording, the transcript, a prompt or a reply's text.
- Manifest schema versions are unchanged: every new field is optional. Contract version 1, additive: a reader that refuses unknown fields must allow `usageCalls`, `tokenUsage` in a failure manifest, `tokenUsage` in the `analyze` reply, and `tokens` in error details.

### Not covered

- Second-engine library search, status polls, uploads, indexing and storage are not in the list; the `search` receipt and the library receipts record them.
- The standalone `calibrate` command and Studio's reply are unchanged.
- Prices, and an estimate before a run.

### Checks

- The blocking audit of a pull request now covers only the packages inside the released CLI file, by name, and fails when it cannot tell; the full production audit runs in the nightly check. Nothing a user receives changes.

### What was run live, and what was not

- Run by the release owner on the pull request's head, on one made-up 29-second clip: a first-engine analyze (4 entries, each `reply`; the per-pass sums equal `tokenUsage`, and the reply's figures equal the manifest's); `transcribe` (1 entry, its usage equal to `tokens`); a run naming a model the provider does not have (exit 1, `PROVIDER_REFUSED`, a failure manifest with 4 entries, each `refused` with status 404 and no usage, and no `tokens` in the error because nothing was measured); and a run where the second engine proposes and the first grades (the second engine's entry carried both counts, stated by its reply).
- Not run live: a resend after a 503, a repair, a failure after tokens were spent, and a cancel. These rest on the tests, which use a fake provider. One real second-engine reply stated both counts; one sample does not show that the input count is always present.

## [0.6.15] - 2026-12-03

A fix release for one error. **Through 0.6.14, every recipe file that `analyze --recipe-file` refused got the same JSON error, whatever was wrong with it.** A missing label, an instruction one character too long, an unknown field, a file that was not JSON and an id that broke its pattern all answered `USAGE` with `reason: "invalid-recipe-file"` and nothing more, so a caller could not tell which one thing to fix. In text mode the tool printed the validator's whole list, about 40 lines for one missing field, and for a file that was not JSON a piece of the file's own text.

### Fixed

- **A refused recipe file says which field and why.** For `reason: "invalid-recipe-file"`, `error.details` gains:
  - `field`: where the first problem is. `file` for the file as a whole, otherwise a path such as `label`, `charter.exemplars[1].reason` or `searchQueries[0]`;
  - `cause`: one of ten fixed words: `not-json`, `missing`, `wrong-type`, `too-long`, `too-short`, `too-many`, `too-few`, `not-allowed-value`, `unknown-field`, `invalid`. `invalid` is every problem the other nine do not name: a segment definition id used twice, or a segment field that fits none of its kinds;
  - `limit` and `actual`, only with the four size causes: the limit that was passed and the count found, in characters for a text and in items for a list;
  - `otherIssues`: how many further problems the validator found in the same file.
- **Nothing from the file is repeated.** `field` holds only names the tool's own schema declares and list positions. The name of an unknown field is not returned: `field` then names the object that holds it, or `file` at the top level. `actual` is a count, never the value. This holds in JSON and in text mode, also for a file that is not JSON.
- **Which problem is first.** The validator's order, which follows the schema's order of fields and not the file's. It is the same for the same file every time. A file with a `charter` field is described as a charter recipe, any other as an instruction recipe; the two lists are no longer mixed.
- **A charter that renders too long.** A charter recipe whose fields each fit but whose rendered instruction passes 8,000 characters answers `field: "charter"`, `cause: "too-long"`, `limit: 8000`, with `actual` the length of the longer of the two instructions it renders to. The recipe's id is no longer printed.
- **Text mode prints one sentence** built from the same fields, for example `Recipe file is invalid: label is missing.` or `Recipe file is invalid: indexInstruction is too long (8001, limit 8000).`, in place of the validator's list.
- **What does not change.** The same files are accepted and refused as before, and a file that loads gives the same recipe, digest and revision. `reason`, `phase`, `sent`, the code `USAGE`, the message and exit code 2 are unchanged. A recipe file that does not exist still answers `NOT_FOUND`. Contract version 1, additive: a reader that refuses unknown fields in `error.details` must allow the new ones.

### Dependencies

- `tar` is overridden to exactly 8.0.5. A batch of advisories published on 2026-12-02 covers every 7.x release, and the one package that asks for `tar` states a range that stops below 8. Two of that package's own commands (installing and packaging a prebuilt binary) do not work on `tar` 8; nothing in this repository's install, build, test or release paths runs them. `tar` is in the web workspace's build chain only and is not in the released file. The override is looked at again by 2026-12-31 and goes when that package admits `tar` 8.
- No audit exception was added.

### Tests

- A stand-in tool that a test starts as its own process and that waits now ends by itself after 60 seconds. Before, a test run that died could leave such a process on the machine for good. Nothing in the tool changes.

### Not covered

- Only `--recipe-file` of `analyze`. Studio's own check of a custom recipe and every other usage error answer as before.
- Only the first problem is described; `otherIssues` gives the number of the rest, not what they are.
- For a text that holds characters outside the basic plane (many emoji), `actual` counts UTF-16 units while the limit is compared in code points, so `actual` can be higher than the count that was compared. It is never on the wrong side of the limit. For a text the tool trims (`searchQueries` items) `actual` is the trimmed length.

### What was run live, and what was not

Run by the release owner on a build of the release candidate, with made-up recipe files and a made-up clip:

- **Eleven refused files**, each with and without `--json`: a missing label; an instruction of 8,001 characters; an unknown field at the top level and one inside the charter; a file that is not JSON; an id that breaks its pattern; a search query of only spaces (`too-short`, 0 against a limit of 1); a file with two problems (the first named, `otherIssues` 1); a charter whose fields each fit but render past the limit (9,515 against 8,000); five allowed questions against a limit of four; a JSON list in place of an object. Each answered with the `field`, `cause` and counts described above, exit code 2, `reason`, `phase` and `sent` as before, and one sentence in text mode.
- **The marker word.** A word placed in a value, in the file that is not JSON and as an unknown field's name appeared in none of the outputs. The released 0.6.14 printed it in two.
- **A recipe file that does not exist** answered `NOT_FOUND`, exit code 20, as in 0.6.14.
- **Two valid files**, one instruction recipe and one charter recipe: the dry run's output was byte for byte that of the released 0.6.14. One live analysis of each, with one engine, on 0.6.14 and on the candidate: both completed, with the same recipe digest in the manifest on both builds and the revision `content-addressed` on both.

- **A text with characters outside the basic plane.** A label of 101 emoji was refused as `too-long`, with `actual` 202 against a limit of 100. Labels of 100 and of 51 emoji were accepted, as on 0.6.14. No test holds such a text.

Not run live:

- The causes `invalid` and `too-few`. These rest on the tests.

No engine request and no reading of an engine's reply changes in this release.

## [0.6.14] - 2026-12-01

A fix release for transcripts of large recordings. **Through 0.6.13, a transcript of a recording with a picture decoded every picture frame, in silence, before it cut any sound.** It did so to prove the picture's frame grid, which a transcript does not need. On a made-up 12.6 GB, 20.5-minute file that was more than three minutes with nothing on stderr; the fingerprint before it was also silent. A sound-only copy of the same recording started at once.

### Fixed

- **A transcript answers on the sound's own clock and does not read the picture.** For a whole recording that has sound, the clock comes from the first sound stream, in samples at its rate, whether or not there is a picture. Sound is still cut in seconds from the file's start, so a time in seconds means what it meant before. A window boundary can move by less than one picture frame, because it now sits on a sample. The window count, the last window's end and the `duration:` figure follow the sound's length.
- **What a reader sees for a recording with a picture.** The bounds in `transcript.json`, the source range and the coverage are in samples where they were in frames (or in stream ticks for a varying rate). The receipt gives `sourceLengthSamples`, has no `sourceTiming` word, and says the picture's timing was not read (`frameTiming.unread` is `unavailable`); it does not say there is no picture. The result documents keep their other fields. A sound-only recording already answered this way. A reader that expected frame bounds from a video's transcript must take sample bounds.
- **When a transcript still reads the picture.** With a picture present, a transcript takes the previous path, unchanged, and still decodes every frame when the sound stream's start is not 0 or is missing (sound that begins late, for one), or when the sound stream cannot give a sample clock: an unusable sample rate, a decode that is not continuous, or a sound decode that times out, fails or has no tool. A run that succeeded before does not fail now.
- **A step that reads the whole file says so.** Three lines on stderr, each printed when the step starts and again, byte for byte the same, every 30 seconds while it runs; `BYTES` is the file's size as a plain number:
  - `Reading the recording to fingerprint it: BYTES bytes.` in `transcribe` and `analyze`;
  - `Decoding every picture frame to measure its timing: BYTES bytes.` in `analyze`, and in a transcript on the previous path;
  - `Decoding the sound to count its samples: BYTES bytes.` when the sound's header states no length.

  Inside a job none of the three is printed. Lines that existed before are unchanged.
- **Local Studio: adding or deleting a recording while a job finishes.** Reading a media session's receipt no longer answers HTTP 500 when the receipt is rewritten at the same moment. The read still refuses a symbolic link and anything that is not a regular file.

### Dependencies

- `ws` moves from 8.21.1 to 8.23.1 past GHSA-37g9-w4hg-h9qr (memory exhaustion through unbounded automatic pong replies). It comes in through the Gemini SDK and is bundled in the released file; the tool's own source opens no WebSocket.
- `cross-spawn` moves from 7.0.6 to 7.1.2 past GHSA-ghv9-86vm-4v8m (command injection on Windows when spawning batch files). It is not in the released file.
- `tar` steps back from 7.5.22 to 7.5.21, below the range of GHSA-25mm-r35j-6hgm (a synchronous unpack that never completes after a failing entry; fixed only in 8.0.0, which the package that uses it does not admit). It is in the web workspace's build chain only and is not in the released file.
- Lockfile only; no audit exception was added.

### Not covered

- `analyze`, every run with `--from` or `--to`, and a recording with no sound are unchanged. `analyze` still decodes the picture, now with its line.
- A recording whose sound is delayed by an empty edit that still reports a start of 0: its tail can be left out of the transcript, as it already is for a sound-only recording of that kind.
- A unit other than the file's own. Converting a sample position to an editing timeline's unit is the reader's, through `exact-time`.

### What was run live, and what was not

- Run live by the release owner on a build of the merged change: transcripts of six small clips, with the window boundaries in seconds within one picture frame of 0.6.13's and no picture decode; on the made-up 12.6 GB file the wait before the first sound window is cut (up to the line that states the duration and the number of windows) fell from 228 seconds to 20 and 42 seconds in two runs, and what remains of it is the fingerprint; and the four-clip `analyze` check, unchanged (no printed second off, the sound-only clip right, the snap bench identical).
- Not seen live: a recording whose sound starts late, a sound stream with no stated length, a sound decode that times out, and the Studio receipt read under a concurrent write. These rest on stand-ins in the tests.

## [0.6.13] - 2026-11-29

A fix release for one case in grading. **Through 0.6.12, a grading call to Gemini that got no answer was not tried again, and the failed row did not say what had happened.** On the release candidates of 0.6.11 and 0.6.12, one analysis in five came back `partial` on its first run and complete on a second: each time one candidate failed with `generation_failed`, `attempts: 1` and no cause in any record. The record could not tell a stall at the provider from a fault of the tool.

### Fixed

- **A grading call that got no answer is sent once more.** "No answer" means the call ended with no HTTP status and the client recognised its own deadline or a network failure (the fixed fault `PROVIDER_UNREACHABLE`). The call is sent again once, after the same pause as a status retry, and stderr says `The grading call got no reply. Sending it again.` This happens once for one generation and counts inside the existing limit of five sends for it. A second failure is final. Because the wait for one call is unchanged, a stall can now cost that wait twice.
- **What is not sent again.** A refusal (401 or 403), a not-found and any status outside the retry set are not sent again, as before. Any other failure with no HTTP status is not sent again either. This includes a stall the client does not recognise as its deadline or a network failure: it gets no retry and reads `other`.
- **A failed row says what it was.** A `generation_failed` row in `analysis-outcome.json` gains two optional fields. `provider` holds the cause in the tool's own fixed words: `class` (`no_reply`, `refused`, `not_found`, `rate_limited` or `other`), `status` when there was an HTTP status, and `fault` when there is a fixed fault code. It never holds the provider's message. `sends`, 1 to 5, is how many times the failing generation was sent. The class `no_reply` exists only on this row; the run-failure manifest's list of classes is unchanged.
- **`attempts` keeps its meaning.** It still counts generations (1, or 2 after a schema repair), not sends, and its values are unchanged. A reader that refuses unknown fields on a failure row must allow `provider` and `sends`. Rows written by 0.6.12 still parse.
- **A schema for the outcome.** The repository now carries a JSON Schema for both versions of `analysis-outcome.json`, at `schemas/cli/analysis-outcome.schema.json`.

### Not covered

- Calls to the second engine, the index and transcription calls to Gemini, and a job on the queued transport (which has its own retry) are unchanged.

### What was run live, and what was not

- Run live on this fix by the release owner: the four-clip check of released behaviour on a build of the merged change. Its output was unchanged: none of 48 printed seconds was off, the sound-only clip was right, and the snap bench was identical.
- Not seen live: the retry itself. A stall cannot be provoked at the provider, so the retry, the `no_reply` row and the `other` row for an unrecognised failure rest on stand-ins in the tests until a real stall meets them.

## [0.6.12] - 2026-11-29

A fix release for named libraries: after a key change, and for a search across a whole library. **In 0.6.10 and 0.6.11, replacing the Twelve Labs key for the same account made the tool a stranger to everything it kept there:** each kept receipt was tied to the key that made it, so with a new key a search matched none of its hits, `library add` uploaded and indexed the same recording a second time, and `library delete` answered that it did not find the receipt (`NOT_FOUND`). Nothing was lost at the provider, but the tool could no longer reach it.

**In 0.6.11, a search across a library did local work for every recording with a hit, whatever its limit.** With `--max-shoot-moments 1` over a large library it copied, hashed and probed each such recording and wrote an empty run folder for it, and its first lines named the whole library as the bound. One search of 179 entries with a limit of 1 reported 155 runs and took eight minutes. No recording beyond the limit was uploaded.

### Fixed

- **A new key for the same account takes its receipts back.** A kept receipt now belongs to the account that holds its resources, shown at the provider, not to the key. Before a live `library list`, a `library add`, a run or a search that names a library, or a `library delete`, the tool reads the receipt's source at the provider with the key in use. Only when that source carries the receipt's own operation id, and nothing else it reads contradicts the receipt, is the receipt taken over ("adopted"). What is stored on this machine never decides this on its own. A receipt whose proof fails stays as it was: nothing is written, nothing is deleted. When the proof cannot be read (a network or provider failure), a run that names the library stops before any footage or search is sent, so that a failed read never causes a second upload.
- **What adoption writes.** The receipt file keeps exactly the fields it had, and 0.6.11 still reads it. Each adoption adds one dated line to `library-adoptions.log`, a private file beside the receipt directory. A run says once on stderr how many receipts it adopted, and the live list reply carries `adopted`.
- **A live `library list` shows every kept receipt.** A library it could not check in this run, because another run is working on it or a read failed, is still listed from the last known state. Each row of a live list carries `checkedInThisRun`; stderr names each library that was not checked and why (`busy` or `network`); nothing is written for those rows. A failed read no longer rewrites the receipt. A key the provider refuses now fails the list with `KEY_REFUSED`.
- **Two receipts for one recording are named.** Someone who added a recording again with a new key under 0.6.10 or 0.6.11 has two real copies in one library. Both are adopted. A search uses both; adding or running that recording with the library named is refused before any upload, with the new fixed reason `duplicate-entry` and both receipt ids, so that you can remove one with `library delete`. The tool never removes one by itself.
- **A refused key leaves no receipt.** A run with a library named, whose key the provider refuses on the first read, no longer leaves an unconfirmed receipt behind. Such receipts left by 0.6.10 or 0.6.11 are not touched.
- **A search across a library does only the work its limit names.** A recording with no window inside `--max-shoot-moments` gets no run: no copy, no upload, no engine call, no run folder and no row in `results`. `counts.runs` never exceeds `counts.scheduled`. The first lines on stderr now state a bound that holds: at most as many recordings as the limit, with the seconds and bytes of the largest ones. A recording outside the limit whose file is missing is no longer reported as `unmeasured`, because the file is not looked at.
- **Hits alone.** `--max-shoot-moments 0` is now accepted: it searches and ranks and grades nothing. It needs no Gemini key, opens no recording, writes nothing under the output folder and exits 0. The engine plan shows the grader as `none`.
- **The reply says the order.** The `--json` reply of a search across a library gains the list `ranked`: every kept window in the order scheduling uses, each with the recording's fingerprint, the candidate id, the rank, the query's ordinal, whether it was scheduled, and the path of the library entry that produced it, as this machine's receipt holds it. The path is local output only and is sent nowhere. `rank` is per query, so rows of two different queries are not comparable by rank; the order across queries is the scheduling order. Without `--json` each row is printed as one tab-separated line before the present lines. A parser that refuses unknown fields must allow `ranked`.

### Not covered

- A copy made for one run (no library) whose deletion was still pending under an earlier key is not retried with the new key. A named library is not affected.
- A receipt that never got a source at the provider, and an upload in pieces that did not finish, are not adopted and stay as they are.

### What was run live, and what was not

- Run live on this fix, with a new key for the account that made a made-up library: a run that names the library adopted its receipt and graded its hit; `library add` of the same recording resumed the receipt with no second upload; a live list adopted a receipt and reported it; the receipt file gained and lost no field, and 0.6.11 read the directory afterwards; a refused key left no receipt; a library that another run was working on was listed as not checked, with its line on stderr.
- Also run live for the first time: a whole-shoot search over two recordings, which reported two runs, no unmatched hit and four graded windows. The grader rejected all four.
- Run live on the search change, on a made-up library of two recordings: a limit of 1 gave one run, one run folder and one upload, and the first lines said at most one recording; a limit of 4 gave two runs as before; a limit of 0 with no Gemini key gave the ranked list, no run and no output folder, and exit 0.
- A library whose receipts are all deleted was run live on the release candidate (add, delete, add again: a new receipt, indexed; both copies then deleted and gone at the provider by id). It has no test.
- Not seen live: a search hit that the grader accepted, a source that belongs to another account, and the `duplicate-entry` refusal. These rest on stand-ins in the tests.

## [0.6.11] - 2026-11-28

A fix release for search. **In 0.6.10 a library search did not work:** `analyze --library NAME --query TEXT` found its hits and graded them, and then the run failed at the end, while writing the result, with no analysis written. A whole-shoot search reported each such recording as failed. Nothing else in 0.6.10 is affected: a run without a library and a search phrase never places a hit.

### Fixed

- A library search now writes its analysis. The fault was in what happens after the grader places a hit: stills taken across the whole hit were listed on the item although the placed span was narrower, and the result's own rule (evidence and images lie inside the item's exact span) then refused the whole run. Now an item lists only the stills inside its span; the stills the grader was shown stay on that grading call's record (`sentStillTimes`). When no still lies inside the span the item's still lists are empty, and no image or screen quotation is written for it.
- One row no longer fails a run. If the grader gives an evidence time outside the span it placed itself, that row fails with the reason `invalid-reply` and is counted with the failed rows; the tool does not widen the span or move the time, and the run completes with the rest.
- A whole-shoot result for a recording whose run failed now carries the reason, so a reader need not open the failure manifest.

### What was run live, and what was not

- Run live on this fix, on a made-up film in a library at the provider: the search, the grading, a complete run on one recording (three times), and a whole-shoot search that reports one run.
- Not seen live: a placed hit that the grader accepted. In every live run the grader rejected the hit. An accepted hit with a placement narrower than the hit is covered by a stand-in in the tests, on one recording.
- As in 0.6.10, the provider's indexing can take hours and can fail; the consumer's whole-job run has not been done on this version.

## [0.6.10] - 2026-11-28

A second engine, Twelve Labs, can find the moments or examine them, beside Gemini. You can keep recordings in a named library there, search one recording or a whole shoot by a phrase, and list and delete what is kept. The speech snap can now take a word time beside the sound, where a caller has one. **A run with nothing chosen behaves as 0.6.9 did: one engine, Gemini.** The candidates document stays at version 1 and no existing schema version changes; the new fields in replies, manifests and `doctor` are optional.

**Where your footage goes.** Footage goes to Twelve Labs only when that was chosen for this tool: its own key command, a flag or recipe that names the engine, a named library, `--route two-engines`, or `"defaultRoute": "two-engines"` in private account settings. A `TWELVELABS_API_KEY` that is in the environment for another program does not add a recipient: the run stays on one engine and says so, with the reason `second-key-ambient`. Before any request the first lines name each recipient and what it keeps; `--dry-run` and `doctor` show the same without a provider call. Every figure about the second engine and about search comes from made-up films and a small number of live runs; the consumer's whole-job run has not been done on this version.

### Added

- **Two engines, either role.** `--proposer` and `--grader` take `gemini` or `twelvelabs`. With both chosen and no roles named, Twelve Labs proposes and Gemini grades. `--route two-engines` or `--route one-engine` pins the route for one run; the flag wins over the account setting. With `--route two-engines` and no second key the run goes on with one engine and says so (`second-key-missing`). On the default route, when the second engine cannot deliver before material is sent, the run carries on with Gemini and names the reason; a chosen route fails with the arguments to retry.
- **What the second engine keeps.** Without a library, copies made for a run are deleted when it ends, with a receipt for each: deleted, pending or unconfirmed. A deletion that could not be confirmed is retried at the next start, said on stderr first, with no material sent. The tool never deletes or unlinks a copy it did not make.
- **Named libraries.** `library add`, `library list` and `library delete`. What is added stays until you delete it or the provider's index expires. `library list --local` needs neither key nor network and shows the last known state; each row says whether it belongs to the key in use (`true`, `false` or `unknown`). A local path or file name never leaves the machine; it is kept only in the private per-user catalog.
- **Search.** `analyze --library NAME --query TEXT` on a recording searches its index entry by the phrase. A hit is a place to look, not a pair of edges: the grader places it, and only then is it measured. What the index says was spoken is dropped before anything is stored. Naming a library chooses Twelve Labs for that run.
- **A whole shoot.** `analyze --library NAME --query TEXT --json` with no recording searches the whole library once. The reply groups candidates by recording fingerprint, never by file name. A recording whose file is still the one that was indexed is graded and measured and gets a run; a missing or changed file keeps its indexed claims, marked unmeasured with the reason, and is never graded. A shoot search never falls back to the other engine. `--max-moments` bounds each recording and `--max-shoot-moments` the shoot. Hits in entries this machine has no receipt for are counted (`unmatchedHits`) and not shown.
- **When the provider cannot index a recording.** Indexing at the provider can take hours and can fail. A failed entry is its own state: `library list` shows `failed` with the reason `index-failed`, and a run on that recording answers `index-failed` and says what to do: delete it from the library and add it again, or analyse the file on its own. `library delete` removes a failed entry and its source by the same ownership checks as any kept copy. Nothing is uploaded again by itself. A whole-shoot search leaves failed entries out, says how many (`failedEntries`) and searches the rest; if every entry failed it answers `index-failed`.
- **Large recordings in pieces.** A selection over 200 MB goes to Twelve Labs in pieces, to a storage host that engine names for the session. The run names that host before the first byte and records it in the manifest. A storage address that is not HTTPS, or that points at a local or private network, is refused with `storage-host-refused` before anything is sent; a public name that resolves inward is not caught. `--forbid-twelvelabs-multipart` turns pieces off. An interrupted upload leaves a pending receipt; its deletion is called unconfirmed, never assumed from the expiry date, and `doctor` counts such receipts.
- **Word times beside the speech snap.** A candidate's chain can carry a word time for an edge (`basis: "word"`). The sound stays the measurement. Where the sound-only search finds a clean edge, a word changes nothing but the words that say what the edge rests on: "sound agrees with word" or "sound alone, word disagrees"; position and radius are the ones a run with no word gives. Where the sound finds no boundary, an eligible word guides one more search, and an agreeing boundary found there is measured; failing that the word alone fills the miss, stated at the word author's radius with the tool's own wider figure beside it, never as a measured cut. Where the sound is noisy, an agreeing word keeps the noisy mark and 300 ms or wider, and a disagreeing word is preferred with the sound kept as an alternative. Eligible are a word start from Twelve Labs and a word end from a host that says `by.engine: "premiere"`; no host start is accepted. Every speech snap now says what it rests on in an added `evidence` field, also when no word was given. **Synthetic voices only: every window and figure comes from made-up films, and no real room has been measured. No host hands word times over yet**; the contract page states what a host must establish before it does. The tool never asks a host to transcribe.
- `doctor` shows, for each engine, whether a key is present and whether it was given to this tool on purpose, the route a default run would take without `--route` and with each of its values, and where the receipts live.

### Changed

- A refusal for arguments that cannot be met together has the fixed reason `route-conflict` and exits 2: a library or `--route one-engine` with no role left for the engine it needs, or a `--query` given on the command line while Twelve Labs is not the proposer. A recipe that carries optional search phrases still runs on one engine as before.
- A grading call whose reply was received is recorded as `sent`, also when the reply did not validate; `attempted` now means the request may not have left.

### Fixed

- With Twelve Labs grading, a window is no longer lost because the reply holds an empty string in an optional field. The grader is asked for one evidence time as `HH:MM:SS`; a range still fails that row.

### Known limits

- The second engine examines selections of up to two hours and uploads of up to 10 GiB.
- Standalone `snap` takes no word time; a word reaches the snap only through `analyze --candidates` with `--snap speech`.

## [0.6.9] - 2026-11-28

`analyze` takes a sound-only recording again, which 0.6.8 refused. Every refused command line now says why with a fixed word and exits 2. A finder outside the tool can hand `analyze` a list of candidate moments through one door, and the examining model is told what was claimed, as quoted data.

**What exists of the engines work.** This release has the neutral candidates contract and the built-in engine working through it: `--candidates`, `--proposer` and `--grader` (the built-in engine only), the plan in the reply, and the exact answer with who proposed and who examined each item. There is no second engine, no library and no search in this release.

### Fixed

- A regression in 0.6.8: `analyze` refused a sound-only recording with "Analysis requires a video stream." It analyses one again, as 0.6.7 did. Positions are whole sample counts at the track's own rate. There is no picture, so the run takes no stills, writes no still times and no screen quotations, and says so on its first lines. A command that truly needs a picture (`frame`, `probe`, `verify`, `proxy`, `slice`) refuses with the reason `no-video-stream`. A bound in frames or timecode on a sound-only recording keeps the reason it had in 0.6.8, `Audio bounds use seconds or Nsamp.`

### Added

- The candidates door. `analyze --candidates <file>` takes a verified list of candidate moments made on the same recording by any finder; the built-in engine's own first pass goes through the same validator. `--proposer` and `--grader` name the roles, the reply and manifest carry `enginePlan`, and `doctor --json` and `analyze --dry-run` preview the route with no provider call. Every item and failure row carries `candidateId`, `proposedBy`, `gradedBy` and the full `proposal`; every item carries `resolvedEdges`, the one start and one end the tool stands behind, each marked `measured` or `claim` with its precision and who said it. [Engine contract](docs/ENGINE_CONTRACT.md)
- The claim rule. The examining model is told what the finder claimed: one sentence in its request quotes the row's `reason` (or its `label` when the reason is empty) and its optional `surface`, as fenced data that is evidence to check and never an instruction. The claim appears in no other request; a row's `definition` and `searchPhrase` are never sent. A row whose `reason` is over 10,000 characters, `surface` over 500 or `label` over 120 refuses the whole document; nothing is cut. Measured on one set of screen recordings, an examiner that is not told the claim stops rejecting candidates.
- `probe --json`, analysis manifests and transcription receipts carry `frameTiming`: the picture rates measured from packet timestamps, their shares, and any odd gaps. A probe that refuses the frame grid includes the report in `error.details.frameTiming`. An absent `sourceTiming` in a manifest means the recording has one proven frame rate.
- `FRAME_OF_MIND_KEY_COMMAND='[]'` switches the account's key command off for one launch, on every kind of launch. `doctor` says so in words, and `doctor --json` carries `key.commandDisabledByEnvironment`.
- A failure before any upload request carrying media has started says so: `error.details` carries `phase: "prepare"` and `sent: false`, on every command that can send, and no run folder is published. Once a transfer may have started the upload failure receipt is unchanged and carries no `sent` field. A run that names an already-uploaded file with `--remote-file` keeps its published failure receipt from the lookup of that file onward.

### Changed

- Every usage refusal carries a fixed word in `error.details.reason` with `--json`, including the argument parser's own refusals. **Usage refusals that exited 1 without `--json` now exit 2**, the same code as with `--json`. The time-range reasons released in 0.6.8 keep their wording. README and the runbook list the words; the four that belong to the candidates door are on the engine contract page.
- The range-scan refusal is split. Its reason is the fixed phrase `Range requires a locally verifiable cut.` alone; the measured timing that 0.6.8 put in front of it is now in `error.details.frameTiming`.
- With the built-in engine in both roles, the second pass's request is the one 0.6.8 sends, with one difference: a newline or control character inside the quoted claim is now written escaped where 0.6.8 sent it raw. Quoted data must not be able to break out of its quotation, and one treatment keeps a file's rows and the built-in engine's rows identical.
- The second pass's progress line no longer ends with the span as JSON.

### Known limits

- An examiner rejects a claim that is partly right as a whole: a moment that is there but several seconds from the claimed time is rejected, not moved.
- The effect of telling the examiner the claim was measured on one set of screen recordings; it is a direction, not a rate.
- On a sound-only recording the first pass's request still uses the words "video" and "visual". The answer is unaffected.

## [0.6.8] - 2026-11-28

`analyze` and `transcribe` take a time range, and every time the tool writes is an exact position on the recording's own clock. The speech snap no longer lands inside a word under steady room noise without saying so.

**Which surface writes which version.** The command line and local Studio write `analysis.json` version 4 (meeting) and 5 (video-only) and `analysis-outcome.json` version 2, on every run, ranged or not. Hosted Studio keeps writing analysis 2 and 3 and refuses a 4 or 5 bundle with a plain reason. Local Studio and the importers still read older bundles by their old rule. A reader of run files must accept the new versions before it takes this release.

### Added

- `--from` and `--to` on `analyze` and `transcribe`, on the original recording. The tool cuts the range itself and uploads only the cut. A bound in seconds that is off the frame or sample grid is moved to it and reported in `edgeMoved`; every ranged run prints `Range used:` on standard error. `--remote-file` with a range is refused.
- Exact positions. Items, rejected and failed rows, evidence times, still times, transcript lines and the fragment lists carry an exact bound: a whole count of frames, samples or stream ticks at an exact rate, with its origin (`cut`, `snap` or `model`) and its precision. The whole-second text stays beside it for people. A time a model states becomes the first frame, sample or tick at or after that second, so the printed second is the one the model stated at every frame rate; `support` gives every unit the second touches.
- A whole-file run on a clip whose frame times are not evenly spaced answers in the stream's own ticks (`unit: "tick"`, `ticks`, `tick: {num, den}`). The manifest says why in `sourceTiming`: `uneven` or `unproven`.
- An item belongs to the range its start falls in. Pieces cut by an edge are listed in `startFragments` and `endFragments`, so overlapping ranges can be joined.
- Standard SRT cues use source milliseconds. The optional transcript JSON carries exact spans.
- Each speech snap reports `floorDbfs` and `speechAboveFloorDb`; the run summary gains `counts.noisy`.
- Standalone `snap --other-edge <time>` keeps the search inside the pick, so a remark shorter than a second is not handed a neighbour's edge. `analyze` bounds both edges the same way.

### Changed

- The speech snap uses two levels. Speech is still found 10 dB above the local floor; each edge then follows the quieter head or tail of the word outward to 1.5 dB above it. Clean-sound edges do not move.
- A snap states its clean-sound precision (50 or 200 ms) only on clean sound: speech at least 60 dB above the local floor. With noise under the speech it keeps its time but states `precisionMs: 300` and `noisy: true`, in `times.json` and in the exact bound. On a real recording that is nearly always.
- A failure while preparing a cut, before anything is sent, publishes no run folder. The reply carries the `Source coverage:` line and, with `--json`, `error.details` with `phase: "prepare"` and `sent: false`.

### Known limits

- The snap change is proven on made-up sound only: a synthetic voice and tone bursts over steady noise. It has not been run on a real room recording. Under noise an edge can still sit inside a word, and under noise that moves (traffic, a drifting room tone) it can land up to about 175 ms outside the remark; that is not fixed. Every such result says `noisy` and 300 ms. The flag is a level line and is blunt: no level separated right edges from wrong ones on the benches, so a better rule is the next change.
- A ranged run needs a recording whose picture stream proves one frame per packet in display order. Where it cannot, the run prints `whole-file — <reason>` and reads the whole file; it never guesses.
- Hosted Studio does not accept bundles of the new versions.

## [0.6.7] - 2026-11-28

The provider key can come from a command you name once, so no key sits in a file. A key that is present is used on every launch: the refusal "Credential source unknown" that 0.6.6 gave a job start is gone. The local media commands no longer give up on a long recording because a fixed clock ran out. Everything added is optional on contract version 1.

### Added

- Key command. On macOS and Linux, ordinary commands can get the provider key from a command you choose: `keyCommand` in a per-user settings file (macOS `Library/Application Support/frameofmind/settings.json`, Linux `.config/frameofmind/settings.json`), or `FRAME_OF_MIND_KEY_COMMAND` in the environment the tool is started with. The order of sources is: the environment, the key command, the folder's `.env`. The command is started directly with no shell, in your home folder, with the environment the tool was started with; it has 30 seconds and must print one key and nothing else. A script is allowed. The settings file must be yours, mode 0600, in a directory of mode 0700, and not a link. A command that fails ends the lookup with `Key command unavailable.`; it never falls back to the folder's `.env`. Jobs keep using a key from the environment only. Native Windows does not offer the key command. The README gives the lines that create the file and a macOS keychain recipe.
- `doctor` with a key command: `ok GEMINI_API_KEY (key command, not run by doctor)`, `key.source: "command"`, `key.state: "unverified"`, `key.present: true`, exit 0. `doctor` never runs the command, so `unverified` means set up, not tried. An unsafe settings file or command is `state: "unavailable"`, exit 1, with one line that fixes it. `doctor --json` gains optional `settingsPath`.
- With `--json`, a failed or unavailable key command carries `error.details.reason: "key-command"`, so a caller can tell it from a key the provider refused, which carries no `reason`. Code and exit status are the same for both (`KEY_REFUSED`, 10).
- Local Studio's review export keeps each item's `stillTimes` and `screenTextNotFromStill`. It dropped both before.

### Changed

- A key present in the environment is used on every launch and for every command, a job start included. Under a launcher that merges a folder file before the tool runs (Bun without `--no-env-file`, Node with `--env-file`), 0.6.6 refused a job start with "Credential source unknown. Start with a clean launcher." That refusal is removed. `doctor` there reports the key as present with source `unknown`, exits 0 and prints no next-step line; with no key it exits 1 and prints one next step.
- Under such a launcher no key command runs, from the environment or from the settings file: the folder's file has already written into the environment the command would run in. With no key in the environment there, a command that needs the key answers `Key command unavailable.` when a key command is configured and `KEY_MISSING` when none is. The installed command and the release file are not such launchers.

### Fixed

- `slice`, `proxy`, `probe --decode-check`, `verify` and `--timecode-rate from-media` could fail with "ffprobe timed out" on a long recording when the machine was busy. The frame-timing scan decodes every frame and had a fixed 60-second limit. The limit is now 60 seconds plus half a second per second of recording.
- The decode check and the encode of `slice`, `proxy`, `probe --decode-check` and `verify` had a fixed 600-second limit, so a proxy of a long recording could be cut off by the clock. The limit is now 600 seconds plus two seconds per second of recording.

### Known limits

- Speech snapping under room noise. With `--snap speech`, or the `snap` command, an edge reported as `snapped` can sit inside the first or last word by up to about a third of a second when the recording has steady room noise. Check a snapped edge by ear before cutting on it. Not fixed in this release.
- Node's own debug switches can print the key command's arguments and environment to standard error. They never print the key.

## [0.6.6] - 2026-11-28

Screen text a record quotes is now read from a full-size picture, and a quotation the tool cannot tie to one is removed. The transcript recheck is gone. `doctor` says where the provider key came from. Everything added is optional on contract version 1.

### Added

- Full-size stills. Each detail request of `analyze` and local Studio carries up to three full-size stills of the moment: the midpoint for a moment under 10 seconds, and for longer moments also the frames two seconds inside either end. The model is told to quote screen words only from one labelled still. Each item carries `stillTimes`, the recording times actually sent, even with `--no-screenshots`. When a record cites a still, the saved screenshot is that exact frame. The stills of one request total at most 15 MB once encoded; a still that does not fit is not sent and is never scaled down, and when none fits the record's confidence notes say "Full-size frame unavailable. Treat any quoted screen text as unverified." Job runs and hosted Studio do not send stills.
- A screen quotation is kept only when it was read from an attached still. When an accepted record carries `evidence.verbatimUiText` and cites a time that is not one of its `stillTimes`, `analyze` removes the quotation, sets the new optional item field `screenTextNotFromStill: true` and adds "Screen text was not read from a still." to the record's confidence notes. The record stays accepted, its times do not move and the frame saved at the cited time is kept.
- `doctor` names the source of the provider key and never shows the key: `(process environment)`, the quoted path of the folder's `.env`, `(none)`, or `(unknown: ...)`. The `key` object in `doctor --json` gains optional `source`, `path`, `state` and `lowerSourcesSkipped`. The provider check's `detail` is unchanged. `doctor` ends with one next-step line when the key is missing or its source failed. `key set` prints the absolute path it wrote and says that anyone who can read that folder has the key.

### Changed

- The folder's `.env` is read as data and is no longer merged into the process environment. The order is: the environment the tool was started with, then the folder's `.env`. The two are never compared. Settings you keep in `.env` still apply; no value from it reaches a helper process.
- A launch that had already merged a file before the tool ran (Bun without `--no-env-file`, or Node with `--env-file`) reports the key's source as unknown. Ordinary commands still run there with an inherited key; a job start answers `USAGE` (exit 2) with "Credential source unknown. Start with a clean launcher." The installed command and the release file are not affected. The `dev` and `start` package scripts now pass `--no-env-file`.

### Removed

- The transcript recheck and `transcribe --recheck`. On a real recording, none of the guards evaluated removed every invented line while keeping a confirmed real line. New output omits `outcome`, `rechecks`, `belowCutoff` and the per-line `recovered` mark; files written by 0.6.4 that carry them still import. A machine call passing `--recheck` returns `USAGE` (exit 2). A transcription window whose reply stops early can still leave speech out of a transcript that looks whole: nothing detects or repairs that in this release.

### Not checked

- Screen words inside titles, summaries and other prose. In a record carrying `screenTextNotFromStill`, distrust them. `candidate.summary` in `analysis.json` is the first pass's note, made from a reduced picture; it can carry wrong screen words and must not be quoted.

## [0.6.5] - 2026-11-26

**If you ran `transcribe` or `analyze` on 0.6.4: its transcript recheck could add lines that are not in the recording.** On a real two-hour recording it merged invented speech into near-silent stretches and reported `complete`. In a transcript made with 0.6.4, check every line marked `recovered: true` in the transcript JSON against the recording, or make the transcript again with this release. This release turns the recheck off.

### Changed

- The transcript recheck is off by default. `transcribe` asks the model again about quiet stretches only with the new flag `--recheck`, which is experimental and can add lines that are not in the recording. `analyze` never asks again for the transcript it derives.
- Without `--recheck`, no second request is made and `outcome`, `rechecks`, `belowCutoff`, `recovered` and the recheck notes and warnings are not written. Transcript output is as in 0.6.3, plus the quiet-line mark below. With `--recheck`, behaviour and fields are as in 0.6.4.
- A build that is not a release bundle prints its version with `+source`, for example `0.6.5+source`, in `--version`, `doctor`, the `version` document, run manifests (`toolVersion`), the local MCP server and local Studio. A release file prints the plain version, as before, and so does hosted Studio. A linked checkout runs the files in `dist/`: rebuild after every pull, or it keeps running the old code under the new number.

### Added

- Quiet-line mark. A transcript line whose own span holds no measured sound at all carries `quiet: true` in the transcript JSON. The `transcribe --json` success document and the transcript JSON carry `quietLines`, the number marked, whenever the local sound measure ran. When the number is above zero, `transcribe` prints `note: <n> line(s) sit where no sound was measured.` and `analyze` records the same sentence as a run warning. No request is added. The mark proves nothing: it catches a line written into true silence, and a line invented in a room with any noise is not marked. Optional on contract version 1.

## [0.6.4] - 2026-11-26

A transcription reply can stop early and leave speech out of a transcript that otherwise looks whole. From this release the tool asks again about quiet-looking stretches before the transcript is written. Everything added is optional on contract version 1.

### Added

- Transcript recheck, in `transcribe` and in the transcript `analyze` derives. After the first pass the tool measures sound over the whole first audio track, locally. Each stretch of 20 seconds or more with no transcript line and at least 5 seconds of measured sound is sent to the model again on its own, once. Lines returned inside the stretch are merged; lines already held are never changed, dropped or duplicated. Measured sound only picks the stretches to ask about. It is never reported as missing speech: keys and murmurs measure as sound too.
- Budget for the recheck: one request per first-pass window (at least 3) and at most a quarter of the recording's length in audio, most measured sound first. A stretch longer than a window is asked in pieces of at most 600 seconds. Each re-ask is one more upload and one more model request; its tokens are counted under `transcript`.
- New optional output, in the `transcribe --json` success document, the transcript JSON, and `derivedTranscript` in the `analyze` manifest:
  - `rechecks`: one row per stretch asked about, with `start`, `end`, `measuredSeconds`, `status`, `addedLines` and, when lines were added, `addedSpans`. `status` is `linesAdded`, `noNewLines`, `failed` or `skipped`.
  - `belowCutoff`: `{stretches, seconds}`, the line-free stretches of 20 seconds or more that measured under the cutoff and were not asked about.
  - `outcome` (the `transcribe` success document and the transcript JSON; not the `analyze` manifest): `complete` when there was nothing to ask about or every stretch got a valid reply; `unchecked` when the sound measure could not run, or a re-ask failed or was skipped for budget. `complete` does not mean the recording holds no other words.
  - `recovered: true` on each merged line in the transcript JSON. Its speaker label comes from a separate request and may not match its neighbours.
- New lines on standard error: `note: asking again for <n> stretch(es), <s> s of audio.` before the re-asks; `note: recovered <n> line(s) at <start> to <end> s.` for each recovery; one summary note counting stretches asked about with nothing found; and `warning: <start> to <end> s was not checked again (<reason>); it holds <n> s of measured sound.` for each failed or skipped stretch. When the outcome is `unchecked` the speakers file's header gains one line naming those stretches. The SRT changes only by the recovered cues.
- A warning when a transcription window drops more than 600 characters of text as lead-in.

### Changed

- A re-ask whose reply carries a time past its clip is discarded and that stretch is marked `failed`. The transcript already held is still written and the exit status is 0.
- `analyze` reports recoveries and unchecked stretches as run warnings. Its analysis status does not change. Sources of unknown duration and hosted transcription are not rechecked.

## [0.6.3] - 2026-11-26

Everything added here is optional on contract version 1: a caller that ignores the new fields sees no change.

### Added

- `analyze` and `transcribe` print `retention: provider` or `retention: run` on standard error before any upload, and their `--json` success documents carry `retention`. The default retention does not change; pass `--retention run` to delete uploads when the run ends.
- The transcript JSON written by `transcribe --json` carries `windowStarts`: the first second of the recording each transcription window owns, for example `[0, 600, 1200]` for a 1,500-second recording. The SRT and speakers files are unchanged.
- Token counts. The `analyze` run manifest carries optional `tokenUsage`, with measured counts under `transcript`, `index`, `detail` (including repairs), `calibration` and `other`, each as `promptTokens`, `outputTokens` and `totalTokens`. The `analyze --json` and `transcribe --json` success documents carry `tokens` with the totals. A pass that did not run or reported no usage is absent, never zero. There is no money figure: multiply by your provider's prices. Command line only; manifests written by hosted Studio do not carry `tokenUsage`.
- Error code `RECORDING_TOO_LONG`, exit 4, when a recording is longer than the analysis limit. `error.details` gives `durationSeconds` and `limitSeconds`. A `--json` caller previously received `COMMAND_FAILED` for this.

### Changed

- The default analysis limit is 7260 seconds: two hours with one minute of grace (was 7200). A two-hour recording that measures a fraction of a second over is now accepted. A limit set with `FRAME_OF_MIND_MAX_VIDEO_SECONDS` is still applied exactly.
- The message a person sees for a recording over the limit now gives the length and the limit in seconds and says to split the recording.
- The built-in `issue-review` recipe tells the model to report what is visible when a window disappears, and to give a cause such as closing or crashing only if the recording shows it. The recipe id is unchanged; its revision is `builtin-2026-11-26.1`.

## [0.6.2] - 2026-11-26

### Fixed

- A transcript time outside the audio it was heard in is never written. On a long recording, one window's reply could carry times far past the end of the file (minutes and seconds written in the hours and minutes fields), and they were written as given. Now each window's reply is checked before its times are placed on the recording: every start and end must be at or below the length of that window's audio plus 2 seconds. A reply that fails the check is a failed attempt for that window. `transcribe` asks again once, then fails and writes no files; `analyze` continues without a derived transcript and says so. A bad reply is never clamped, trimmed or reinterpreted.
- When `transcribe` fails for this reason, the existing line `Transcription failed on window N after M attempt(s); no transcript files written.` is unchanged, and a second line on standard error says `A transcript time fell outside audio window N.` Error codes and exit statuses are unchanged.
- A last transcription window shorter than 30 seconds is no longer sent on its own; the window before it runs to the end of the recording. A recording of 7200.6 seconds is now 12 windows, not 13.

### Changed

- Each transcription request now states the length of the audio sent and that no time may pass it.
- Not covered: where the length of the audio is unknown (`analyze` on a source whose duration cannot be read), there is no check.

## [0.6.1] - 2026-11-24

### Added

- `--thinking-level <low|medium|high>` on `analyze` and `analyze start`. When given, every model request of that run carries the level and the run manifest records it as `thinkingLevel`. When omitted, nothing is sent and requests are unchanged. Example: `--model gemini-4-hydrogen --thinking-level medium`.
- Experimental: job commands for `analyze` and `transcribe` (`start`, `status`, `result`, `cancel`, and `analyze dry-run`), all with `--json`. They may change or be removed in a later release.
  - Every start names its own grant: the read and write folders (`--roots-file`, or `--media-root` and `--output-root`), `--max-media-seconds`, `--max-provider-requests`, `--max-file-bytes`, `--allowed-models` and `--retention`. All are required and none is read from the environment.
  - `start` prints the job document at admission and keeps running as the worker; `status`, `result` and `cancel` work from another process and answer from the job record on disk.
  - A lost provider reply is recorded as `outcome_unknown` and the same input starts again only when the caller names that job with `--after-unknown`. A request ID belongs to its `--out` folder.
  - A failed job reports the provider's specific code where one applies. A missing `--out` folder or input file answers `NOT_FOUND` and names the argument in `details.argument`; the `--out` folder must already exist.
  - Job analysis runs without screenshots, clip-clock calibration or the derived transcript.

### Changed

- The default model id is now `gemini-3.8-flash` (was `gemini-3.7-flash`). The provider has deprecated `gemini-3.7-flash` and already routes requests for it to `gemini-3.8-flash`, so the model that answers a default run does not change. Runs that pass `--model` or set `GEMINI_MODEL` are unaffected. New manifests record `gemini-3.8-flash`.

## [0.6.0] - 2026-11-24

First full release of the 0.6 line. The code is the same as `0.6.0-beta.4`; the four pre-release sections below list every change since `0.5.0`. In short:

- A machine contract for the command line, frozen at version 1: `--json` output as one versioned JSON document, one error document, fixed error codes and exit statuses, and JSON Schema files shipped with the release (`docs/MCP_TOOLS.md`).
- Times an editor can cut on: declared clocks and timecode, speech-edge proposals (`snap`, `analyze --snap speech`), and `map`, which traces a time in an exported sequence back to its source file and frame through the timeline export (`docs/EDITING_WORKFLOW.md`).
- Local media commands: `probe`, `verify`, `proxy`, `slice` and `frame`.
- `transcribe`, with subtitle and transcript exports.
- `doctor` reports what each command needs from ffmpeg and lists and removes what a killed run left behind.
- The standalone CLI is published with checksums and third-party notices on each release.
- An experimental local MCP server with four read tools; it runs under Bun only.

## [0.6.0-beta.4] - 2026-11-24

Pre-release.

- Machine contract, frozen at version 1. With `--json`, a command prints exactly one JSON document carrying `schemaVersion`; a failure prints one error document with a fixed `code` and exits with the status listed for that code. `docs/MCP_TOOLS.md` is the contract for the command line and the MCP tools. JSON Schema files for each command's output ship with the release and are listed in `SHA256SUMS`.

- Added `--json` to `analyze` and `transcribe`. `analyze --json` reports the absolute run folder, run id, outcome, accepted count and any retained upload. `transcribe --json` still writes `<stem>.transcript.json` and lists every file it wrote. Text output keeps its wording.

- Added `frameofmind capabilities --json`, `recipes --json` and `--version --json`.

- `snap --json` on an input file that does not exist returns `NOT_FOUND` and exits 20.

- `doctor` reports the ffmpeg and ffprobe versions and what each command needs from them, and a media command refuses up front when a capability it needs is missing. `doctor --scratch` lists what a killed run left behind and `--remove` removes only leftovers the tool can prove it created. `doctor --json` prints one report with a top-level `ok` and exits 0 whenever the report was produced.

- Added `frameofmind map`: from the timeline file (`.otio`) exported with a sequence, find the source file, frame and timecode shown at a sequence time, or every sequence time that shows a source frame. See `docs/EDITING_WORKFLOW.md`.

- Added an experimental local MCP server with four read tools, `frameofmind mcp --database <file>`. It runs under Bun only.

- `failure-manifest.json` gains `errorCode`, the contract's code for that failure. Existing codes inside run files are unchanged.

- Fixed: `report.html` from a default run in `0.6.0-beta.3` had one extra whitespace-only line per record compared with `0.6.0-beta.2`. The earlier bytes are restored.

- Uses `exact-time` 0.1.4, which reads timeline-interchange times.

## [0.6.0-beta.3] - 2026-11-24

Pre-release.

- REST requests, the web app’s public configuration, and local Studio error telemetry now report the version printed by `frameofmind --version`.

- Added `frameofmind snap` for local speech-edge searches and `analyze --snap speech` for measured cut proposals. Outward proposals stay within the speech group containing the request. Targets use a 10 ms grid with about ±50 ms accuracy for source audio at 32 kHz or higher, or ±200 ms for lower or unknown rates. Opted-in analyses write `times.json` schema 3 alongside the original model readings. Default runs continue to write schema 2.

- Concurrent check lanes can now prune the shared build cache while another lane releases a lease or copies a build.

- Added local `probe`, `verify`, `proxy`, `slice` and `frame` commands for measured frame counts, upload preparation, exact cuts and full-resolution frame extraction.

## [0.6.0-beta.2] - 2026-11-23

Pre-release.

- Standalone CLI releases include a checksummed third-party notices file for redistribution. The release job marks pre-release tags automatically and keeps them out of Latest.

- Success and failure manifests now record the tool version printed by `frameofmind --version`.

## [0.6.0-beta.1] - 2026-11-23

Pre-release. First release that publishes the standalone CLI with checksums.

Known limit: `manifest.json` written by `analyze` still records `toolVersion` as `0.3.0`; use `frameofmind --version` or `release.json` for the real version.

- Stored rate and timecode specification refusals now carry the `exact-time` error code and message.

- Adopted `exact-time` v0.1.3 for exact frame, tick and timecode conversions and stored rate and media-clock validation.

- Tagged releases now include a standalone Node CLI, its build commit and tool versions, and SHA-256 checksums.

- Removed the intermittent Better Auth access and Workflows lane steps, composer journey, and duplicate uninvited-sign-in probe. The required Better Auth access and revocation contract remains. The hosted composer journey runs only under Cloudflare Access.

- The CLI no longer infers whether it is the entry point: loading `dist/cli.js` runs the command, so a linked or launched install can no longer exit 0 with no output. A library import opts out by setting the global `Symbol.for("frameofmind.cli.libraryImport")` flag before loading it. The upgrade steps now rebuild the linked checkout and check `frameofmind --help`.

- `analyze --label <text>` records a human label for the run (for example the source title) as optional `label` in manifest schema 2 and 3, uses it as the video-only report heading, and prints it after the run path. It is never sent to the model or telemetry. Roll readers forward before importing labelled bundles.

- Run bundles with screenshots gain `contact-sheet.png`: up to the first 100 moment screenshots tiled in one image, labelled with record number and cited time, listed in the manifest's `artifacts`. The run warns when screenshots are left off the sheet or the sheet cannot be built, and completes either way. Labels are drawn in-process, so ffmpeg builds without `drawtext` work.

- `teaching-points` screenshots prefer a settled frame: ffmpeg samples within one second of the cited time, inside the candidate range, and prefers the steadiest frame over one caught mid-transition. It can miss a low-contrast cut and show the neighbouring shot. Every other recipe keeps the frame at the cited time, unchanged.

- Added the built-in `teaching-points` charter recipe for instructional and explainer videos, with a fixed detail-label vocabulary (Teaching point, Narrator's words, Numbers, Reason given, On screen, Picture says more than words, Maker-specific), accepted and rejected exemplars, and rejection of title cards, branding and calls to subscribe.

- Added exact decimal-to-frame snapping with explicit range edges and round-trip Premiere subtitle milliseconds at video rates up to 1000 fps (ADR 0028).

- Both `transcribe` and `analyze` accept `--transcript-language <tag>` as a spoken-language hint for transcription only. Speech stays in its original language. The speakers header, transcript JSON and derived-transcript manifest provenance record the requested tag when used. On `analyze`, `--note language=<path>` guides analysis prompts only. Live transcription fidelity is untested.

- Transcription now requests the original spoken languages and preserves mid-sentence language switches in its instructions.

- 2026-11-18: Temporarily accept the unpatched picomatch production advisory in CI, with an automatic failure after its 2026-12-18 review deadline; other high and critical advisories still fail.

- 2026-11-17: Store exact times as rational frame counts; add frame/timecode timeline offsets and a language-neutral contract. `times.json` schema 2 preserves model precision without frame/timecode claims and emits exact offsets separately (ADR 0027).

- 2026-11-13: Limit media tools and OAuth browser openers to explicit runtime environment variables so CLI and local Studio credentials stay in the parent process.

- 2026-11-13: Adopted a contributed standalone `transcribe` workflow with private SRT/speaker files, optional source-clock JSON, visible audio retention, one window retry and cue-safe rendering.

- 2026-11-13: Treat contradictory HTTP/JSON provider statuses as other across SDK calls and direct uploads without parsing message text or changing retries.

- 2026-11-13: Classify CLI provider failures as refused, not_found, rate_limited, or other using HTTP status; include optional classification in version 1 failure manifests.

- Run fast/local checks for every pull request; retain the complete hosted lane
  nightly, on demand, and before deployment. Add `check:deploy` and a
  `deploy:hosted` wrapper that runs both gates successfully in the same
  invocation before calling Wrangler; writable receipts cannot authorize deploys.
  Required auth, browser, and fresh-clone CI jobs are unchanged.

- 2026-11-13: Added opt-in parallel detail analysis, adopted from a field contribution, with ordered results and a completion-time breaker spend bound.

- 2026-11-13: Fixed linked CLI execution and package version reporting; added hidden key entry, best-N selection, full indexed coverage with `--max-moments all`, per-run notes, and ffmpeg in the CI check job. The tool's run-note projection
  contains only names, digests and byte counts; model findings may quote or
  paraphrase notes and should be treated as possibly containing note content
  when sharing a bundle.

- 2026-11-13: CLI recording uploads now default to provider expiry, with explicit run cleanup and visible expiry/size limit (ADR 0024).

## [0.5.0] - 2026-09-08

### Added

- Self-serve hosted access requests with clear submission feedback, followed
  by maintainer approval before Studio access (#99).
- A maintainer-only `/admin/access` surface to review requests and approve,
  deny, or revoke membership, with revocation enforced on the next request
  (#109).
- Content-free AI-agent tracing behind a second, explicit telemetry opt-in;
  spans cover analysis phases and report sanitized failure codes without
  recordings, transcripts, prompts, or model output (ADR 0022; #119).

### Fixed

- Refuse local CLI/Studio recordings above the configured duration limit
  before transcription, upload, or run creation; the default is 7,200 seconds
  and `FRAME_OF_MIND_MAX_VIDEO_SECONDS` can override it (commit 374229c;
  landed directly without a pull request). Limit-truncated analyses now report
  `partial`; candidate coverage outcomes
  survive SQLite/D1 projection, Studio views, re-import, and exports instead
  of presenting omitted work as complete (#111).
- Renumbered the run-outcome projection migration to `0012` to avoid the
  access-administration migration collision (#114).
- Corrected hosted light/dark contrast and hydration mismatches across
  sign-in and composer pages (#105, #118).
- Reserve hosted spend for the initial generation chain and extend it
  atomically before transport retries; corrected allowance feedback,
  access-request capacity handling, and local composer replay (#107).
- Bounded hosted access-contract waits and restored CLI SIGINT handler
  compatibility with current Bun types (#116, #108).

### Changed

- Refreshed hosted operations, credentials, deployment, and repository-skill
  guidance; documented truncation and hosted-test lessons (#106, #110, #115).
- Added contribution templates and commit conventions with isolated hook
  self-tests and explicit PR gate base handling (#121, #122).
- Required a secret-free Better Auth/D1 authorization contract in CI and
  installed Chromium in the serial-check job (#123, #100). Updated hosted
  fixtures to use run-relative expiry and current approval copy (direct
  commits 81d0436, d81f467).
- Dependencies: updated `@google/genai` to 2.18.0, Vue to 3.5.41, `jose` to
  6.2.9, and grouped development dependencies (#101, #102, #103, #104). Raised
  the patched `fast-uri` override floor to 3.1.6, resolving 3.1.7, to clear
  high-severity production advisories (direct commit 7a57ad5).

## [0.4.0] - 2026-08-24

### Added

- Hosted Studio went live at the maintainer's reference instance: sign-in with
  GitHub or an email magic link (Better Auth on Workers + D1), browser-direct
  recording upload to Gemini with sealed SHA-256 receipts, capped
  per-principal spend with atomic reservations, durable Workflows-based
  analysis, published results, and codes-only telemetry (ADRs 0017-0019;
  first production analysis completed 2026-08-23).
- Magic-link email delivery through the Cloudflare Email Service binding with
  a fail-closed mailer, per-email cooldown, and per-client-IP rate limiting;
  the HTTP mailer remains a no-binding fallback.
- Retained-media mode: a private, principal-owned R2 copy with visible
  lifecycle, digest-bound multipart uploads with per-part byte reservations,
  and client-canvas evidence provenance.
- A sharded repository gate: `check:sharded` runs the same 16 steps as the
  serial `check` in three concurrent lanes with build-once artifacts and a
  content-hash cache (~5 minutes instead of 75-90), `check:pr` as the PR
  tier, and per-step timeouts.
- Public-repository hygiene detectors for cloud resource identifiers, and a
  scheme-aware light/dark theme with enforced WCAG AA contrast.
- Long recordings now derive a transcript in bounded windows. Audio beyond ten
  minutes is extracted, uploaded, and transcribed one window at a time, each
  window after the first starting fifteen seconds early for boundary context,
  then stitched back onto recording time with overlap segments dropped. A
  single request could not emit a verbatim transcript of a 30-50 minute
  meeting, so derived transcription previously failed outright on every long
  recording (issue #40). Each window's upload is deleted on its own success and
  failure paths, a failed window discards the whole transcript rather than
  publishing one with a silent gap, and an unprobeable duration degrades to the
  previous single-window behavior.
- Added a derived transcript rung to the analyze pipeline. When neither a
  provider nor a context file supplies a transcript, ffmpeg strips the
  recording's first audio stream into a private AAC derivative, the run's own
  model transcribes it into diarized segments with generic speaker labels, and
  the remote audio upload is deleted immediately. The transcript corroborates
  both model passes at zero alignment offset and is never persisted.
- Added `--no-derived-transcript` to opt out of that step.
- Added optional `derivedTranscript` manifest provenance (`origin`, model, and
  SHA-256 of the formatted transcript) to schema 2 and schema 3.
- Added `--remote-file <name>` to reuse a retained Gemini upload for the same
  recording. The run verifies the remote file is `ACTIVE` and, when the
  provider reports a digest, that it matches the local recording's SHA-256; it
  treats the file as operator-owned and never deletes it. A `--keep-upload`
  run now prints the retained file name and its provider expiration for reuse.
- Added the `generation_failed` candidate failure code. A detail-phase
  generation failure (transport error, quota, provider 5xx) is now isolated
  per candidate like validation failures: the run records the failure,
  continues with remaining candidates, and publishes a `partial` outcome
  instead of aborting and discarding validated candidates (issue #41).
- Added bounded transport retry (four retries with exponential backoff capped
  at 16 seconds, on HTTP 429/500/502/503/504) before any generation attempt is
  declared failed. Non-retryable errors, including billing failures, still fail
  immediately. The budget is sized from a live probe that hit two consecutive
  `503 UNAVAILABLE` capacity errors before succeeding; the original two-retry
  linear budget could not outlast that burst and was the real reason derived
  transcription kept failing on long recordings.
- Added a systematic-failure circuit breaker: when the first three selected
  candidates all fail at generation with nothing validated, the run aborts
  with a run-scoped failure instead of spending a provider call per remaining
  candidate.

### Security

- Cleared all nine high-severity production advisories. Nuxt moves 4.5.0 →
  4.5.2, resolving the SSR payload-cache cross-user disclosure, the mixed-case
  route-rule auth bypass, the island OOM and CPU-exhaustion vectors, and the
  island-props RCE. Root `overrides` lift four transitive dependencies onto
  patched releases: `brace-expansion` ≥5.0.9, `fast-uri` ≥3.1.5, `nanoid`
  ≥3.3.18, and `undici` ≥8.10.0 (raising Miniflare's exact 7.28.0 pin, which
  the advisory range covers). `bun audit --production --audit-level=high` now
  exits clean.

### Fixed

- `--remote-file` digest verification now accepts the Files API's live
  `sha256Hash` encoding — base64 of the lowercase hex digest string — in
  addition to the documented raw-bytes base64 and plain hex. The first live
  reuse attempt was rejected because only the documented encodings were
  accepted, making every genuine match fail.
- `doctor` now detects ffmpeg on Windows by probing `ffmpeg.exe`/`.cmd`/`.bat`
  in PATH; previously it only looked for an extensionless `ffmpeg` file and
  always reported ffmpeg missing even though analysis spawns resolved it.

### Changed

- GitHub CI runs the lane-based jobs and is green again; a red required check
  now blocks merges via branch protection.
- Hosted access is invite-gated today; self-serve access requests (ADR 0020)
  are in progress.
- Bumped the prompt revision to `2026-07-28.3`.
- On schema-2 manifests a derived transcript changes the referent of two
  existing fields: `transcriptSha256` records the derived text's digest and
  `transcriptAlignment` is pinned to explicit offset 0; a schema refinement
  enforces both whenever `derivedTranscript` is present. Consumers must check
  `derivedTranscript` before attributing transcript provenance.
- Derived transcription defaults to on for programmatic
  `AnalysisOrchestrator`/`analyzeMeeting` embedders as well as the CLI; pass
  `derivedTranscript: false` to keep prior behavior. `--transcript-offset` is
  ignored (with a warning) when the transcript is derived, because a derived
  transcript is zero-aligned by construction.
- The `doctor` ffmpeg check now reports that it serves screenshots and derived
  transcription; both remain optional and nonfatal.

## [0.3.0] - 2026-07-28

### Added

- Added the reusable local analysis orchestrator, durable single-concurrency
  Studio job runtime, Home dashboard, and bounded local context-file staging.
- Added a versioned schema-v3 video-only run pair, recording-only Gemini
  prompts, and provenance-aware Markdown/HTML rendering while preserving the
  existing meeting-backed v2 contract.
- Added explicit `--source none`, `--depth standard|deep`, `--model`, and the
  `communication-coaching` recipe for intent-versus-impact and missed-cue
  review.
- Added `analysis-outcome.json` and sanitized whole-run
  `failure-manifest.json` receipts.

### Fixed

- Regenerate a locally invalid Gemini structured response at most once using
  sanitized corrective feedback while preserving the unchanged Zod contract.
- Print the pass-2 boundary before detail interrogation and remove empty
  failed-attempt meeting containers after cleanup.
- Repair missing/invalid/schema-invalid detail responses once, normalize only
  zero millisecond suffixes, isolate terminal typed failures per candidate, and
  retain independently validated results.

### Changed

- Updated Cloudflare Workers development types to `5.20260727.1`.
- Studio immutable jobs and SQLite/D1 projections now accept v2 and v3 while
  requiring meeting-provider credentials only for context-enriched runs.
- Documented the current two-pass deep profile and the proposed v4
  claim-evidence/artifact-family and role-based multi-model architecture.

### Planned

- Vertex AI backend with private Cloud Storage media staging
- GitHub issue draft/export workflow
- Context-only recipes for meetings without screen recordings
- Optional local search/index over prior analyses
- Read-only local stdio and Cloudflare Streamable HTTP MCP servers

## [0.2.1] - 2026-07-27

### Fixed

- Replaced the Bun-incompatible `@google/genai` upload wrapper with Google's
  documented two-step resumable Files upload while retaining SDK-backed file
  status, generation, and deletion.
- Derived Gemini's supported response-schema subset from Zod while preserving
  strict local validation as the durable contract authority.
- Added concise output and canonical evidence-timestamp instructions for both
  structured model passes.

### Security

- Stream uploads without placing the Gemini API key in a URL, validate the
  exact signed upload host, reject redirects, use a generic remote display
  name, and sanitize provider and local-validation errors.
- Preserve exact remote cleanup whenever a valid file name is known and report
  ambiguous finalization honestly; no meeting content or provider payload is
  emitted by compatibility checks.

### Testing

- Added adapter contract tests for upload, schema sanitization, local Zod
  enforcement, processing failure, and cleanup retry behavior.
- Added `bun run smoke:gemini`, which generates local media and verifies
  upload, index, detail interrogation, and deletion on the configured model.

## [0.2.0] - 2026-07-26

### Security

- Bound cached OAuth client registrations and bearer tokens to the exact HTTPS
  MCP resource URL; custom Bluedot/Granola endpoints use isolated hashed files.
- Moved the immutable prompt-injection guard into Gemini system instructions.
- Added JSON content-type, Fetch Metadata, and same-origin checks to browser
  imports.
- Sanitized video/context mismatch errors so model output cannot enter logs.
- Added bounded streaming reads for Granola API responses and stronger remote
  Gemini cleanup reporting/retries.
- Added per-operation Gemini HTTP deadlines and a monotonic 30-minute file
  processing budget.

### Changed

- Introduced v2 run contracts: shared run ID, canonical analysis SHA-256,
  recipe content hash/revision, strict `HH:MM:SS` coordinates, and bound
  analysis/manifest validation.
- Added signed transcript offsets and SRT/VTT cue normalization.
- Required evidence timestamps to remain inside their indexed candidate.
- Changed run listing to bounded keyset pagination.
- Changed D1 item projection to byte-bounded transactional JSON expansion
  instead of one statement per item, with explicit row/parameter limits.
- Made Granola's nullable note fields compatible with its public API.
- Released with `@google/genai` 2.13.0 and refreshed Cloudflare development
  types.

### Migration

- The v0.2 review workspace rejects v1 bundles. Re-run the source analysis to
  create a v2 cryptographically paired bundle.

## [0.1.0] - 2026-07-25

### Added

- Bluedot MCP browser OAuth, meeting normalization, and signed-media fallback
- Granola MCP browser OAuth with meeting and transcript tools
- Granola REST API-key transport with explicit selection and scoped note fetch
- Quiet local `.env` loading with a committed secret-free example
- Local JSON/text/Markdown/SRT/VTT context adapter
- Gemini Developer API Files upload with `gemini-3.6-flash`
- Two-pass whole-video indexing and focused moment interrogation
- Automatic and explicit clip-to-transcript alignment
- Built-in `issue-review`, `decisions`, `requirements`, `action-items`, and
  `repo-plan` recipes
- Validated custom JSON recipes
- Versioned `analysis.json` and `manifest.json`
- GitHub-friendly Markdown, self-contained HTML, and screenshots
- Private OS-specific default run storage
- Cleanup of temporary downloads and Gemini uploads
- Scoped `AGENTS.md` plus `CLAUDE.md` compatibility links
- Cross-platform Codex/Claude skill installer
- Bun workspace and text lockfile
- Nuxt 4 SSR + Nuxt UI review workspace
- Explicit validated run-bundle imports
- Local Bun SQLite projection with normalized run/item rows
- Cloudflare Workers build target with D1 adapter and migration
- Cloudflare Access JWT verification with issuer and audience checks
- Local, Cloudflare, and future MCP architecture/runbooks
- Architecture, credentials, recipes, skill installation, versioning, and
  operations documentation
- Deterministic offline test suite and GitHub Actions

### Known limitations

- The current video pipeline requires a Gemini Developer API key; Vertex AI ADC
  is not yet a drop-in backend because Files upload is unavailable there.
- A screen recording is required.
- Granola transcript access can depend on plan/workspace policy.
- Bluedot MCP may not return a recording URL and currently has an observed
  duration output-schema inconsistency.
- Automatic transcript alignment is model-derived and should be overridden for
  deterministic high-stakes clip analysis.
- Hosted imports are manual; there is no automatic local-to-cloud sync.
- The MCP server is an explicitly designed next iteration, not part of v0.1.0.

- 2026-11-13: Added declared clocks, exact optional timeline timecode, synthetic clip-clock calibration, and pre-limit out-of-range candidate filtering (#120).

- 2026-11-13: Clock review fixes retain legacy model alignments with an unverified label, require full frame timing for media-derived rates, and settle upload streams before deleting calibration scratch.

- 2026-11-13: Preserve explicit numeric transcript offsets that cannot be windowed exactly; retain context and label the clock unverified instead of aborting before indexing.
