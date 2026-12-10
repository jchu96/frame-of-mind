import { recordingTracks } from "./audio-range.js";
import { readPacketTiming } from "./packet-timing.js";
import { parseFrameTick, type FrameTiming } from "../domain/frame-timing.js";
import { ContractError, FrameGridError, faultCode, noVideoStream } from "../domain/contract-error.js";
import { resolve } from "node:path";
import { sameRate } from "../domain/media-clock.js";
import { z } from "zod";
import { exactTime, fromTimecode, isDropRate, parseTimecodeRate, rationalRate, type ExactTime, type FrameRate, type TimecodeSpec } from "exact-time";
import { localRecording, localVideoInput, mediaWorkTimeoutMs, runMediaTool, type Recording } from "./media-tools.js";

async function checkForAudioOnly(input: Recording, signal?: AbortSignal) {
  const tracks = await recordingTracks(input, signal).catch(() => undefined);
  if (tracks?.audio && !tracks.video) throw noVideoStream();
}

export async function probeFrameRate(
  path: string, choice: "from-media" | "from-media:df" | "from-media:ndf" = "from-media",
  read = async () => {
    const file = resolve(path);
    return readTiming(file, "v:0", undefined, await approximateSeconds(file));
  },
): Promise<TimecodeSpec> {
  let raw: unknown;
  try { raw = JSON.parse(await read()); }
  catch (error) {
    const input = await localRecording(path).catch(() => undefined);
    if (input) await checkForAudioOnly(input);
    const code = faultCode(error);
    throw new ContractError(code === "COMMAND_FAILED" ? "INVALID_RATE" : code, "--timecode-rate from-media requires ffprobe and a complete readable video timing scan within its time limit and 32 MiB; declare an exact rate instead.");
  }
  if (Array.isArray((raw as {streams?: unknown[]})?.streams) && !(raw as {streams: unknown[]}).streams.length) {
    const input = await localRecording(path).catch(() => undefined);
    if (input) await checkForAudioOnly(input);
  }
  const { rate } = measureTiming(raw, undefined, false, "from-media");
  const suffix = choice.slice("from-media".length);
  return { ...parseTimecodeRate(`${rate.num}/${rate.den}${suffix}`), rateOrigin: "media" };
}

/**
 * The timing scan decodes every frame, so a fixed limit cuts off a long
 * recording on a busy machine. Allow 60 s plus half a second per second of
 * recording: about twenty times what a one-hour 1080p file needed under load.
 */
