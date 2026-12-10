import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { deriveExact, exactTime } from "exact-time";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { runCli } from "../src/cli-contract.js";
import { registerMedia } from "../src/commands/media.js";
import { parseStillTime } from "../src/domain/clock.js";
import { ContractError } from "../src/domain/contract-error.js";
import * as capabilities from "../src/services/media-capabilities.js";
import { mediaHelper } from "../src/services/media-helpers.js";
import * as media from "../src/services/media-tools.js";
import { validateCliDocument } from "./helpers/cli-schema.js";

const processTestTimeout = 30_000;
let dir: string;
const file = (name: string) => join(dir, name);
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "fom-still-")); });
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await rm(dir, {recursive: true, force: true}); });

async function generate(name: string, rate: string, count: number, options: string[] = []) {
  const path = file(name + ".mp4");
  await media.runMediaTool("ffmpeg", ["-y", "-f", "lavfi", "-i", `testsrc2=s=64x48:r=${rate}`,
    "-frames:v", String(count), "-c:v", "libx264", "-threads", "1", ...options, path]);
  return path;
}

async function cli(input: string, at: string, image: string, flags: string[] = []) {
  vi.spyOn(capabilities, "requireMedia").mockResolvedValue();
  const root = new Command();
  registerMedia(root);
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  const saved = process.exitCode;
  try {
    process.exitCode = 0;
    await runCli(root, ["frame", input, "--at", at, "-o", file(image), ...flags]);
    return {output: stdout.mock.calls.map(([s]) => s).join(""), code: Number(process.exitCode)};
  } finally { process.exitCode = saved; stdout.mockRestore(); }
}

it("keeps the indexed still and floors only elapsed instants on the 30000/1001 grid", async () => {
  const input = await generate("steady", "30000/1001", 48);
  const indexed = await cli(input, "44f", "indexed.png", ["--json"]);
  const doc = validateCliDocument("frame", indexed.output);
  expect(Object.keys(doc)).toEqual(["schemaVersion", "kind", "output", "at", "width", "height", "decodeStatus", "requested", "moved"]);
  const rate = {num: 30000, den: 1001};
  const {timecode: _label, dropFrame: _mode, ...derived} = deriveExact(exactTime("source", "44", rate), false);
  expect(JSON.stringify(doc.at)).toBe(JSON.stringify({clock: "source", frames: "44", rate, ...derived}));
  expect(doc).toMatchObject({requested: "44f", moved: false});
  const line = "Frame source 44f at 30000/1001";
  const end = " at 64×48. Decode passed.\n";
  for (const [at, asked] of [["1.5", "1.5 s"], ["00:00:01.500", "00:00:01.500"]] as const) {
    const out = at.includes(":") ? "elapsed.png" : "seconds.png";
    expect(await cli(input, at, out)).toEqual({code: 0, output: line + " (asked " + asked + ")" + end});
    expect(await readFile(file(out))).toEqual(await readFile(file("indexed.png")));
  }
  expect(await cli(input, "44f", "number.png")).toEqual({code: 0, output: line + end});
  expect(await cli(input, "00:00:01:14", "label.png", ["--timecode-rate", "from-media:ndf"])).toEqual({code: 0, output: line + end});
  expect(await readFile(file("label.png"))).toEqual(await readFile(file("indexed.png")));
  const exact = await cli(input, "1.001", "exact.png", ["--json"]);
  expect(JSON.parse(exact.output)).toMatchObject({at: {frames: "30"}, requested: "1.001", moved: false});
}, processTestTimeout);

