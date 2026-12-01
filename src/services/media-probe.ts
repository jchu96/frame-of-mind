import { recordingTracks } from "./audio-range.js";
import { compactTimingRows, readPacketTiming, wholeTick } from "./packet-timing.js";
import { classifyFrameTiming, parseFrameTick, type FrameTiming } from "../domain/frame-timing.js";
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

const timingError = "Variable frame rate or unverifiable frame timing is not supported by --timecode-rate from-media; declare an exact sequence rate instead.";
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
  const { rate } = measureTiming(raw);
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
export function measurePacketGrid(raw: string) {
  let stream: Record<string, string> | undefined;
  const packets: {pts: number; duration: number}[] = [];
  for (const {section, fields} of compactTimingRows(raw)) {
    if (section === "stream") stream = fields;
    if (section !== "packet") continue;
    const pts = wholeTick(fields.pts), duration = wholeTick(fields.duration);
    if (pts === undefined || !Number.isSafeInteger(pts) || duration === undefined || !Number.isSafeInteger(duration)
      || duration <= 0 || !/^[K_]+$/.test(fields.flags ?? "")) return;
    packets.push({pts, duration});
  }
  if (packets.length < 2 || stream?.nb_frames !== String(packets.length)) return;
  packets.sort((a, b) => a.pts - b.pts);
  const grid = measureTiming({streams: [stream], frames: packets});
  return {...grid, frameTiming: classifyFrameTiming(packets.map(packet => packet.pts), parseFrameTick(stream.time_base))};
}
function readTiming(path: string, selector: string, signal?: AbortSignal, seconds = 0, timeoutMs = timingScanTimeoutMs(seconds), includePackets = false) {
  return runMediaTool("ffprobe", [...localVideoInput(), ...timingArguments(selector, includePackets), path], {signal, timeoutMs});
}
export function measureTiming(raw: unknown, independentRate?: FrameRate, requireCount = false) {
  const data = raw as { streams?: Array<{ r_frame_rate?: unknown; avg_frame_rate?: unknown; time_base?: unknown; nb_frames?: unknown; nb_read_frames?: unknown }>; frames?: Array<{ pts?: unknown; duration?: unknown; pkt_duration?: unknown }> } | null;
  const stream = data?.streams?.[0];
  const parse = (value: unknown) => {
    if (typeof value !== "string" || !/^[1-9]\d*\/[1-9]\d*$/.test(value)) throw new ContractError("INVALID_RATE", "Media frame rate is missing or invalid; declare an exact rate.");
    const [num, den] = value.split("/").map(Number);
    return rationalRate(num!, den!);
  };
  const rate = parse(stream?.r_frame_rate); const average = parse(stream?.avg_frame_rate);
  if (rate.num !== average.num || rate.den !== average.den) throw new ContractError("INVALID_RATE", "Variable frame rate is not supported by --timecode-rate from-media.");
  // Summary rates can agree even when one frame is delayed. Verify every
  // presentation boundary and duration in integer stream ticks, from file zero.
  // Quantized/absent timestamps cannot establish exact CFR and are refused.
  const timeBase = parse(stream?.time_base);
  const frames = data?.frames;
  if (!Array.isArray(frames) || !frames.length) throw new ContractError("INVALID_RATE", timingError);
  if (frames.length === 1 && (!independentRate || !sameRate(rate, independentRate))) {
    throw new ContractError("INVALID_RATE", "One-frame timing requires an independently specified matching rate.");
  }
  if (requireCount && stream?.nb_read_frames !== String(frames.length)) throw new ContractError("INVALID_RATE", timingError);
  if (stream?.nb_frames !== undefined && stream.nb_frames !== "N/A"
    && String(frames.length) !== stream.nb_frames) throw new ContractError("INVALID_RATE", timingError);
  const tick = BigInt(timeBase.num) * BigInt(rate.num);
  const period = BigInt(timeBase.den) * BigInt(rate.den);
  for (const [index, frame] of frames.entries()) {
    const pts = frame?.pts;
    const duration = frame?.duration ?? frame?.pkt_duration;
    if (typeof pts !== "number" || !Number.isSafeInteger(pts)
      || typeof duration !== "number" || !Number.isSafeInteger(duration)
      || BigInt(pts) * tick !== BigInt(index) * period
      || BigInt(duration) * tick !== period) throw new ContractError("INVALID_RATE", timingError);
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
  format: z.object({ format_name: z.string(), duration: z.string().optional(), tags }),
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
    "stream=index,codec_type,codec_name,codec_tag_string,width,height,channels,sample_rate,pix_fmt,r_frame_rate,avg_frame_rate,time_base,id,nb_frames,field_order:stream_disposition=attached_pic:stream_tags=timecode:format=duration,format_name:format_tags=timecode",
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

export async function inspectVideo(input: Recording, declaration?: {rate?: FrameRate; dropFrame?: boolean}, signal?: AbortSignal, timeoutMs?: number, includePackets = false): Promise<VideoInfo> {
  const { format, video, audio, labels } = await videoHeader(input, signal);
  const read = () => readTiming(input.path, String(video.index), signal, Number(format.duration), timeoutMs, includePackets);
  const scan = includePackets ? await readPacketTiming(read, signal) : undefined;
  if (scan?.error) throw new ContractError(faultCode(scan.error), scan.error.message, {frameTiming: scan.frameTiming});
  let timing: ReturnType<typeof measureTiming>;
  try { timing = measureTiming(scan ? scan.data : JSON.parse(await read()), declaration?.rate, true); }
  catch (error) {
    if (scan && error instanceof ContractError && error.code === "INVALID_RATE") {
      const {frameTiming} = scan;
      if (frameTiming.varying || (frameTiming.varying === false && frameTiming.oddGaps > 0)) throw new FrameGridError(frameTiming);
      throw new ContractError(error.code, error.message, {...error.details, frameTiming});
    }
    throw error;
  }
  const {rate, count} = timing;
  if (declaration?.rate && !sameRate(rate, declaration.rate)) throw new ContractError("INVALID_RATE", "Declared rate differs from measured video rate.");
  const fileStartLabel = readStartLabel(labels, rate, declaration?.dropFrame);
  const dropFrame = declaration?.dropFrame ?? fileStartLabel?.dropFrame ?? (isDropRate(rate) ? undefined : false);
  if (dropFrame && !isDropRate(rate)) throw new ContractError("INVALID_RATE", "Drop-frame mode requires 30000/1001 or 60000/1001.");
  await input.check();
  return { frameTiming: scan?.frameTiming, formatName: format.format_name, duration: exactTime("source", count, rate), rate, dropFrame, fileStartLabel,
    width: video.width, height: video.height, codec: video.codec_name, pixelFormat: video.pix_fmt,
    videoIndex: video.index, audio, approximateSeconds: Number(format.duration) };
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