export function timingScanTimeoutMs(seconds: number) {
  return 60_000 + (Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) * 500 : 0);
}
async function approximateSeconds(path: string) {
  try {
    const json = await runMediaTool("ffprobe", [...localVideoInput(), "-show_entries", "format=duration", "-of", "json", path]);
    return Number((JSON.parse(json) as { format?: { duration?: unknown } }).format?.duration);
  } catch { return 0; }
}
export function timingArguments(selector: string, includePackets = false) {
  const entries = "stream=r_frame_rate,avg_frame_rate,time_base,nb_frames,nb_read_frames:frame=pts,duration,pkt_duration";
  return ["-select_streams", selector, "-count_frames", "-show_entries", includePackets ? entries + ":packet=pts" : entries,
    "-of", includePackets ? "compact" : "json"];
}
function readTiming(path: string, selector: string, signal?: AbortSignal, seconds = 0, timeoutMs = timingScanTimeoutMs(seconds), includePackets = false) {
  return runMediaTool("ffprobe", [...localVideoInput(), ...timingArguments(selector, includePackets), path], {signal, timeoutMs});
}
export function measureTiming(raw: unknown, independentRate?: FrameRate, requireCount = false, command?: string) {
  function refuse(reason: "its two stated rates differ" | "its frames are not evenly timed from zero" | "its frame count does not match"): never {
    if (command === "from-media") {
      throw new ContractError("INVALID_RATE", reason === "its two stated rates differ"
        ? "Variable frame rate is not supported by --timecode-rate from-media."
        : "Variable frame rate or unverifiable frame timing is not supported by --timecode-rate from-media; declare an exact sequence rate instead.");
    }
    throw new ContractError("INVALID_RATE", `This clip has no one proven frame rate (${reason}).` + (command ? ` ${command} needs one.` : ""));
  }
  const data = raw as { streams?: Array<{ r_frame_rate?: unknown; avg_frame_rate?: unknown; time_base?: unknown; nb_frames?: unknown; nb_read_frames?: unknown }>; frames?: Array<{ pts?: unknown; duration?: unknown; pkt_duration?: unknown }> } | null;
  const stream = data?.streams?.[0];
  const parse = (value: unknown) => {
    if (typeof value !== "string" || !/^[1-9]\d*\/[1-9]\d*$/.test(value)) throw new ContractError("INVALID_RATE", "Media frame rate is missing or invalid; declare an exact rate.");
    const [num, den] = value.split("/").map(Number);
    return rationalRate(num!, den!);
  };
  const rate = parse(stream?.r_frame_rate); const average = parse(stream?.avg_frame_rate);
  if (!sameRate(rate, average)) refuse("its two stated rates differ");
  // Summary rates can agree even when one frame is delayed. Verify every
  // presentation boundary and duration in integer stream ticks, from file zero.
  // Quantized/absent timestamps cannot establish exact CFR and are refused.
  const timeBase = parse(stream?.time_base);
  const frames = data?.frames;
  if (!Array.isArray(frames) || !frames.length) refuse("its frames are not evenly timed from zero");
  if (frames.length === 1 && (!independentRate || !sameRate(rate, independentRate))) {
    throw new ContractError("INVALID_RATE", "One-frame timing requires an independently specified matching rate.");
  }
  if (requireCount && stream?.nb_read_frames !== String(frames.length)) refuse("its frame count does not match");
  if (stream?.nb_frames !== undefined && stream.nb_frames !== "N/A"
    && String(frames.length) !== stream.nb_frames) refuse("its frame count does not match");
  const tick = BigInt(timeBase.num) * BigInt(rate.num);
  const period = BigInt(timeBase.den) * BigInt(rate.den);
  for (const [index, frame] of frames.entries()) {
    const pts = frame?.pts;
    const duration = frame?.duration ?? frame?.pkt_duration;
    if (typeof pts !== "number" || !Number.isSafeInteger(pts)
      || typeof duration !== "number" || !Number.isSafeInteger(duration)
      || BigInt(pts) * tick !== BigInt(index) * period
      || BigInt(duration) * tick !== period) refuse("its frames are not evenly timed from zero");
  }
  return { rate, count: String(frames.length) };
}

export { sameRate } from "../domain/media-clock.js";

const tags = z.record(z.string(), z.string()).optional();
const streamsSchema = z.object({
  streams: z.array(z.object({
    index: z.number().int().nonnegative(), codec_type: z.string(), codec_name: z.string().optional(),
    codec_tag_string: z.string().optional(), width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(), channels: z.number().int().positive().optional(),
    r_frame_rate: z.string().optional(), avg_frame_rate: z.string().optional(), time_base: z.string().optional(),
    id: z.string().optional(), nb_frames: z.string().optional(), field_order: z.string().optional(), sample_rate: z.string().optional(), pix_fmt: z.string().optional(), tags, disposition: z.object({ attached_pic: z.number() }).optional(),
  })),
  format: z.object({ format_name: z.string(), duration: z.string().optional(), start_time: z.string().optional(), tags }),
});

