import { OptionError } from "./contract-error.js";
import { exactSeconds, fromMilliseconds } from "exact-time";
import type { RangeClock } from "./range-clock.js";
import type { Candidate } from "./candidates.js";
import { measurementSearch, type ProposalEdges } from "./proposal-edges.js";
import { boundMillis, sourceBound } from "./source-bound.js";
import { compareWord, soundEvidence } from "./word-snap.js";
import type { SnapEvidence } from "./times.js";
import type { FileClock } from "./clock.js";

export type Edge = "start" | "end";
export type SnapSettings = { method: "audio-envelope"; gapMs: number; windowMs: number };
export function snapSettings(gapMs = 250, windowMs = 1500): SnapSettings {
  for (const [name, value, min, max] of [["gap", gapMs, 80, 2000], ["window", windowMs, 250, 3000]] as const) {
    if (!Number.isInteger(value) || value < min || value > max) throw new OptionError(name === "gap" ? "invalid-snap-gap" : "invalid-snap-window", `--snap-${name}-ms must be an integer from ${min} to ${max}.`);
  }
  return { method: "audio-envelope", gapMs, windowMs };
}

export function decimalMs(ms: number): string {
  return exactSeconds(fromMilliseconds("source", String(ms)));
}

export type MeasuredTime = { clock: FileClock; seconds: string; gridMs: 10; precisionMs: number; origin: "audio-envelope" };
export function describeMeasurement(time: Pick<MeasuredTime, "gridMs" | "precisionMs">): string {
  return `measured on a ${time.gridMs} ms grid, accurate to about ±${time.precisionMs} ms`;
}

type SoundLevels = { floorDbfs: number; speechAboveFloorDb?: number; noisy: boolean };
// The clean-sound precision (50 or 200 ms) is claimed only on clean sound. Below this contrast a snap keeps
// its time but states 300 ms and noisy. No level line separates right edges from wrong ones under noise
// (measured on three synthetic benches), so the line sits above every noisy film and below every clean one.
export const NOISY_BELOW_DB = 60;

/** Each complete window contributes its mean square in linear full-scale units. */
export function speechLevels(powerSum: number, windows: number, floorDbfs: number): SoundLevels {
  if (windows < 1) return { floorDbfs, noisy: true };
  const speechAboveFloorDb = 10 * Math.log10(powerSum / windows) - floorDbfs;
  return { floorDbfs, speechAboveFloorDb, noisy: speechAboveFloorDb < NOISY_BELOW_DB };
}

export function describeSound({ floorDbfs, speechAboveFloorDb, noisy }: Partial<SoundLevels>): string {
  const parts = [];
  if (noisy) parts.push("noisy");
  if (floorDbfs !== undefined) parts.push(`floor ${floorDbfs.toFixed(1)} dBFS`);
  if (speechAboveFloorDb !== undefined) parts.push(`speech ${speechAboveFloorDb.toFixed(1)} dB above floor`);
  return parts.join(", ");
}

export type SnapResult = (
  | ({ status: "snapped"; target: MeasuredTime; shiftMs: number; gapMs: number; gapLowerBound?: true; alternativesMs: number[] } & Partial<SoundLevels>)
  | { status: "ambiguous" | "no-boundary"; alternativesMs: number[] }
  | ({ status: "word-preferred"; alternativesMs: number[] } & Partial<SoundLevels>)
  | { status: "unavailable" }) & { evidence?: SnapEvidence };
export type SnapRun = {
  settings: SnapSettings;
  records: Record<Edge, SnapResult>[];
  precisionMs?: 50 | 200;
  noisyEdges?: Record<Edge, ReadonlySet<number>>;
};

const SAMPLES = 80;
const WINDOW_MS = 10;
const BLOCK = 1000;
const FIND_DB = 10;
const EDGE_DB = 1.5;
// Rumble and hum can hide quiet speech. When they raise at least half of the local floors by this much, edges are
// found after a 300 Hz high-pass. Room tone and hiss differ by about 5 dB and keep the full band: the high-pass
// moves their edges outward. One choice per measurement, so no run or reported level mixes the two.
const LOW_SOUND_DB = 8;
// One 2-pole Butterworth high-pass section at 300 Hz for 8 kHz samples; the meter runs two in series.
const HIGH_PASS = (() => {
  const w = 2 * Math.PI * 300 / 8000, alpha = Math.sin(w) / Math.SQRT2, cos = Math.cos(w), a0 = 1 + alpha;
  return { b0: (1 + cos) / 2 / a0, b1: -(1 + cos) / a0, a1: -2 * cos / a0, a2: (1 - alpha) / a0 };
})();
const decibels = (squares: number) => Math.max(-96, 10 * Math.log10(squares / SAMPLES / 32768 ** 2));
export interface Envelope {
  sourceSampleRateHz?: number;
  startMs: number;
  blocks: Float32Array[];
  /** The same windows after a 300 Hz high-pass. */
  voiceBlocks?: Float32Array[];
  length: number;
}