it("selects a B-frame by sorted presentation time and verifies the JPEG and PNG encoder stamps", async () => {
  const input = await generate("two-rates", "30", 310, ["-vf", "settb=1/600,setpts='if(lt(N,30),20*N,600+25*(N-30))'",
    "-enc_time_base", "1/600", "-fps_mode", "passthrough", "-video_track_timescale", "600",
    "-bf", "2", "-x264-params", "b-adapt=0:scenecut=0"]);
  const run = media.runMediaTool;
  // Decoders commonly emit presentation order even for B-pictures. Replay
  // the real decoded rows in reverse, preserving their timestamps and packets.
  vi.spyOn(media, "runMediaTool").mockImplementation(async (tool, args, options) => {
    const result = await run(tool, args, options);
    if (!args.some(s => s.includes(":packet=pts"))) return result;
    const rows = result.split("\n");
    return [...rows.filter(s => s.startsWith("frame|")).reverse(), ...rows.filter(s => !s.startsWith("frame|"))].join("\n");
  });
  const response = await cli(input, "12.35", "varying.jpg", ["--json"]);
  const doc = validateCliDocument("frame", response.output);
  expect(Object.keys(doc)).toEqual(["schemaVersion", "kind", "output", "at", "width", "height", "decodeStatus", "requested", "moved", "frameTiming"]);
  expect(doc).toMatchObject({at: {clock: "source", unit: "tick", count: "7400", tick: {num: 1, den: 600}, seconds: "37/3"},
    requested: "12.35", moved: true, width: 64, height: 48, frameTiming: {varying: true}, decodeStatus: "passed"});
  expect(await cli(input, "12.35", "varying.png")).toEqual({code: 0, output:
    "Frame at 37/3 s on the file's own clock (count 7400 of 1/600 s; asked 12.35 s) at 64×48. The frame rate varies, so there is no frame number. Decode passed.\n"});
}, processTestTimeout);

it("uses the file clock across one odd gap and before a delayed first picture", async () => {
  const options = ["-enc_time_base", "1/600", "-fps_mode", "passthrough", "-video_track_timescale", "600", "-bf", "0"];
  const odd = await generate("one-gap", "30", 20, ["-vf", "settb=1/600,setpts='20*N+if(gte(N,10),20,0)'", ...options]);
  expect(await mediaHelper("frame", odd, {at: "0.35", output: file("gap.png")})).toMatchObject({
    at: {unit: "tick", count: "180"}, moved: true, frameTiming: {varying: false, oddGaps: 1}});
  const late = await generate("late", "30", 20, ["-output_ts_offset", "3", ...options]);
  expect(await cli(late, "00:00:00", "first.png")).toEqual({code: 0, output:
    "Frame at 3 s on the file's own clock (count 1800 of 1/600 s; asked 00:00:00) at 64×48. The frame timing is not proven, so there is no frame number. Decode passed.\n"});
}, processTestTimeout);

// Stand-in reports exercise the refusal paths through real filesystem staging.
async function reports(rows: string[], {base = "1/600", start = "0", stamp = "20 1/600", packets = ["0", "20", "40"]} = {}) {
  const input = file("report.mp4");
  await writeFile(input, "fixture");
  const calls = vi.spyOn(media, "runMediaTool").mockImplementation(async (tool, args) => {
    if (args.some(s => s.includes(":packet=pts"))) return [
      ...rows.map(fields => "frame|" + fields), ...packets.map(pts => "packet|pts=" + pts),
      `stream|r_frame_rate=30/1|avg_frame_rate=24/1|time_base=${base}|nb_read_frames=${rows.length}`,
    ].join("\n");
    if (args.includes("jpeg_pipe")) return tool === "ffprobe" ? JSON.stringify({
      streams: [{codec_name: "mjpeg", width: 64, height: 48, nb_read_frames: "1"}]}) : "";
    if (args.includes("-stats_enc_pre:v")) { await writeFile(args.at(-1)!, "staged"); return stamp; }
    if (args.includes("-count_frames")) return JSON.stringify({
      streams: [{r_frame_rate: "30/1", avg_frame_rate: "24/1"}]});
    if (tool === "ffprobe") return JSON.stringify({format: {format_name: "mov", duration: "20", start_time: start},
      streams: [{codec_type: "video", index: 0, codec_name: "h264", width: 64, height: 48}]});
    throw new Error("Unexpected media call");
  });
  return {input, calls};
}

it("discards a staged image when the encoder names a neighbouring picture", async () => {
  const {input} = await reports(["pts=0", "pts=20", "pts=40"], {stamp: "40 1/600\n"});
  const before = await readdir(dir);
  await expect(mediaHelper("frame", input, {at: "0.04", output: file("wrong.jpg")})).rejects.toMatchObject({
    code: "DECODE_FAILED", message: "The cut picture's time differs from the chosen frame."});
  expect(await readdir(dir)).toEqual(before);
});

it.each([
  [["duration=10"], "1/600", "A picture frame has no time stamp"],
  [["pts=20", "pts=20"], "1/600", "Two picture frames share one time stamp"],
  [["pts=-1"], "1/600", "No picture frame has a time at or after file zero"],
  [[], "1/600", "No picture frame has a time at or after file zero"],
  [["pts=20"], "N/A", "no readable time unit"],
] as const)("refuses an unusable decoded frame list %j at %s", async (rows, base, reason) => {
  const {input} = await reports([...rows], {base});
  await expect(mediaHelper("frame", input, {at: "0", output: file("invalid.jpg")})).rejects.toMatchObject({
    code: "DECODE_FAILED", message: expect.stringContaining(reason)});
});

