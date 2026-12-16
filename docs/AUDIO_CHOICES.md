# Audio choices

Which models and measurements handle sound in Frame of Mind, what they were
compared with, and what has not been tested. How each one works is in
[Architecture](ARCHITECTURE.md) and the README's "Snapping to speech" section.

Reviewed 2026-12-16 at v0.6.20.

## What does each job

| Job | Used | Reason |
|---|---|---|
| Transcript | The run's Gemini model | The recording already goes to that provider, so a transcript adds no second recipient ([ADR 0015](adr/0015-derived-transcript-from-recording-audio.md), [ADR 0025](adr/0025-standalone-transcript-files.md)) |
| Where speech starts and stops | A local level measurement, no model | It needs only ffmpeg, repeats exactly, and answers `no-boundary` when it finds no edge |
| Word times beside the sound | A caller's pass: a first-word start from Twelve Labs, or a word end from an editor transcript | The sound stays the measurement ([engine contract](ENGINE_CONTRACT.md)) |

Transcript times are whole seconds from a model. They say which remark, not
where to cut. The transcript's word accuracy has not been measured against
other speech models.

## Speech detectors, measured and not adopted

Three meetings from the [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/)
(CC BY 4.0), table microphone, 412 edges and 215 remarks, checked against the
corpus's word times, which are themselves approximate.

| | Edges answered | Within 100 ms | Further off | Remarks wrongly quiet |
|---|---|---|---|---|
| Level measurement (v0.6.20) | 143 | 92 | 51 | 6 |
| Silero VAD | 258 | 118 | 140 | 47 |
| WebRTC VAD | 360 | 153 | 207 | 4 |

The detectors find more edges and place more of them wrongly. A wrong cut point
costs an editor more than no answer, so neither was added. Each ran at one
setting and was not tuned. WebRTC also heard 6 to 10% of pauses as speech.

## Word times, measured

Six synthetic films, 48 remarks with known edges, clean and under noise.

| Source | Starts | Ends |
|---|---|---|
| Twelve Labs word times | 31 ms off at the median, 44 of 45 within 100 ms | 675 ms early at the median |
| This tool's transcript | 850 ms off at the median | 1.8 s off at the median |

This is why the tool accepts a Twelve Labs word start and not its word end.

## Local speech models and aligners

None is included. An aligner places known words on the sound. If one is added,
the operator installs it, as with ffmpeg: the tool would not bundle or download
it, and an edge it cannot place would say so.

An earlier plan excluded other transcription providers as a new place to send
audio. That reason does not cover a model that runs locally.

Read, not run:

- [Hex](https://github.com/anomalyco/hex) is a local dictation app that runs
  other publishers' speech models. Its code moves the word starts of its default
  English model, Parakeet Unified, 280 ms earlier, or 520 ms after a pause.
- [Cohere Transcribe 2](https://huggingface.co/CohereLabs/cohere-transcribe-2.0)
  (Apache 2.0) also aligns known words, in 14 languages. On
  [FA-Bench](https://www.olewave.com/en/leaderboard/fa-bench), read 2026-12-16,
  the 450M model scores 0.714 for word times within 20 ms and Montreal Forced
  Aligner 0.658. The operator of that benchmark sells an aligner, and the Cohere
  result is one run of a pre-release version. Its publisher has checked timing in
  English, French and Dutch only.

## Why no model is fine-tuned here

- The measured weakness is when speech starts and stops. Training on transcripts
  teaches words, not timing.
- Training for timing needs recordings with hand-marked word edges. The project
  has none.
- The AMI corpus is in the published training data of Parakeet Unified and
  Parakeet v3, so a tuned Parakeet would need a different test set.

## Tried and removed

Asking the model again about quiet stretches added invented speech. See
[decisions](project_notes/decisions.md), 2026-11-26.