/** A partial first or last window is never observed. Blocks avoid copying the meter as it grows. */
export class SpeechMeter {
  readonly envelope: Envelope;
  private skip: number;
  private lowByte: number | undefined;
  private samples = 0;
  private squares = 0;
  private voiceSquares = 0;
  private readonly delay = [0, 0, 0, 0];
  bytes = 0;

  constructor(firstSample: number) {
    const firstWindow = Math.max(0, Math.ceil(firstSample / SAMPLES));
    this.skip = firstWindow * SAMPLES - firstSample;
    this.envelope = { startMs: firstWindow * WINDOW_MS, blocks: [], voiceBlocks: [], length: 0 };
  }

  write(chunk: Uint8Array) {
    this.bytes += chunk.length;
    let i = 0;
    if (this.lowByte !== undefined && chunk.length) {
      this.sample(this.lowByte | (chunk[i++]! << 8));
      this.lowByte = undefined;
    }
    for (; i + 1 < chunk.length; i += 2) this.sample(chunk[i]! | (chunk[i + 1]! << 8));
    if (i < chunk.length) this.lowByte = chunk[i];
  }

  private sample(unsigned: number) {
    const sample = unsigned >= 32768 ? unsigned - 65536 : unsigned;
    const { b0, b1, a1, a2 } = HIGH_PASS;
    const { delay } = this;
    let voice = sample;
    for (let i = 0; i < 4; i += 2) {
      const input = voice;
      voice = b0 * input + delay[i]!;
      delay[i] = b1 * input - a1 * voice + delay[i + 1]!;
      delay[i + 1] = b0 * input - a2 * voice;
    }
    if (this.skip > 0) { this.skip--; return; }
    this.squares += sample * sample;
    this.voiceSquares += voice * voice;
    if (++this.samples !== SAMPLES) return;
    const { length } = this.envelope;
    for (const [blocks, squares] of [[this.envelope.blocks, this.squares], [this.envelope.voiceBlocks!, this.voiceSquares]] as const) {
      if (length % BLOCK === 0) blocks.push(new Float32Array(BLOCK));
      blocks[blocks.length - 1]![length % BLOCK] = decibels(squares);
    }
    // The filter settles within the first window. A slice can open mid-wave, and that step is not sound.
    const opening = this.envelope.voiceBlocks![0]!;
    if (length === 1) opening[0] = Math.min(opening[0]!, opening[1]!);
    this.envelope.length++;
    this.squares = this.voiceSquares = this.samples = 0;
  }

  finish(): Envelope | undefined {
    return this.lowByte === undefined ? this.envelope : undefined;
  }
}

type Boundary = { ms: number; oppositeMs: number; gapMs: number; gapLowerBound: boolean; sound: SoundLevels };
export type Boundaries = {
  start: (Boundary & { coreStartMs: number; coreEndMs: number })[];
  end: Boundary[];
  precisionMs: 50 | 200;
  /** Only when edges come from the high-pass: what the full band hears, so a quiet mark can require silence in both. */
  fullBandStart?: Boundaries["start"];
};

const levelAt = (blocks: Float32Array[], i: number) => blocks[Math.floor(i / BLOCK)]![i % BLOCK]!;

/** Sorted sliding neighborhood, [i - 1500, i + 1500), clipped at observed ends. */
function localFloors(blocks: Float32Array[], length: number): Float32Array {
  const level = (i: number) => levelAt(blocks, i);
  const sorted = new Float32Array(3000);
  let count = 0;
  function position(value: number) {
    let lo = 0, hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid]! < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const floors = new Float32Array(length);
  let left = 0, right = 0;
  for (let i = 0; i < length; i++) {
    if (left < i - 1500) {
      const at = position(level(left++));
      sorted.copyWithin(at, at + 1, count);
      count--;
    }
    while (right < Math.min(length, i + 1500)) {
      const value = level(right++);
      const at = position(value);
      sorted.copyWithin(at + 1, at, count);
      count++;
      sorted[at] = value;
    }
    floors[i] = sorted[Math.ceil(count * 0.2) - 1]!;
  }
  return floors;
}