type StartLabel = { value: ExactTime<"source">; dropFrame: boolean };
export function readStartLabel(values: string[], rate: FrameRate, statedMode?: boolean): StartLabel | undefined {
  const unique = [...new Set(values)];
  if (unique.length > 1) throw new ContractError("INVALID_TIMECODE", "Conflicting file start timecode labels.");
  const label = unique[0];
  if (label === undefined) return undefined;
  const dropFrame = statedMode ?? label.includes(";");
  return { value: fromTimecode("source", label, rate, dropFrame), dropFrame };
}
function tagValues(metadata: Record<string,string> | undefined) {
  return Object.entries(metadata ?? {}).filter(([key]) => key.toLowerCase() === "timecode").map(([,value]) => value);
}

export interface VideoInfo {
  formatName: string;
  duration: ExactTime<"source">;
  rate: FrameRate;
  dropFrame?: boolean;
  fileStartLabel?: StartLabel;
  width: number;
  height: number;
  codec: string;
  pixelFormat?: string;
  videoIndex: number;
  audio: {index: number; codec_name?: string; channels?: number}[];
  approximateSeconds: number;
  frameTiming?: FrameTiming;
}

export async function videoHeader(input: Recording, signal?: AbortSignal) {
  await input.check();
  const json = await runMediaTool("ffprobe", [...localVideoInput(), "-show_entries",
    "stream=index,codec_type,codec_name,codec_tag_string,width,height,channels,sample_rate,pix_fmt,r_frame_rate,avg_frame_rate,time_base,id,nb_frames,field_order:stream_disposition=attached_pic:stream_tags=timecode:format=duration,format_name,start_time:format_tags=timecode",
    "-of", "json", input.path], {signal}).catch(async error => {
    if (faultCode(error) === "DECODE_FAILED") await checkForAudioOnly(input, signal);
    throw error;
  });
  const {streams, format} = streamsSchema.parse(JSON.parse(json));
  const videos = streams.filter(s => s.codec_type === "video" && !s.disposition?.attached_pic);
  const video = videos[0];
  if (!video && streams.some(s => s.codec_type === "audio")) throw noVideoStream();
  if (!video?.width || !video.height || !video.codec_name) throw new ContractError("DECODE_FAILED", "Missing primary video dimensions or codec.");
  const audio = streams.filter(s => s.codec_type === "audio");
  if (audio.some(s => !s.channels || !s.codec_name)) throw new ContractError("DECODE_FAILED", "Missing audio codec or channel count.");
  const tracks = streams.filter(s => s.codec_tag_string === "tmcd");
  if (tracks.length && videos.length !== 1) throw new ContractError("INVALID_RATE", "Ambiguous association between video and timecode tracks.");
  const labels = [format, video, ...tracks].flatMap(s => tagValues(s.tags));
  await input.check();
  return { format, video: { ...video, width: video.width, height: video.height, codec_name: video.codec_name }, audio, labels };
}

export async function probeStartLabel(input: Recording, rate: FrameRate) {
  const { labels, video } = await videoHeader(input);
  if (!labels.length) return undefined;
  if (!video.r_frame_rate || !sameRate(parseTimecodeRate(video.r_frame_rate + ":ndf").rate, rate)) {
    throw new ContractError("INVALID_RATE", "Video rate differs from the media reference rate.");
  }
  return readStartLabel(labels, rate);
}

type Declaration = {rate?: FrameRate; dropFrame?: boolean};
export function mediaDeclaration(declared?: string): Declaration | undefined {
  return declared === undefined || declared === "from-media" ? undefined
    : declared === "from-media:df" || declared === "from-media:ndf" ? {dropFrame: declared === "from-media:df"}
    : parseTimecodeRate(declared);
}

