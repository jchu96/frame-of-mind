import { modelProposalSpan, type Candidate } from "../domain/candidates.js";
import type { RangeClock } from "../domain/range-clock.js";
import type { IndexedMoment } from "../domain/types.js";
import { boundIndex } from "../domain/source-bound.js";
import { secondsToTimestamp, timestampToSeconds } from "../lib/time.js";

/** Row windows have already passed their native-count bounds check. Only
 * model moments need to be placed on the source grid here. */
export function windowOutsideRecording(moment: Pick<IndexedMoment, "start" | "end">, clock: RangeClock | undefined, duration?: number) {
  return (duration !== undefined && timestampToSeconds(moment.start) >= duration)
    || (clock !== undefined && modelProposalSpan(clock, moment) === undefined);
}

export function latestPosition(row: Candidate, edge: "start" | "end") {
  return row.chain.findLast(pass => pass.edge === edge)?.at ?? row[edge];
}

/** The grader consumes a whole-second window relative to the sent bytes. The
 * original source counts and the pass that supplied them stay on the proposal. */
export function proposalWindow(row: Candidate, clock: RangeClock, legacy?: IndexedMoment): IndexedMoment | undefined {
  const first = BigInt(latestPosition(row, "start"));
  const last = BigInt(latestPosition(row, "end"));
  const end = clock.observedEnd;
  if (last <= clock.from || (end !== undefined && first >= end)) return;
  if (legacy && !row.chain.length) {
    // Original whole seconds can straddle native grid boundaries. Reuse the
    // released window only when it describes this validated proposal.
    const span = modelProposalSpan(clock, legacy);
    if (span && boundIndex(span.start) === first && boundIndex(span.endExclusive) === last) return {...legacy};
  }
  const {num, den} = clock.grid.rate;
  const startCount = first <= clock.from ? 0n : first - clock.from;
  const endCount = (end !== undefined && end < last ? end : last) - clock.from;
  const startSeconds = Number(startCount * BigInt(den) / BigInt(num));
  const endSeconds = Number((endCount * BigInt(den) + BigInt(num - 1)) / BigInt(num));
  return {start:secondsToTimestamp(startSeconds), end:secondsToTimestamp(endSeconds),
    kind:"Candidate", summary:"External proposal", importance:"medium"};
}

/** The search index describes a block. Each outer member supplies one margin. */
export function placementWindow(row: Candidate, clock: RangeClock, members?: readonly Candidate[],
  sentSpan?:readonly [string,string], mediaOrigin=clock.from) {
  if (row.chain.length || row.basis.start !== "search-hit" || row.basis.end !== "search-hit") return;
  const first = members?.[0] ?? row, last = members?.at(-1) ?? row;
  const lower = Math.max(Number(clock.from),Number(sentSpan?.[0] ?? clock.from), row.start - (first.end - first.start));
  const upper = Math.min(Number(clock.observedEnd ?? BigInt(Number.MAX_SAFE_INTEGER)),Number(sentSpan?.[1] ?? Number.MAX_SAFE_INTEGER), row.end + (last.end - last.start));
  if (upper <= lower) return;
  const {num, den} = clock.grid.rate;
  const sourceClock = `Use integer source ${clock.grid.unit}. At second zero of the supplied file the source count is ${mediaOrigin}. The rate is ${num}/${den} counts per second. The allowed counts are ${lower} through ${upper}.`;
  const instruction = sourceClock+" Return placement with start < end, or null when the window contains no matching moment.";
  return {lower,upper,start:clock.elapsed(BigInt(lower)-mediaOrigin),end:clock.elapsed(BigInt(upper)-mediaOrigin),sourceClock,instruction};
}

export type PlacementWindow = NonNullable<ReturnType<typeof placementWindow>>;