export function classify(envelope: Envelope): Boundaries {
  const { length, blocks, voiceBlocks } = envelope;
  const floors = localFloors(blocks, length);
  const full = findRuns(envelope, blocks, floors);
  if (!voiceBlocks) return full;
  const voiceFloors = localFloors(voiceBlocks, length);
  const masked = floors.reduce((count, floor, i) => count + Number(floor - voiceFloors[i]! >= LOW_SOUND_DB), 0);
  if (!masked || masked * 2 < length) return full;
  return { ...findRuns(envelope, voiceBlocks, voiceFloors), fullBandStart: full.start };
}

function findRuns(envelope: Envelope, blocks: Float32Array[], floors: Float32Array): Boundaries {
  const { startMs, length } = envelope;
  const level = (i: number) => levelAt(blocks, i);
  const above = (i: number, db: number) => level(i) > floors[i]! + db;
  const ms = (i: number) => startMs + i * WINDOW_MS;
  const boundaries: Boundaries = { start: [], end: [], precisionMs: (envelope.sourceSampleRateHz ?? 0) >= 32000 ? 50 : 200 };
  let previousEnd = 0;
  let pendingEnd: Boundary | undefined;
  function finishPause(nextStart: number, atLimit: boolean) {
    if (pendingEnd) boundaries.end.push({ ...pendingEnd, gapMs: (nextStart - previousEnd) * WINDOW_MS, gapLowerBound: atLimit });
    pendingEnd = undefined;
  }
  let i = 0;
  while (i < length) {
    if (!above(i, FIND_DB)) { i++; continue; }
    const coreStart = i;
    let powerSum = 0;
    while (i < length && above(i, FIND_DB)) {
      powerSum += 10 ** (level(i) / 10);
      i++;
    }
    const coreLength = i - coreStart;

    let onset = coreStart;
    while (onset > previousEnd && above(onset - 1, EDGE_DB)) onset--;
    // A quiet shoulder can touch the next core, but cannot consume it.
    while (i < length && above(i, EDGE_DB) && !above(i, FIND_DB)) i++;
    finishPause(onset, false);
    if (coreLength >= 8) {
      boundaries.start.push({
        ms: ms(onset), oppositeMs: ms(i), coreStartMs: ms(coreStart), coreEndMs: ms(coreStart + coreLength),
        sound: speechLevels(powerSum, coreLength, floors[onset]!),
        gapMs: (onset - previousEnd) * WINDOW_MS, gapLowerBound: previousEnd === 0,
      });
      pendingEnd = { ms: ms(i), oppositeMs: ms(onset), gapMs: 0, gapLowerBound: false,
        sound: speechLevels(powerSum, coreLength, floors[i - 1]!) };
    }
    previousEnd = i;
  }
  finishPause(length, true);
  return boundaries;
}

export function selectEdge(edges: Boundaries | undefined, edge: Edge, atMs: number, clock: FileClock, settings: SnapSettings, otherEdgeMs?: number): SnapResult {
  if (!edges) return { status: "unavailable" };
  const eligible = edges[edge].filter(e => e.gapMs >= settings.gapMs && Math.abs(e.ms - atMs) <= settings.windowMs &&
    (otherEdgeMs === undefined || (edge === "start" ? e.ms < otherEdgeMs : e.ms > otherEdgeMs)));
  // Moving outward may only finish the classified group containing the request.
  // Groups include their onset and exclude their offset.
  const permitted = eligible.filter(e => edge === "start"
    ? e.ms >= atMs || atMs < e.oppositeMs
    : e.ms <= atMs || atMs >= e.oppositeMs);
  const chosen = edge === "start" ? permitted.at(-1) : permitted[0];
  if (!chosen) return { status: "no-boundary", alternativesMs: eligible.map(e => e.ms) };
  return {
    status: "snapped", target: { clock, seconds: decimalMs(chosen.ms), gridMs: WINDOW_MS, precisionMs: chosen.sound.noisy ? 300 : edges.precisionMs, origin: "audio-envelope" },
    ...chosen.sound,
    shiftMs: chosen.ms - atMs, gapMs: chosen.gapMs, ...(chosen.gapLowerBound ? { gapLowerBound: true } : {}),
    alternativesMs: eligible.filter(e => e !== chosen).map(e => e.ms),
  };
}

