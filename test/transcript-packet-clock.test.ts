import { writeFile } from "node:fs/promises";
import { afterEach, expect, test, vi } from "vitest";
import { withRecordingProgress } from "../src/services/recording-progress.js";
import * as audioRange from "../src/services/audio-range.js";
import { withSourceRecording } from "../src/services/source-recording.js";
import { transcribe } from "../src/services/transcribe.js";
import { mediaFixtures } from "./helpers/media-fixtures.js";

vi.mock("../src/services/media-capabilities.js", () => ({requireMedia: async () => {}}));
const file = mediaFixtures(() => writeFile(file("clip.mp4"), "abc"));
const stream = "stream|r_frame_rate=4/1|avg_frame_rate=4/1|time_base=1/4|nb_frames=4";
const pts = [0, 1, 2, 3];
const packets = [...pts.map(t => `packet|pts=${t}|duration=1|flags=__`), stream].join("\n");
const decoded = [...pts.map(t => `packet|pts=${t}`), ...pts.map(t => `frame|pts=${t}|duration=1`), stream + "|nb_read_frames=4"].join("\n");
const packetLine = "Reading picture packet times: 3 bytes.";
const decodeLine = "Decoding every picture frame to measure its timing: 3 bytes.";
const fingerprintLine = "Reading the recording to fingerprint it: 3 bytes.";

function scanFixture(packetOutput: string | Error, tell: ReturnType<typeof vi.fn<(line: string) => void>>) {
  vi.spyOn(audioRange, "recordingTracks").mockResolvedValue({
    video: {index: 0, codec_type: "video", time_base: "1/4", duration_ts: 4}, audio: {index: 1, codec_type: "audio"}, seconds: 1,
  });
  return vi.spyOn(audioRange, "runRecordingTool").mockImplementation(async (_source, _tool, args) => {
    const decode = args.includes("-count_frames");
    expect(tell.mock.lastCall).toEqual([decode ? decodeLine : packetLine]);
    if (decode) return decoded;
    if (packetOutput instanceof Error) throw packetOutput;
    return packetOutput;
  });
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

test.each([
  ["one packet", "packet|pts=0|duration=1|flags=K_\n" + stream.replace("nb_frames=4", "nb_frames=1")],
  ["missing pts", packets.replace("pts=0|", "")],
  ["missing duration", packets.replace("duration=1|", "")],
  ["zero duration", packets.replace("duration=1", "duration=0")],
  ["discard flag", packets.replace("flags=__", "flags=KD")],
  ["corrupt flag", packets.replace("flags=__", "flags=_C")],
  ["missing flags", packets.replace("|flags=__", "")],
  ["missing count", packets.replace("|nb_frames=4", "")],
  ["unavailable count", packets.replace("nb_frames=4", "nb_frames=N/A")],
  ["different count", packets.replace("nb_frames=4", "nb_frames=3")],
  ["shifted presentation", packets.replace("pts=0", "pts=4")],
  ["scan failure", new Error("ffprobe failed")],
  ["scan timeout", new Error("ffprobe timed out")],
] as const)("uses the decode result after %s", async (_reason, raw) => {
  const tell = vi.fn<(line: string) => void>();
  const tool = scanFixture(typeof raw === "string" ? raw.replaceAll("4/1", "8/1").replace("1/4", "1/8") : raw, tell);
  const grid = await withSourceRecording(file("clip.mp4"), {}, "audio", tell, async (_path, clock) => clock.grid);
  expect(tool.mock.calls.map(call => call[2].includes("-count_frames"))).toEqual([false, true]);
  expect(tool.mock.calls.map(call => call[3]?.timeoutMs)).toEqual([62000, 62000]);
  expect(grid).toMatchObject({unit: "frames", length: 4n, rate: {num: 4, den: 1}, frameTiming: {frames: 4, averageFramesPerSecond: 4}});
});

test("analysis uses the decode scan alone", async () => {
  const tell = vi.fn<(line: string) => void>();
  const tool = scanFixture(packets, tell);
  await withSourceRecording(file("clip.mp4"), {}, "analysis", tell, async () => {});
  expect(tool.mock.calls.map(call => call[2].includes("-count_frames"))).toEqual([true]);
  expect(tell.mock.calls).toEqual([[decodeLine]]);
});

test("a whole transcript writes the base source coverage document", async () => {
  const tell = vi.fn<(line: string) => void>();
  scanFixture(packets, tell);
  await transcribe({input: file("clip.mp4"), apiKey: "fixture", retention: "run"}, {
    stderr: tell, stdout: () => {}, decodeSpeechEnvelope: async () => undefined,
    extractAudioTrack: async (_input, output) => { await writeFile(output, "aac"); return true; },
    createAnalyzer: () => ({model: "fixture", upload: async () => ({name: "files/fixture"}), transcribe: async () => [], delete: async () => {}}),
  });
  const lines = tell.mock.calls.map(([line]) => line);
  expect(lines.filter(line => line.startsWith("Reading"))).toEqual([fingerprintLine, packetLine]);
  const coverage = lines.find(line => line.startsWith("Source coverage: "))!;
  const rate = {num: 4, den: 1};
  expect(JSON.parse(coverage.slice("Source coverage: ".length))).toEqual({
    frameTiming: {varying: false, frames: 4, averageFramesPerSecond: 4, rates: [{framesPerSecond: 4, gapMs: 250, share: 1}], oddGaps: 0, oddShare: 0},
    recordingSha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    requestedRange: {from: null, to: null}, sourceRange: {unit: "frames", fromFrame: "0", toFrameExclusive: "4", rate},
    edgeMoved: {from: false, to: false}, sourceLengthFrames: "4", outputMediaClock: "source",
    coverage: {full: true, covered: [["0", "4"]]}, maxRangeSeconds: 7260,
    uploads: [{kind: "audio-window", span: ["0", "4"], rate}], edgeRule: "both-edges-report-fragments", endMarginSeconds: 0,
    startFragments: [], endFragments: [], timePrecision: {modelMs: 1000, snapGridMs: 10},
  });
});

test.each([["fingerprint", fingerprintLine], ["packets", packetLine], ["decode", decodeLine]] as const)(
  "%s reports before work, repeats identically at 30 seconds and stops on either exit", async (step, expected) => {
    vi.useFakeTimers();
    for (const fail of [false, true]) {
      const lines: string[] = [];
      const result = withRecordingProgress(line => lines.push(line), step, 3n, async () => {
        expect(lines).toEqual([expected]);
        vi.advanceTimersByTime(29_999);
        expect(lines).toHaveLength(1);
        vi.advanceTimersByTime(1);
        expect(lines).toEqual([expected, lines[0]]);
        vi.advanceTimersByTime(30_000);
        expect(lines).toEqual([expected, lines[0], lines[0]]);
        if (fail) throw new Error("read failed");
      });
      if (fail) await expect(result).rejects.toThrow("read failed");
      else await result;
      vi.advanceTimersByTime(60_000);
      expect(lines).toHaveLength(3);
    }
  });