type Header = Awaited<ReturnType<typeof videoHeader>>;
export async function inspectVideo(input: Recording, declaration?: Declaration, signal?: AbortSignal, timeoutMs?: number, includePackets = false, command?: string): Promise<VideoInfo> {
  const header = await videoHeader(input, signal);
  const {format, video} = header;
  const read = () => readTiming(input.path, String(video.index), signal, Number(format.duration), timeoutMs, includePackets);
  const scan = includePackets ? await readPacketTiming(read, signal) : undefined;
  if (scan?.error) throw new ContractError(faultCode(scan.error), scan.error.message, {frameTiming: scan.frameTiming});
  let timing: ReturnType<typeof measureTiming>;
  try { timing = measureTiming(scan ? scan.data : JSON.parse(await read()), declaration?.rate, true, command); }
  catch (error) {
    if (scan && error instanceof ContractError && error.code === "INVALID_RATE") {
      const {frameTiming} = scan;
      if (frameTiming.varying || (frameTiming.varying === false && frameTiming.oddGaps > 0)) throw new FrameGridError(frameTiming);
      throw new ContractError(error.code, error.message, {...error.details, frameTiming});
    }
    throw error;
  }
  return steadyInfo(input, header, timing, declaration, scan?.frameTiming);
}

async function steadyInfo(input: Recording, {format, video, audio, labels}: Header, {rate, count}: ReturnType<typeof measureTiming>,
  declaration?: Declaration, frameTiming?: FrameTiming): Promise<VideoInfo> {
  if (declaration?.rate && !sameRate(rate, declaration.rate)) throw new ContractError("INVALID_RATE", "Declared rate differs from measured video rate.");
  const fileStartLabel = readStartLabel(labels, rate, declaration?.dropFrame);
  const dropFrame = declaration?.dropFrame ?? fileStartLabel?.dropFrame ?? (isDropRate(rate) ? undefined : false);
  if (dropFrame && !isDropRate(rate)) throw new ContractError("INVALID_RATE", "Drop-frame mode requires 30000/1001 or 60000/1001.");
  await input.check();
  return { frameTiming, formatName: format.format_name, duration: exactTime("source", count, rate), rate, dropFrame, fileStartLabel,
    width: video.width, height: video.height, codec: video.codec_name, pixelFormat: video.pix_fmt,
    videoIndex: video.index, audio, approximateSeconds: Number(format.duration) };
}

export async function inspectStill(input: Recording, declared?: string, signal?: AbortSignal) {
  const header = await videoHeader(input, signal);
  const scan = await readPacketTiming(() => readTiming(input.path, String(header.video.index), signal,
    Number(header.format.duration), undefined, true), signal);
  if (scan.error) throw new ContractError(faultCode(scan.error), scan.error.message, {frameTiming: scan.frameTiming});
  // A single picture can need an independent rate. Defer a bad declaration's
  // diagnostic until we know whether frame numbers exist on this recording.
  let declaration: Declaration | undefined, declarationError: unknown;
  try { declaration = mediaDeclaration(declared); } catch (error) { declarationError = error; }
  let timing: ReturnType<typeof measureTiming>;
  try { timing = measureTiming(scan.data, declaration?.rate, true); }
  catch (error) {
    if (faultCode(error) !== "INVALID_RATE") throw error;
    return {varying: {header, frames: scan.data.frames, frameTiming: scan.frameTiming,
      tick: parseFrameTick(scan.data.streams[0]?.time_base), startTime: header.format.start_time}} as const;
  }
  if (declarationError) throw declarationError;
  return {steady: await steadyInfo(input, header, timing, declaration)} as const;
}

export async function decodeVideo(input: Recording, info: VideoInfo, signal?: AbortSignal, timeoutMs = mediaWorkTimeoutMs(info.approximateSeconds)) {
  await input.check();
  try {
    await runMediaTool("ffmpeg", [...localVideoInput(info.formatName), "-i", input.path, "-map", `0:${info.videoIndex}`,
      ...info.audio.flatMap(s => ["-map", `0:${s.index}`]), "-f", "null", "-"],
      {signal, timeoutMs});
  } catch (cause) {
    if (faultCode(cause) !== "COMMAND_FAILED" && faultCode(cause) !== "DECODE_FAILED") throw cause;
    throw new DecodeError(cause instanceof Error ? cause.message : "Full media decode failed.", {cause});
  }
  await input.check();
}

export class DecodeError extends Error {}