type Range = Record<Edge, number>;
type SearchWindow = NonNullable<ReturnType<typeof measurementSearch>>;
type WordItem = { proposal?: Candidate; proposalMembers?: Candidate[]; candidate: { proposalEdges?: ProposalEdges } };
type ExactRange = Record<Edge, bigint>;

function rollbackConflicts(records: Record<Edge, SnapResult>[], ranges: ExactRange[],
  soundPosition: (soundMs: number) => bigint, requests: Range[], beforeWords?: Record<Edge, SnapResult>[]) {
  const order = ranges.map((r, i) => ({ ...r, i })).sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0);
  function overlap(a: ExactRange, b: ExactRange) {
    const length = (a.end < b.end ? a.end : b.end) - (a.start > b.start ? a.start : b.start);
    return length > 0n ? length : 0n;
  }
  function position(i: number, edge: Edge) {
    const r = records[i]![edge];
    return r.status === "snapped" ? soundPosition(requests[i]![edge] + r.shiftMs) : ranges[i]![edge];
  }
  for (;;) {
    const conflicts = new Set<number>();
    const restore = new Set<number>();
    function conflict(...indices: number[]) {
      for (const i of indices) conflicts.add(i);
      if (beforeWords && indices.some(i => Object.values(beforeWords[i]!).some(s => s.status === "snapped" && !s.noisy))) {
        for (const i of indices) restore.add(i);
      }
    }
    const proposed = ranges.map((_, i) => ({ start: position(i, "start"), end: position(i, "end") }));
    for (const [index, current] of order.entries()) {
      const range = proposed[current.i]!;
      if (range.start >= range.end) conflict(current.i);
      const prev = order[index - 1];
      if (!prev) continue;
      const neighbor = proposed[prev.i]!;
      if (overlap(neighbor, range) > overlap(prev, current) || (prev.end <= current.start && neighbor.start >= range.end)) {
        conflict(prev.i, current.i);
      }
    }
    let changed = false;
    // A word placement can cross a clean mate or neighbor. Withdraw the placement
    // first and recheck the original acoustic positions before refusing other snaps.
    for (const i of restore) for (const edge of ["start", "end"] as const) {
      const placed = records[i]![edge].evidence;
      if (placed?.basis !== "word-alone") continue;
      const sound = beforeWords![i]![edge];
      records[i]![edge] = { ...sound, evidence: { ...soundEvidence(sound, "ineligible"), wordPass: placed.wordPass } };
      changed = true;
    }
    if (changed) continue;
    for (const i of conflicts) for (const edge of ["start", "end"] as const) {
      const result = records[i]![edge];
      const first = beforeWords?.[i]?.[edge];
      if (result.status !== "snapped" || (first?.status === "snapped" && !first.noisy)) continue;
      records[i]![edge] = { status: "ambiguous", alternativesMs: [...result.alternativesMs, requests[i]![edge] + result.shiftMs].sort((a, b) => a - b) };
      changed = true;
    }
    if (!changed) break;
  }
}