it("seeks from the held frame relative to format start and enforces its exclusive end", async () => {
  const {input, calls} = await reports(["pts=-1", "pts=-1", "pts=6000|duration=0|pkt_duration=1800"],
    {start: "3.123456", stamp: "50 1/5\n"});
  const get = (at: string) => mediaHelper("frame", input, {at, output: file("held.jpg"), force: true});
  await expect(get("12.999")).resolves.toMatchObject({moved: true, at: {count: "6000", seconds: "10"}});
  const encode = calls.mock.calls.find(([, args]) => args.includes("-copyts"))![1];
  expect(encode[encode.indexOf("-ss") + 1]).toBe("5.876544");
  expect(encode).not.toContain("-start_at_zero");
  await expect(get("10")).resolves.toMatchObject({moved: false});
  await expect(get("13")).rejects.toMatchObject({code: "INVALID_INPUT"});
});

it("keeps large ticks distinct and ends an undated last picture after one tick", async () => {
  const {input} = await reports(["pts=9007199254740992", "pts=9007199254740993"], {
    base: "1/1000", stamp: "9007199254740993 1/1000"});
  const get = (at: string) => mediaHelper("frame", input, {at, output: file("large.jpg")});
  const ms = 9007199254740993n;
  const elapsed = (t: bigint) => `${t / 3600000n}:${String(t / 60000n % 60n).padStart(2, "0")}:${String(t / 1000n % 60n).padStart(2, "0")}.${String(t % 1000n).padStart(3, "0")}`;
  await expect(get(elapsed(ms + 1n))).rejects.toMatchObject({code: "INVALID_INPUT"});
  await expect(get(elapsed(ms))).resolves.toMatchObject({moved: false, at: {count: String(ms)}});
});

it.each([true, false])("passes the rate refusal through JSON when varying is %s", async varying => {
  const packets = Array.from({length: 16}, (_, i) => String(i < 8 ? i * 20 : 160 + (i - 8) * (varying ? 25 : 20)));
  const {input} = await reports(packets.map(pts => "pts=" + pts), {packets});
  const why = varying ? "This clip's frame rate varies" : "This clip's frame timing is not proven";
  for (const [at, rate] of [["30f"], ["00:00:00;01"], ["0", "30"], ["0", "from-media"], ["0", "invalid"]] as const) {
    const result = await cli(input, at, "refused.jpg", [...(rate ? ["--timecode-rate", rate] : []), "--json"]);
    expect(result.code).toBe(4);
    expect(JSON.parse(result.output).error).toMatchObject({code: "INVALID_RATE",
      message: why + (rate ? ", so it has no one rate. Leave out --timecode-rate and give --at in seconds."
        : ", so it has no frame numbers or timecode. Give --at in seconds."),
      details: {reason: rate ? "no-one-rate" : "no-frame-numbers", frameTiming: {varying}}});
  }
  for (const command of ["slice", "proxy", "verify"] as const) {
    await expect(mediaHelper(command, input, {})).rejects.toMatchObject({code: "INVALID_RATE",
      message: `This clip has no one proven frame rate (its two stated rates differ). ${command} needs one.`});
  }
});

it("accepts elapsed analysis stamps and rejects malformed still times", () => {
  expect(parseStillTime("100:01:02.34")).toEqual({form: "ms", ms: 360062340n});
  for (const text of ["1:02:03", "01:60:00", "00:00:00.1234", "-1", "1.0\n"]) {
    expect(() => parseStillTime(text)).toThrow("Accepted --at forms");
  }
});

it("propagates a failed scan before choosing a timing grid", async () => {
  const {input, calls} = await reports([]);
  const header = calls.getMockImplementation()!;
  calls.mockImplementation(async (tool, args, options) => {
    if (args.includes("-count_frames")) throw new ContractError("DECODE_FAILED", "ffprobe timed out.");
    return header(tool, args, options);
  });
  await expect(mediaHelper("frame", input, {at: "30f", output: file("timeout.jpg")})).rejects.toMatchObject({
    code: "DECODE_FAILED", message: "ffprobe timed out.", details: {frameTiming: {varying: null, unread: "scan limit"}}});
  expect(calls.mock.calls.some(([tool]) => tool === "ffmpeg")).toBe(false);
});
