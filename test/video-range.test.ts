import { execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import * as audioRange from "../src/services/audio-range.js";
import { withSourceRecording } from "../src/services/source-recording.js";
import { timingArguments } from "../src/services/media-probe.js";
import { childEnvironment } from "../src/lib/child-env.js";
import { mediaHelper } from "../src/services/media-helpers.js";
import { displayOrder, packetRow, scanRange } from "../src/services/range-scan.js";
import { localRecording } from "../src/services/media-tools.js";
import { withAudioRange } from "../src/services/audio-range.js";
import { withVideoRange } from "../src/services/video-range.js";
import { mediaFixtures } from "./helpers/media-fixtures.js";

const width = 112, height = 32, frameSize = width * height;
function media(tool: string, args: string[], input?: Buffer) {
  return execFileSync(tool, ["-v", "error", ...args], { input, env: childEnvironment("media"), maxBuffer: 4 * 1024 * 1024 });
}
const file = mediaFixtures(() => {
  const frames = Buffer.alloc(frameSize * 128);
  for (let i = 0; i < frames.length; i++) {
    const id = Math.floor(i / frameSize), bit = Math.floor((i % width) / 16);
    frames[i] = id & (1 << bit) ? 235 : 16;
  }
  for (const [name, rate] of [["ntsc", "30000/1001"], ["pal", "25"]] as const) {
    media("ffmpeg", ["-f", "rawvideo", "-pixel_format", "gray", "-video_size", `${width}x${height}`, "-framerate", rate,
      "-i", "pipe:0", "-f", "lavfi", "-i", "sine=frequency=800:sample_rate=48000:duration=6",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-x264-params", "keyint=24:min-keyint=24:scenecut=0:bframes=3:b-adapt=0:open-gop=0",
      "-c:a", "pcm_s16le", "-f", "mp4", "-movflags", "+negative_cts_offsets", "-use_editlist", "0", file(name + ".mp4")], frames);
  }
  for (const [name, duration] of [["varying.mp4", "0.16"], ["two-gaps.mp4", "0.28"]]) {
    media("ffmpeg", ["-f", "lavfi", "-i", `color=size=112x32:rate=25:duration=${duration}`, "-vf", "select=not(eq(mod(n\\,3)\\,2))",
      "-fps_mode", "vfr", "-c:v", "libx264", "-bf", "0", "-video_track_timescale", "1000", file(name!)]);
  }
  media("ffmpeg", ["-i", file("pal.mp4"), "-map", "0:v:0", "-c", "copy", "-use_editlist", "1", file("edited.mp4")]);
  media("ffmpeg", ["-i", file("pal.mp4"), "-map", "0:v:0", "-c:v", "mpeg4", file("mpeg4.mp4")]);
  media("ffmpeg", ["-i", file("ntsc.mp4"), "-map", "0:v:0", "-c:v", "libx264", "-x264-params",
    "open-gop=1:keyint=24:min-keyint=24:scenecut=0:bframes=3:b-adapt=0", "-movflags", "+negative_cts_offsets", "-use_editlist", "0", file("open.mp4")]);
  media("ffmpeg", ["-f", "lavfi", "-i", "sine=frequency=1200:sample_rate=44100:duration=3", "-c:a", "pcm_s16le", file("native.wav")]);
});
function pixels(path: string) {
  return media("ffmpeg", ["-i", path, "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
}
function id(bytes: Buffer) {
  let value = 0;
  for (let bit = 0; bit < 7; bit++) if (bytes[width * 10 + 16 * bit + 8]! > 128) value |= 1 << bit;
  return value;
}
test.each([["ntsc", 31, 92, 24], ["pal", 1, 32, 0]] as const)(
  "seek cut matches the from-zero slice at every source frame (%s)", async (name, from, to, keyIndex) => {
    const src = file(name + ".mp4"), reference = file(name + "-reference.mp4");
    const bounds = { from: from + "f", to: to + "f" };
    await mediaHelper("slice", src, { ...bounds, output: reference, height: String(height) });
    const baseline = pixels(reference), original = await readFile(src);
    const progress: string[] = [];
    let cut = "";
    await withVideoRange(src, bounds, false, line => progress.push(line), undefined, async (path, selection) => {
      expect(selection.seek?.keyIndex, progress.join("\n")).toBe(keyIndex);
      cut = path;
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      const output = pixels(path);
      expect(output.length).toBe((to - from) * frameSize);
      for (let i = 0; i < to - from; i++) {
        const actual = output.subarray(i * frameSize, (i + 1) * frameSize);
        const expected = baseline.subarray(i * frameSize, (i + 1) * frameSize);
        expect(id(actual), `cut frame ${i} must be source frame ${from + i}`).toBe(Number(selection.clock.sourceIndex(BigInt(i))));
        expect(actual.equals(expected), `decoded pixels differ at cut frame ${i}`).toBe(true);
      }
      if (name === "ntsc") {
        // MOV sample duration
        // trims AAC encoder delay and tail padding on playback.
        const metadata = JSON.parse(media("ffprobe", ["-select_streams", "a:0", "-show_streams", "-of", "json", path]).toString());
        const stream = metadata.streams[0];
        expect(stream.time_base).toBe("1/48000");
        const first = Math.ceil(from * 1001 * 48000 / 30000);
        const end = Math.ceil(to * 1001 * 48000 / 30000);
        expect(first + stream.start_pts).toBe(first);
        expect(first + stream.start_pts + stream.duration_ts - 1).toBe(end - 1);
      }
    });
    expect((await readFile(src)).equals(original)).toBe(true);
    await expect(stat(cut)).rejects.toMatchObject({ code: "ENOENT" });
  });

test("refuses a missing PTS, duplicated display instant and shifted origin", () => {
  expect(() => packetRow("dts=0|duration=1|pos=0|size=5|flags=K_")).toThrow("missing packet timestamps");
  const p = packetRow("pts=0|dts=0|duration=1|pos=0|size=5|flags=K_");
  const grid = { num: 25, den: 1 }, base = { num: 1, den: 25 };
  expect(() => displayOrder([p, { ...p, dts: 1 }], base, grid)).toThrow("duplicate");
  expect(() => displayOrder([{ ...p, pts: 2 }], base, grid)).toThrow("nonzero stream start");
});

test.each([
  ["edited.mp4", "MP4 edit list"],
  ["mpeg4.mp4", "not progressive AVC in MP4"],
  ["open.mp4", "open group at seek point"],
])("reports why %s requires the from-zero path", async (name, reason) => {
  const events: string[] = [];
  const selection = await scanRange(await localRecording(file(name!)), {from: "31f", to: "92f"}, false, undefined, why => events.push(why));
  expect(events).toContain(reason);
  expect(selection.seek).toBeUndefined();
  expect(selection.clock.from).toBe(31n);
});

test.each(["pal.mp4", "mpeg4.mp4", "varying.mp4", "edited.mp4"])("packet-clock-equals-decode-clock on %s", async name => {
  const path = file(name);
  const tracks = await audioRange.recordingTracks(await localRecording(path));
  // Some timing fixtures contain only picture. Supply an audio track in the
  // header so they exercise the transcript path with their real video packets.
  const header = vi.spyOn(audioRange, "recordingTracks").mockResolvedValue({...tracks, audio: tracks.audio ?? {index: 1, codec_type: "audio"}});
  const tool = vi.spyOn(audioRange, "runRecordingTool");
  const resolveClock = (need: "video" | "audio") => withSourceRecording(path, {}, need, () => {}, async (_path, clock) => clock);
  try {
    const decode = await resolveClock("video");
    const decodeArgs = [...timingArguments(String(tracks.video!.index), true), "fd:"];
    expect(tool.mock.calls.map(call => call[2])).toEqual([decodeArgs]);
    tool.mockClear();
    const transcript = await resolveClock("audio");
    expect(transcript).toEqual(decode);
    const calls = tool.mock.calls.map(call => call[2]);
    expect(calls[0]).toEqual(["-select_streams", String(tracks.video!.index), "-show_entries",
      "stream=r_frame_rate,avg_frame_rate,time_base,nb_frames:packet=pts,duration,flags", "-of", "compact", "fd:"]);
    if (name === "varying.mp4" || name === "edited.mp4") {
      expect(calls.slice(1)).toEqual([decodeArgs]);
      if (name === "varying.mp4") expect(transcript.frameTicks).toEqual([0, 40, 120]);
    } else {
      expect(calls).toHaveLength(1);
      expect(transcript.grid.unit).toBe("frames");
    }
  } finally { tool.mockRestore(); header.mockRestore(); }
});

test("audio-only cut preserves every native PCM sample on a moved 44100 Hz interval", async () => {
  const source = file("native.wav");
  const raw = (path: string) => media("ffmpeg", ["-i", path, "-map", "0:a:0", "-f", "s16le", "-"]);
  const pcm = raw(source);
  await withAudioRange(source, {from: "0.001", to: "1.001"}, () => {}, undefined, async (path, clock) => {
    expect(clock.from).toBe(44n);
    expect(clock.to).toBe(44145n);
    expect(raw(path).equals(pcm.subarray(2 * 44, 2 * 44145))).toBe(true);
  });
});

// a is the first unit at or after the stated second; low is the first unit that second touches.
test.each([["pal.mp4", "25f", "51f", "50", "51", "50"], ["ntsc.mp4", "31f", "62f", "61", "62", "60"],
  ["native.wav", "44100samp", "88201samp", "88200", "88201", "88200"]])(
  "transcribe publishes exact source cues from the verified cut of %s", async (name, from, to, a, b, low) => {
    const {transcribe} = await import("../src/services/transcribe.js");
    const lines: string[] = [];
    let upload = "";
    const result = await transcribe({input:file(name!), output:file(name+"-out"), from, to, apiKey:"fixture", json:true},
      {stderr:line => lines.push(line), stdout:() => {}, createAnalyzer:() => ({
        model:"gemini-test", async upload(path, mime) {upload=path; expect(mime).toBe("audio/wav"); return {name:"files/fixture"};},
        async transcribe() {return [{start:"00:00:01",end:"00:00:02",speaker:"Speaker 1",text:"fixture cue"}];}, async delete() {},
      })});
    await expect(stat(upload)).rejects.toMatchObject({code:"ENOENT"});
    const doc = JSON.parse(await readFile(result.paths[2]!, "utf8"));
    expect(doc.frameTiming).toMatchObject(name === "native.wav" ? {varying: null, frames: 0, unread: "no picture"}
      : {varying: false, frames: 128, oddGaps: 0});
    const key = name!.endsWith("wav") ? "samples" : "frames";
    expect(doc.segments[0].exactSpan).toMatchObject({start:{[key]:a, origin:"model", support:[low,b]},
      endExclusive:{[key]:b, origin:"cut", precisionMs:0}});
    expect(doc.endFragments).toEqual([{kind:"cue", state:"unknown", exactSpan:doc.segments[0].exactSpan}]);
    expect(lines.filter(line => line.startsWith("Range used:"))).toHaveLength(1);
    expect(JSON.parse(lines.find(line => line.startsWith("Source coverage: "))!.slice(17))).toMatchObject({coverage:doc.coverage});
    expect(doc.coverage).toEqual({full:true,covered:[[from!.replace(/\D/g,""),b]]});
    const srt = await readFile(result.paths[0]!, "utf8");
    if (name === "pal.mp4") expect(srt).toBe("1\n00:00:02,000 --> 00:00:02,040\nfixture cue\n\n");
    expect(srt).not.toContain("precision");
  });

test("whole silent video keeps the native ticks of pictures at 0, 40 and 120 ms; steady video uses frames", async () => {
  const {withSourceRecording} = await import("../src/services/source-recording.js");
  const {modelSpan} = await import("../src/domain/source-bound.js");
  for (const name of ["varying.mp4","pal.mp4"]) {
    await withSourceRecording(file(name), {}, "video", () => {}, async (mediaPath, clock) => {
      expect(mediaPath).toBe(file(name));
      const span = modelSpan(clock, 0, 1)!;
      if (name === "varying.mp4") {
        const trace = media("ffprobe", ["-select_streams","v:0","-show_entries","frame=pts","-of","json",mediaPath]);
        expect(JSON.parse(trace.toString()).frames.map((f: {pts:number}) => f.pts)).toEqual([0,40,120]);
        expect([span.start,span.endExclusive]).toMatchObject([{unit:"tick",ticks:"0",tick:{num:1,den:1000}},{unit:"tick",ticks:"160"}]);
      } else expect([span.start,span.endExclusive]).toMatchObject([{unit:"video-frame",frames:"0"},{unit:"video-frame",frames:"25"}]);
    });
  }
});

test.each([
  ["varying.mp4", "tick", "ticks", 0, 160, false],
  ["two-gaps.mp4", "tick", "ticks", 0, 280, false],
  ["pal.mp4", "video-frame", "frames", 0, 25, false],
  ["ntsc.mp4", "video-frame", "frames", 0, 30, false],
  ["pal.mp4", "video-frame", "frames", 1, 26, true],
  ["ntsc.mp4", "video-frame", "frames", 31, 61, true],
] as const)("analysis publishes the clock of %s through its real still and reports (origin %s)", async (name, unit, key, origin, end, ranged) => {
  const {AnalysisOrchestrator} = await import("../src/services/analyze.js");
  const {builtInRecipe} = await import("../src/recipes/index.js");
  const analyzer = {
    model:"gemini-test", upload:async () => ({name:"files/fixture"}), delete:async () => {},
    index:async () => ({matchNotes:"fixture", moments:[{start:"00:00:00",end:"00:00:01",summary:"fixture",kind:"test",importance:"high" as const}]}),
    interrogate:async () => ({accepted:true,title:"Fixture",summary:"fixture",kind:"test",evidence:{timestamp:"00:00:00"}}),
  };
  const service = new AnalysisOrchestrator({createAnalyzer:() => analyzer,createContextSource() { throw Error("Unexpected context."); }});
  const run = await service.analyze({...(ranged && {from:origin+"f",to:(origin+61)+"f"}),video:file(name!),outputRoot:file(name+"-analysis"),contextMode:"none",apiKey:"fixture",
    recipe:builtInRecipe("decisions"),customRecipe:false,recipeSha256:"a".repeat(64),recipeRevision:"fixture",maxIncidents:3,
    screenshots:true,calibrate:false,keepUpload:false,derivedTranscript:false});
  const item = run.analysis.items[0]!;
  const initial = {unit, [key]:String(origin)};
  expect(item.candidate.exactSpan).toMatchObject({start:initial, endExclusive:{unit,[key]:String(end)}});
  expect(item.result.evidence?.exactTime).toMatchObject(initial);
  expect(item.exactStillTimes).toMatchObject([{...initial,origin:"cut"}]);
  expect(item.screenshotExactTime).toMatchObject({...initial,origin:"cut"});
  expect(item.screenshot).toBe(`moment-01-${unit}-${origin}.png`);
  const times = JSON.parse(await readFile(run.directory+"/times.json", "utf8"));
  expect(times.entries.map((e: {exactTime:{unit:string}}) => e.exactTime.unit)).toEqual([unit,unit,unit]);
  if (unit === "tick") {
    expect(run.manifest.sourceTiming).toBeDefined();
    expect(run.manifest.sourceTiming).toMatch(/^(uneven|unproven)$/);
    expect(run.manifest.frameTiming).toMatchObject(name === "two-gaps.mp4" ? {varying: true, frames: 5, oddGaps: 2}
      : {varying: false, frames: 3, oddGaps: 1});
  } else {
    expect(run.manifest.sourceTiming).toBeUndefined();
    expect(run.manifest.frameTiming).toMatchObject({varying: false, frames: 128, oddGaps: 0});
  }
  if (!ranged && name !== "ntsc.mp4") {
    const probe = mediaHelper("probe", file(name), {});
    if (unit === "tick") await expect(probe).rejects.toMatchObject({code: "INVALID_RATE", details: {frameTiming: run.manifest.frameTiming}});
    else await expect(probe).resolves.toMatchObject({frameTiming: run.manifest.frameTiming});
  }
  const {containerVideoClock} = await import("../src/services/container-clock.js");
  const offline = await containerVideoClock(await localRecording(file(name!)));
  expect(offline?.sourceRange.unit).toBe("ticks");
});