export function proposeRecords(ranges: Range[], edges: Boundaries | undefined, clock: FileClock, settings: SnapSettings,
  windows?: readonly Record<Edge, SearchWindow | undefined>[],
  words?: { clock: RangeClock; items: readonly WordItem[]; searchClaims?: readonly ProposalEdges[] }): SnapRun {
  function inWindow(edge: Edge, atMs: number, search: SearchWindow, mate?: number) {
    const within = edges && {...edges, [edge]:edges[edge].filter(e => e.ms >= search.minMs && e.ms <= search.maxMs)};
    return selectEdge(within, edge, atMs, clock, {...settings,windowMs:search.width}, mate);
  }
  function select(r: Range, i: number, edge: Edge): SnapResult {
    const mate = r[edge === "start" ? "end" : "start"];
    if (!windows) return selectEdge(edges, edge, r[edge], clock, settings, mate);
    const search = windows[i]?.[edge];
    if (!search) return {status:"unavailable"};
    return inWindow(edge, r[edge], search, mate);
  }
  const records = ranges.map((r,i) => ({
    start: select(r,i,"start"),
    end: select(r,i,"end"),
  }));
  rollbackConflicts(records, ranges.map(r => ({ start: BigInt(r.start), end: BigInt(r.end) })), BigInt, ranges);
  if (words) {
    const {clock} = words;
    const divisor = BigInt(clock.grid.rate.num);
    const scale = 1000n * BigInt(clock.grid.rate.den);
    // Each measured shift is relative to the request that found the boundary.
    const requests = ranges.map(range => ({...range}));
    const compare = (i: number, edge: Edge) => {
      const item = words.items[i]!;
      const owner = item.proposalMembers?.length
        ? (edge === "start" ? item.proposalMembers[0] : item.proposalMembers.at(-1)) : item.proposal;
      const result = records[i]![edge];
      const ms = result.status === "snapped" ? ranges[i]![edge] + result.shiftMs : undefined;
      const claims = item.candidate.proposalEdges!;
      return compareWord(result, edge, ms, {
        owner, claims, searchClaims: words.searchClaims?.[i], clock, width: windows?.[i]?.[edge]?.width,
        searchFromWord() {
          const search = measurementSearch(claims, edge, clock, settings.windowMs);
          if (!search) return;
          const center = boundMillis(sourceBound(clock, BigInt(claims[edge].at)), edge === "end");
          const found = inWindow(edge, center, search);
          if (found.status !== "snapped") return;
          requests[i]![edge] = center;
          return {ms:center + found.shiftMs, result:found};
        },
      });
    };
    const beforeWords = records.map(r => ({...r}));
    for (const [i, record] of records.entries()) {
      record.start = compare(i, "start");
      record.end = compare(i, "end");
    }
    // A restored native claim or a word-guided measurement can cross a mate or neighbor.
    // Use the exact claims here, including fractions of a millisecond at a touching cut.
    if (records.some((r,i) => (["start", "end"] as const).some(edge =>
      r[edge].evidence?.basis === "word-alone" ||
      (r[edge].status === "snapped" && beforeWords[i]![edge].status === "no-boundary")))) {
      const native = words.items.map(({candidate}) => {
        const claims = candidate.proposalEdges!;
        const index = (edge: Edge) => {
          const claim = claims[edge];
          return BigInt(claim.unit === "tick" ? claim.ticks : claim.unit === "sample" ? claim.samples : claim.frames);
        };
        return { start: index("start") * scale, end: index("end") * scale };
      });
      rollbackConflicts(records, native, ms => BigInt(ms) * divisor, requests, beforeWords);
    }
    for (const [i, record] of records.entries()) for (const edge of ["start", "end"] as const) {
      if (!record[edge].evidence) record[edge] = compare(i, edge);
    }
  }
  if (!edges) return { settings, records };
  // Alternatives (including rolled-back proposals) refer to classified edges by file time.
  const noisyTimes = (points: Boundary[]) => new Set(points.filter(p => p.sound.noisy).map(p => p.ms));
  return { settings, records, precisionMs: edges.precisionMs, noisyEdges: { start: noisyTimes(edges.start), end: noisyTimes(edges.end) } };
}

export function summarizeSnaps(run: SnapRun) {
  const counts = { snapped: 0, "no-boundary": 0, ambiguous: 0, unavailable: 0 };
  const shifts: number[] = [];
  let wordPreferred = 0, soundAlone = 0, agreed = 0, wordAlone = 0;
  let hasEvidence = false;
  let noisy = 0;
  for (const record of run.records) for (const result of [record.start, record.end]) {
    if (result.status === "word-preferred") wordPreferred++;
    else counts[result.status]++;
    if (result.evidence) {
      hasEvidence = true;
      if (result.evidence.basis === "sound-alone") soundAlone++;
      if (result.evidence.basis === "sound-and-word") agreed++;
      if (result.evidence.basis === "word-alone") wordAlone++;
    }
    if (result.status === "snapped") {
      shifts.push(result.shiftMs);
      if (result.noisy) noisy++;
    }
  }
  shifts.sort((a, b) => a - b);
  // Empirical 50th percentile (nearest rank) reports an observed shift even for an even sample.
  const mid = (shifts.length - 1) >>> 1;
  return { counts: { ...counts, ...(noisy ? { noisy } : {}),
    ...(hasEvidence && {soundAlone, agreed, wordAlone, "word-preferred": wordPreferred}) }, total: run.records.length * 2,
    ...(shifts.length ? { medianShiftMs: shifts[mid]! } : {}) };
}
