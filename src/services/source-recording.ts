import { rationalRate } from "exact-time";
import { isRanged, enforceRangeLimit } from "../lib/range-policy.js";
export { isRanged, maxRangeSeconds } from "../lib/range-policy.js";
import { ContractError, faultCode, noVideoStream } from "../domain/contract-error.js";
import { RangeClock, rangeUsage, type RangeRequest } from "../domain/range-clock.js";
import { containerVideoClock } from "./container-clock.js";
import { audioGrid, recordingTracks, runRecordingTool, UnverifiedAudioGrid, withAudioRange } from "./audio-range.js";
import { localRecording } from "./media-tools.js";
import { readPacketTiming } from "./packet-timing.js";
import type { FrameTiming } from "../domain/frame-timing.js";
import { measureTiming, timingArguments } from "./media-probe.js";
import { decodeBudget } from "./range-scan.js";
import { withVideoRange } from "./video-range.js";
import { withRecordingProgress } from "./recording-progress.js";

export interface SourceOptions extends RangeRequest {
  timecodeRate?: string;
  signal?: AbortSignal;
  onSourceResolved?: (clock: RangeClock) => void;
  tellProgress?: (line: string) => void;
}
export async function withSourceRecording<T>(path: string, options: SourceOptions, needs: "audio" | "analysis" | "video",
  tell: (line: string) => void, consume: (file: string, clock: RangeClock, hasAudio?: boolean, picture?: {width?:number;height?:number}) => Promise<T>) {
  const source = await localRecording(path);
  const {signal, tellProgress = tell} = options;
  const ranged = isRanged(options);
  const beforeCut = (clock: RangeClock) => {
    options.onSourceResolved?.(clock);
    enforceRangeLimit(clock);
  };
  const reportHeader = () => tell(`Cutting source [${options.from ?? "0"},${options.to ?? "EOF"}): seek — reading stream headers`);
  let headerTimer: ReturnType<typeof setInterval> | undefined;
  if (ranged) {
    reportHeader();
    headerTimer = setInterval(reportHeader, 30_000);
    headerTimer.unref();
  }
  let tracks: Awaited<ReturnType<typeof recordingTracks>>;
  try {
    tracks = await recordingTracks(source, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (!["DECODE_FAILED", "INVALID_RATE", "CAPABILITY_MISSING"].includes(faultCode(error))) throw error;
    if (ranged) return rangeUsage("Range requires a locally verifiable cut.");
    if (needs !== "audio") {
      const clock = await containerVideoClock(source);
      if (clock) {
        options.onSourceResolved?.(clock);
        return consume(path, clock);
      }
    }
    throw error;
  } finally {
    clearInterval(headerTimer);
  }
  if (needs === "audio" && !tracks.audio) throw new ContractError("DECODE_FAILED", "The recording has no audio track.");
  if (!tracks.video && (needs === "video" || !tracks.audio)) {
    const native = !ranged && !tracks.audio && await containerVideoClock(source);
    if (native) {
      options.onSourceResolved?.(native);
      return consume(path, native, Boolean(tracks.audio));
    }
    if (tracks.audio) throw noVideoStream();
    throw new ContractError("INVALID_INPUT", "The recording has no usable media stream.");
  }
  if (!tracks.video && options.timecodeRate?.startsWith("from-media") && needs === "analysis") throw noVideoStream();
  const mode = options.timecodeRate === "from-media:df" ? true : options.timecodeRate === "from-media:ndf" ? false : undefined;
  if (ranged) {
    if (needs === "audio" && options.timecodeRate !== undefined && mode === undefined) return rangeUsage("Invalid range bound.");
    return tracks.video ? withVideoRange(path, options, mode, tell, signal, (file, s) => consume(file, s.clock, Boolean(tracks.audio),s.info), s => beforeCut(s.clock))
      : withAudioRange(path, options, tell, signal, consume, beforeCut);
  }
  let clock: RangeClock;
  if (tracks.video) {
    if (needs === "audio" && tracks.audio?.start_pts === 0) {
      const grid = await audioGrid(source, tracks.audio, tracks.seconds, signal, tellProgress).catch(error => {
        signal?.throwIfAborted();
        const code = faultCode(error);
        if (error instanceof UnverifiedAudioGrid || code === "DECODE_FAILED" || code === "CAPABILITY_MISSING") return;
        // faultCode also maps unknown exceptions to COMMAND_FAILED. Only accept a tool failure here.
        if (code === "COMMAND_FAILED" && error instanceof Error) {
          if ("code" in error && error.code === "COMMAND_FAILED") return;
          if (error.message === "ffmpeg output exceeded its scan limit." || error.message === "ffmpeg timed out.") return;
        }
        throw error;
      });
      if (grid) {
        signal?.throwIfAborted();
        return consumeChecked(RangeClock.resolve({...grid, frameTiming: {varying: null, frames: null, unread: "unavailable"}}, {}));
      }
    }
    let frameTicks: number[] = [];
    let frameTiming: FrameTiming = {varying: null, frames: null, unread: "unavailable"};
    try {
      const decode = () => runRecordingTool(source, "ffprobe",
        [...timingArguments(String(tracks.video!.index), true), "fd:"], {signal, timeoutMs:decodeBudget(tracks.seconds)});
      const scan = await readPacketTiming(() => needs === "video" ? decode()
        : withRecordingProgress(tellProgress, "picture", source.identity.size, decode), signal);
      frameTiming = scan.frameTiming;
      if (scan.error) throw scan.error;
      frameTicks = (scan.data?.frames ?? []).map(frame => frame.pts)
        .filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
        .sort((a, b) => a - b);
      const {rate, count} = measureTiming(scan.data, undefined, true);
      clock = RangeClock.resolve({unit:"frames", rate, length:BigInt(count)}, {});
    }
    catch (error) {
      signal?.throwIfAborted();
      if (!["USAGE", "INVALID_RATE", "INVALID_TIMECODE", "DECODE_FAILED", "COMMAND_FAILED"].includes(faultCode(error))) throw error;
      const timeBase = /^(\d+)\/(\d+)$/.exec(tracks.video.time_base ?? "");
      if (!timeBase) {
        const native = await containerVideoClock(source);
        if (!native) throw error;
        native.grid.frameTiming = frameTiming;
        options.onSourceResolved?.(native);
        return consume(path, native, Boolean(tracks.audio));
      }
      const tick = rationalRate(Number(timeBase[1]), Number(timeBase[2]));
      const length = tracks.video.duration_ts;
      const varying = tracks.video.r_frame_rate && tracks.video.avg_frame_rate && tracks.video.r_frame_rate !== tracks.video.avg_frame_rate;
      const end = Number.isSafeInteger(length) && length! > 0 ? BigInt(length!) : undefined;
      const native = end === undefined && !frameTicks.length ? await containerVideoClock(source) : undefined;
      clock = native ?? RangeClock.wholeTicks(tick, end, varying ? "uneven" : "unproven", frameTicks);
    }
    clock.grid.frameTiming = frameTiming;
  } else {
    clock = RangeClock.resolve(await audioGrid(source, tracks.audio!, tracks.seconds, signal, tellProgress), {});
  }
  return consumeChecked(clock);

  async function consumeChecked(resolved: RangeClock) {
    await source.check();
    options.onSourceResolved?.(resolved);
    return consume(path, resolved, Boolean(tracks.audio), tracks.video);
  }
}
