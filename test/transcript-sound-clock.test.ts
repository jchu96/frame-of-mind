import { statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { ContractError } from "../src/domain/contract-error.js";
import { SourceReceipt } from "../src/domain/source-receipt.js";
import { builtInRecipe } from "../src/recipes/index.js";
import { AnalysisOrchestrator } from "../src/services/analyze.js";
import { planTranscriptionWindows } from "../src/services/audio.js";
import * as media from "../src/services/media-tools.js";
import { withRecordingProgress } from "../src/services/recording-progress.js";
import { withSourceRecording } from "../src/services/source-recording.js";
import { windowOnGrid } from "../src/services/transcript.js";

// Use a real local descriptor. Only the tool's stdout is stood in.
const path = fileURLToPath(import.meta.url);
const bytes = statSync(path).size;
const pictureLine = `Decoding every picture frame to measure its timing: ${bytes} bytes.`;
const soundLine = `Decoding the sound to count its samples: ${bytes} bytes.`;
const audio = {index: 1, codec_type: "audio", sample_rate: "48000", start_pts: 0, time_base: "1/48000", duration_ts: 3_075_072};
const picture = {index: 0, codec_type: "video", r_frame_rate: "30000/1001", avg_frame_rate: "30000/1001",
  time_base: "1/30000", duration_ts: 1_921_920};
const header = (...streams: object[]) => JSON.stringify({streams, format: {duration: "64.064"}});
const resolveClock = (tell = vi.fn<(line: string) => void>(), needs: "audio" | "analysis" | "video" = "audio", signal?: AbortSignal) =>
  withSourceRecording(path, {signal}, needs, tell, async (_file, clock) => clock);
const receipt = (clock: Awaited<ReturnType<typeof resolveClock>>) => new SourceReceipt(clock, "a".repeat(64), 7260).document();
function pictureRows(varying = false) {
  const frames = Array.from({length: 1920}, (_, i) => `frame|pts=${i * 1001}|duration=1001`);
  if (varying) frames.splice(2, 1);
  return [...frames, `stream|r_frame_rate=30000/1001|avg_frame_rate=30000/1001|time_base=1/30000|nb_read_frames=${frames.length}`].join("\n");
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

test("transcript-sound-clock-no-picture-scan", async () => {
  const tool = vi.spyOn(media, "runMediaTool").mockResolvedValueOnce(header(picture, audio)).mockResolvedValue(pictureRows());
  const tell = vi.fn();
  const clock = await resolveClock(tell);
  expect(tool.mock.calls.map(([binary, args]) => [binary, args])).toEqual([
    ["ffprobe", expect.arrayContaining(["-show_entries", expect.stringContaining("start_pts"), "fd:"])],
  ]);
  expect(receipt(clock)).toMatchObject({sourceRange: {unit: "samples", rate: {num: 48000, den: 1}},
    sourceLengthSamples: "3075072", frameTiming: {varying: null, frames: null, unread: "unavailable"}});
  expect(tell).not.toHaveBeenCalled();
});

test.each(["steady", "varying"])("%s picture and sound keep their window times in seconds", async kind => {
  const tool = vi.spyOn(media, "runMediaTool");
  tool.mockResolvedValueOnce(header(picture, audio)).mockResolvedValueOnce(pictureRows(kind === "varying"))
    .mockResolvedValueOnce(header(picture, audio));
  // The base used this picture path for both commands. Two 32 s windows share a 2 s lead-in.
  const tell = vi.fn();
  const base = await resolveClock(tell, "video");
  expect(tell).not.toHaveBeenCalled();
  const transcript = await resolveClock();
  const bounds = (clock: typeof base) => {
    const windows = planTranscriptionWindows(clock.elapsed(clock.to), 32, 2);
    return windows.map((w, i) => {
      const {start, nominal, end} = windowOnGrid(clock, w, i === windows.length - 1);
      return [start, nominal, end].map(index => clock.elapsed(index));
    });
  };
  const frame = 1001 / 30000;
  const previous = kind === "steady"
    ? [[0, 0, 960 * 1001 / 30000], [899 * 1001 / 30000, 959 * 1001 / 30000, 64.064]]
    : [[0, 0, 32], [30, 32, 64.064]];
  expect(base.grid.unit).toBe(kind === "steady" ? "frames" : "ticks");
  expect(bounds(base)).toEqual(previous);
  const actual = bounds(transcript);
  expect(actual).toHaveLength(previous.length);
  actual.forEach((window, i) => window.forEach((s, j) => expect(Math.abs(s - previous[i]![j]!)).toBeLessThan(frame)));
});

test.each([
  ["late", {...audio, start_pts: 5}],
  ["unknown start", {...audio, start_pts: undefined}],
  ["invalid rate", {...audio, sample_rate: "N/A"}],
  ["discontinuous", {...audio, duration_ts: undefined}],
  ["timed-out", {...audio, duration_ts: undefined}],
] as const)("a %s sound clock falls back to the picture scan", async (kind, track) => {
  const tell = vi.fn();
  const tool = vi.spyOn(media, "runMediaTool").mockResolvedValueOnce(header(picture, track));
  const decodesSound = track.duration_ts === undefined;
  if (decodesSound) tool.mockImplementationOnce(async (binary, args) => {
    expect(tell).toHaveBeenLastCalledWith(soundLine);
    expect(binary).toBe("ffmpeg");
    expect(args).toEqual(expect.arrayContaining(["-map", "0:1"]));
    if (kind === "timed-out") throw new ContractError("DECODE_FAILED", "ffmpeg timed out.");
    return "#tb 0: 1/48000\n0, 0, 5, 48";
  });
  tool.mockImplementationOnce(async (binary, args) => {
    expect(tell).toHaveBeenLastCalledWith(pictureLine);
    expect(binary).toBe("ffprobe");
    expect(args).toEqual(expect.arrayContaining(["-select_streams", "0", "-count_frames"]));
    return pictureRows();
  });
  expect((await resolveClock(tell)).grid).toMatchObject({unit: "frames", rate: {num: 30000, den: 1001}, length: 1920n});
  expect(tell.mock.calls.flat()).toEqual(decodesSound ? [soundLine, pictureLine] : [pictureLine]);
});

test("a whole sound-only decode counts samples and preserves the no-picture receipt", async () => {
  const tool = vi.spyOn(media, "runMediaTool").mockResolvedValueOnce(header({...audio, duration_ts: undefined}))
    .mockResolvedValueOnce("#tb 0: 1/48000\n0, 0, 0, 48");
  const tell = vi.fn();
  expect(receipt(await resolveClock(tell))).toMatchObject({sourceLengthSamples: "48", frameTiming: {frames: 0, unread: "no picture"}});
  expect(tell.mock.calls.flat()).toEqual([soundLine]);
  tool.mockResolvedValueOnce(header({...audio, sample_rate: "N/A"}));
  await expect(resolveClock()).rejects.toThrow("Range requires a locally verifiable cut.");
});

test.each(["cancel", "changed source"])("a %s during sound decode never starts a picture scan", async kind => {
  const controller = new AbortController();
  const failure = new ContractError(kind === "cancel" ? "CANCELLED" : "CONFLICT", kind);
  const tool = vi.spyOn(media, "runMediaTool").mockResolvedValueOnce(header(picture, {...audio, duration_ts: undefined}))
    .mockImplementationOnce(async () => {
      if (kind === "cancel") {
        controller.abort(failure);
        throw new ContractError("DECODE_FAILED", "ffmpeg timed out.");
      }
      throw failure;
    });
  await expect(resolveClock(vi.fn(), "audio", controller.signal)).rejects.toBe(failure);
  expect(tool).toHaveBeenCalledTimes(2);
});

test.each(["job", "foreground"])("analyze preserves the range line and routes whole-file progress in a %s", async mode => {
  const root = await mkdtemp(join(tmpdir(), "analyze-recording-progress-"));
  const video = join(root, "fixture.mp4");
  try {
    await writeFile(video, "x");
    const service = new AnalysisOrchestrator({
      createContextSource() { throw Error("Unexpected context"); },
      createAnalyzer() { throw Error("Unexpected upload"); },
    });
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const tool = vi.spyOn(media, "runMediaTool");
    const stop = new ContractError("CONFLICT", "Stop during preparation.");
    for (const step of ["range", "picture", "sound"]) {
      if (step === "picture") tool.mockResolvedValueOnce(header(picture, audio));
      if (step === "sound") tool.mockResolvedValueOnce(header({...audio, duration_ts: undefined}));
      tool.mockRejectedValueOnce(stop);
      stderr.mockClear();
      await expect(service.analyze({video, outputRoot: root, contextMode: "none", apiKey: "fixture",
        recipe: builtInRecipe("decisions"), customRecipe: false, recipeSha256: "a".repeat(64), recipeRevision: "fixture",
        maxIncidents: 1, screenshots: false, calibrate: false, keepUpload: false, derivedTranscript: false,
        ...(step === "range" && {from: "0", to: "5"})}, mode === "job" ? {jobScratchRoot: root} : {})).rejects.toBe(stop);
      const lines = stderr.mock.calls.map(([line]) => String(line));
      expect(lines.filter(line => line.startsWith("Cutting source"))).toEqual(step === "range"
        ? ["Cutting source [0,5): seek — reading stream headers\n"] : []);
      const progress = ["Reading the recording to fingerprint it: 1 bytes.\n"];
      if (step === "picture") progress.push("Decoding every picture frame to measure its timing: 1 bytes.\n");
      if (step === "sound") progress.push("Decoding the sound to count its samples: 1 bytes.\n");
      expect(lines.filter(line => /^(Reading the recording|Decoding)/.test(line))).toEqual(mode === "job" ? [] : progress);
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

test.each([
  ["fingerprint", "Reading the recording to fingerprint it", "return"],
  ["picture", "Decoding every picture frame to measure its timing", "throw"],
  ["sound", "Decoding the sound to count its samples", "return"],
] as const)("%s progress repeats exactly until its work settles", async (step, description, exit) => {
  vi.useFakeTimers();
  const tell = vi.fn();
  const line = `${description}: 12600000000 bytes.`;
  const work = withRecordingProgress(tell, step, 12600000000n, async () => {
    expect(tell.mock.calls.flat()).toEqual([line]);
    vi.advanceTimersByTime(29_999);
    expect(tell).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    if (exit === "throw") throw Error("stop");
  });
  if (exit === "throw") await expect(work).rejects.toThrow("stop");
  else await work;
  vi.advanceTimersByTime(30_000);
  expect(tell.mock.calls.flat()).toEqual([line, line, line, line]);
  expect(vi.getTimerCount()).toBe(0);
});
