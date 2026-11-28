import type { Candidate } from "./candidates.js";
import type { ProposalEdges } from "./proposal-edges.js";
import type { RangeClock } from "./range-clock.js";
import type { Edge, SnapResult } from "./snap.js";
import type { SnapEvidence } from "./times.js";

export type WordContext = {
  owner?: Candidate;
  claims: ProposalEdges;
  clock: RangeClock;
  width?: number;
};

function soundEvidence(result: SnapResult, wordState: "absent" | "ineligible"): SnapEvidence {
  if (result.status === "snapped") return {
    basis: "sound-alone", text: result.noisy ? "sound alone, noisy" : "sound alone",
    precisionMs: result.target.precisionMs, wordPass: null, wordState,
  };
  return {
    basis: "none", text: result.status === "ambiguous" || result.status === "unavailable"
      ? result.status : "no sound boundary, no usable word",
    precisionMs: null, wordPass: null, wordState,
  };
}

/** soundMs is the selected envelope bin on the original file, before formatting or frame projection. */
export function compareWord(result: SnapResult, edge: Edge, soundMs: number | undefined, context?: WordContext): SnapResult {
  const chain = context?.owner?.chain ?? [];
  const word = chain.findLast(p => p.edge === edge && p.basis === "word" &&
    p.by.engine === (edge === "start" ? "twelvelabs" : "editor"));
  const unused = (): SnapResult => ({ ...result, evidence: soundEvidence(result,
    chain.some(p => p.edge === edge && p.basis === "word") ? "ineligible" : "absent") });
  if (!word || !context || context.width === undefined) return unused();

  const { clock, claims, width } = context;
  const latest = claims[edge];
  const count = BigInt(word.at);
  const mate = claims[edge === "start" ? "end" : "start"].at;
  const scale = 1000n * BigInt(clock.grid.rate.den);
  const divisor = BigInt(clock.grid.rate.num);
  const offset = (count - BigInt(latest.at)) * scale;
  const limit = BigInt(width) * divisor;
  if (count < clock.from || (clock.observedEnd !== undefined && count > clock.observedEnd) ||
      (edge === "start" ? word.at >= mate : word.at <= mate) || offset < -limit || offset > limit) return unused();

  if (result.status === "snapped" && soundMs !== undefined) {
    const delta = BigInt(soundMs) * divisor - count * scale;
    const [lower, upper] = edge === "start" ? [-150n, 150n] as const : [-120n, 80n] as const;
    if (delta >= lower * divisor && delta <= upper * divisor) {
      const precisionMs = Math.max(result.target.precisionMs, word.precisionMs, edge === "start" ? 100 : 150);
      return { ...result, target: { ...result.target, precisionMs }, evidence: {
        basis: "sound-and-word", text: "sound agrees with word", wordState: "agrees", precisionMs, wordPass: word.pass,
      }};
    }
  }

  if (latest.pass !== word.pass || latest.basis !== "word" || latest.at !== word.at ||
      latest.precisionMs !== word.precisionMs || latest.by.engine !== word.by.engine || latest.by.model !== word.by.model) return unused();
  const evidence: SnapEvidence = {
    basis: "word-alone", wordClaim: latest, wordPass: word.pass,
    precisionMs: Math.max(word.precisionMs, edge === "start" ? 130 : 150),
    wordState: result.status === "snapped" ? "disagrees" : "sound-missing",
    text: result.status === "snapped" ? "word alone, sound disagrees" :
      result.status === "ambiguous" || result.status === "unavailable" ? result.status : "word alone, no sound boundary",
  };
  if (result.status !== "snapped" || soundMs === undefined) return { ...result, evidence };
  const { target, shiftMs, gapMs, gapLowerBound, ...acoustics } = result;
  return { ...acoustics, status: "word-preferred", evidence, alternativesMs: [...result.alternativesMs, soundMs].sort((a,b) => a-b) };
}
