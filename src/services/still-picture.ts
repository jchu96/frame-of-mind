import { ContractError } from "../domain/contract-error.js";
import { formatSeconds } from "../domain/range-clock.js";
import { decodeBudget } from "./range-scan.js";
import type { inspectStill } from "./media-probe.js";
import { localVideoInput, runMediaTool, type Recording } from "./media-tools.js";

type TickVideo = NonNullable<Awaited<ReturnType<typeof inspectStill>>["varying"]>;

function choosePicture({frames, tick}: TickVideo, ms: bigint) {
  if (!tick) throw new ContractError("DECODE_FAILED", "The picture stream has no readable time unit.");
  const pictures: {pts: bigint; frame: TickVideo["frames"][number]}[] = [];
  for (const frame of frames) {
    if (frame.pts === undefined) throw new ContractError("DECODE_FAILED", "A picture frame has no time stamp, so frame cannot place a still on this clip.");
    const pts = BigInt(frame.pts);
    if (pts >= 0n) pictures.push({pts, frame});
  }
  if (!pictures.length) throw new ContractError("DECODE_FAILED", "No picture frame has a time at or after file zero.");
  pictures.sort((a, b) => a.pts < b.pts ? -1 : a.pts > b.pts ? 1 : 0);
  if (pictures.some((picture, i) => picture.pts === pictures[i - 1]?.pts)) {
    throw new ContractError("DECODE_FAILED", "Two picture frames share one time stamp, so frame cannot place a still on this clip.");
  }
  const last = pictures[pictures.length - 1]!;
  const duration = [last.frame.duration, last.frame.packetDuration].map(value => BigInt(value ?? 0)).find(n => n > 0n) ?? 1n;
  const instant = ms * BigInt(tick.den);
  const unit = BigInt(tick.num) * 1000n;
  if (instant >= (last.pts + duration) * unit) throw new ContractError("INVALID_INPUT", "Frame lies outside the decoded video.");

  let low = 0, high = pictures.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (pictures[mid]!.pts * unit <= instant) low = mid + 1;
    else high = mid;
  }
  const pts = pictures[Math.max(0, low - 1)]!.pts;
  return {pts, tick, moved: pts * unit !== instant};
}

function startMicroseconds(text?: string) {
  if (text === undefined || text === "N/A") return 0n;
  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) throw new ContractError("DECODE_FAILED", "The recording has an unreadable start time.");
  const us = BigInt(match[2]!) * 1000000n + BigInt((match[3] ?? "").padEnd(6, "0"));
  return match[1] === "-" ? -us : us;
}

export async function cutTickPicture(input: Recording, info: TickVideo, ms: bigint, outputArgs: string[], signal?: AbortSignal) {
  const {pts, tick, moved} = choosePicture(info, ms);
  const n = pts * BigInt(tick.num), d = BigInt(tick.den);
  const relativeUs = n * 1000000n / d - startMicroseconds(info.startTime);
  const seekUs = relativeUs > 1000000n ? relativeUs - 1000000n : 0n;
  const seek = `${seekUs / 1000000n}.${String(seekUs % 1000000n).padStart(6, "0")}`;
  const base = `${tick.num}/${tick.den}`;
  await input.check();
  const encoded = await runMediaTool("ffmpeg", ["-y", ...localVideoInput(info.header.format.format_name),
    "-copyts", "-ss", seek, "-noautorotate", "-i", input.path, "-map", `0:${info.header.video.index}`,
    "-vf", `settb=${base},select='eq(pts\\,${pts})'`, "-frames:v", "1", "-fps_mode", "passthrough", "-enc_time_base", base,
    "-stats_enc_pre:v", "pipe:1", "-stats_enc_pre_fmt:v", "{ptsi} {tbi}", ...outputArgs],
    {signal, timeoutMs: decodeBudget(Number(relativeUs - seekUs) / 1000000 + 2)});
  const stamp = /^(-?\d+) (\d+)\/(\d+)(?:\r?\n)?$/.exec(encoded);
  if (!stamp || BigInt(stamp[2]!) <= 0n || BigInt(stamp[3]!) <= 0n ||
      BigInt(stamp[1]!) * BigInt(stamp[2]!) * d !== n * BigInt(stamp[3]!)) {
    throw new ContractError("DECODE_FAILED", "The cut picture's time differs from the chosen frame.");
  }
  return {at: {clock: "source", unit: "tick", count: String(pts), tick, seconds: formatSeconds({n, d})}, moved};
}
