# Clocks and snapping

How Frame of Mind names a time, how exact each kind of time is, and how it moves
a proposed cut to the edge of speech. Which audio models were compared, and why
this one measures level instead, is in [Audio choices](AUDIO_CHOICES.md).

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
there is no dual-write. See [VERSIONING](VERSIONING.md) and
[ADR 0027](adr/0027-exact-rational-frame-times.md).

For integrations, pass decimal seconds text and an explicit start, end or instant edge to `snapDecimalSeconds`. Callers treat a range as empty when its snapped start is at or after its snapped end. Use `fromPremiereMilliseconds` and `toPremiereMilliseconds` for subtitle values that an editor writes by rounding frame starts down to whole milliseconds. The pair supports declared video rates up to 1000 fps. [ADR 0028](adr/0028-time-to-frame.md)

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

## Snapping to speech

With `--snap speech`, a candidate chain can supply a first-word start from the second engine or a word end from an editor transcript. Read the evidence on each edge. When the sound-only search finds clean sound, “sound agrees with word” and “sound alone, word disagrees” both keep its position and radius. The signed trial windows (sound minus word) include −150 through +150 ms for starts and −120 through +80 ms for ends. If the sound-only search misses and the latest claim is an eligible word, a second search inside the word’s radius can still measure an agreeing boundary. Otherwise the word fills the miss. A latest word can also replace a disagreeing noisy measurement. “Word alone” keeps the author’s radius beside the tool’s wider estimate and has no measured frame. A miss with neither source says “no sound boundary, no usable word”. Standalone snap reports the sound-only result. See [word passes and host duties](ENGINE_CONTRACT.md#hand-over-words-from-a-host-transcript).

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
