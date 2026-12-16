# Studies

What has been measured for Frame of Mind, what each result changed, and what has
not been tested. Each row links to the method and the full figures.

Most of these are small. A study on one recording shows a direction, not a rate.

## Models and prompts

| Question | Result | What it changed | Size |
|---|---|---|---|
| Is the larger Gemini model worth its price? | With the same recipe, both kept 8 of 8 findings. The larger one ranked them better, caught one more moment of friction, and took about three times as long. | Flash is the default. The larger model is a choice for coaching work. | One recording, three runs, July 2026, on models since replaced. [Method and figures](spikes/recipe-model-evaluation-runbook-2026-07-28.md) |
| Does the recipe matter more than the model? | Yes, there. Asking for moments of friction by name was the difference between missing and catching them. | Recipes state what to accept and what to reject. | The same three runs |
| Does asking again about quiet stretches recover missed speech? | It added invented speech. | Removed. A line over silence is marked `quiet` instead. | One real recording. [Decision, 2026-11-26](project_notes/decisions.md) |

## Sound

| Question | Result | What it changed | Size |
|---|---|---|---|
| Would a speech detector find cut points better than measuring level? | Silero and WebRTC found more right edges and far more wrong ones. | Neither was added. | Three public meetings, 412 edges. [Audio choices](AUDIO_CHOICES.md#speech-detectors-measured-and-not-adopted) |
| Can a model's word times place a cut? | Twelve Labs word starts can. Its word ends, and this tool's own transcript, cannot. | A Twelve Labs word start is accepted as evidence; its word end is not. | Six synthetic films, 48 remarks. [Audio choices](AUDIO_CHOICES.md#word-times-measured) |
| Does low rumble hide quiet speech? | Yes. Measuring above 300 Hz on those recordings raised right edges from 46 to 92 of 412. | Shipped in v0.6.20, only when low sound sets the floor. | The same meetings, plus synthetic films. [Changelog, 0.6.20](../CHANGELOG.md) |
| Should the tool include or fine-tune a local speech model? | No. The measured weakness is timing, and there are no hand-marked recordings to train on. | None included. | Read, not run. [Audio choices](AUDIO_CHOICES.md#local-speech-models-and-aligners) |

## Time

| Question | Result | What it changed | Size |
|---|---|---|---|
| Are whole milliseconds exact enough to store a frame? | No. At 23.976 fps, rounding to the nearest one returned the wrong frame for 6,593 of 14,386 frames. | Exact times are stored as whole frames at an exact rate. | Every frame in ten minutes. [ADR 0027](adr/0027-exact-rational-frame-times.md) |

## Hosted Studio

These decided how the hosted version is built:
[streaming through a Worker](spikes/hosted-streaming-spike-2026-08-22.md),
[uploading straight to Gemini](spikes/hosted-direct-upload-spike-2026-08-23.md),
[durable workflows](spikes/hosted-workflows-spike-2026-08-22.md) and
[sign-in modes](spikes/hosted-auth-modes-spike-2026-08-23.md). Local Studio's
upload path has [its own study](spikes/local-studio-streaming-20260726.md).

## Not tested

- The transcript's word accuracy against another speech model.
- Transcripts of real speech in languages other than English.
- How often findings are right, on a shared set of recordings with known answers.
- Speech detectors at more than one setting, or tuned for this work.
- A local aligner, which places known words on the sound.

## Adding a study

Change one thing at a time, on made-up or openly licensed recordings, and check
audio changes on real speech before relying on synthetic films. Record the size,
the date and the version, including when the answer is no. The
[evaluation method](spikes/recipe-model-evaluation-runbook-2026-07-28.md) covers
recipes and models. Never commit the recordings, transcripts or runs.
