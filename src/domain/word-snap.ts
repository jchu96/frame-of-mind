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

export function describeSnapEvidence(evidence: SnapEvidence) {
  const {text, wordState, wordClaim, precisionMs, wordPass} = evidence;
  const pass = wordPass === null ? `word ${wordState}` : `word pass ${wordPass}${wordState === "ineligible" ? " ineligible for placement" : ""}`;
  const radius = wordClaim ? ` · source ${wordClaim.unit} ${wordClaim.at}, author ±${wordClaim.precisionMs} ms, tool ±${precisionMs} ms` : "";
  return `${text} · ${pass}${radius}`;
}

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
export function compareWord(result: SnapResult, edge: Edge, soundMs: number | undefined, context?: WordContext): SnapResult & { evidence: SnapEvidence } {
  const chain = context?.owner?.chain ?? [];
  const unused = () => ({ ...result, evidence: soundEvidence(result,
    chain.some(p => p.edge === edge && p.basis === "word") ? "ineligible" : "absent") });
  if (!context || context.width === undefined || !chain.length) return unused();

  const { clock, claims, width } = context;
  const latest = claims[edge];
  const mate = claims[edge === "start" ? "end" : "start"].at;
  const scale = 1000n * BigInt(clock.grid.rate.den);
  const divisor = BigInt(clock.grid.rate.num);
  const limit = BigInt(width) * divisor;
  const end = clock.observedEnd;
  const word = chain.findLast(p => {
    if (p.edge !== edge || p.basis !== "word" || p.by.engine !== (edge === "start" ? "twelvelabs" : "editor")) return false;
    const count = BigInt(p.at);
    const offset = (count - BigInt(latest.at)) * scale;
    return count >= clock.from && (end === undefined || count <= end) &&
      (edge === "start" ? p.at < mate : p.at > mate) && offset >= -limit && offset <= limit;
  });
  if (!word) return unused();

  if (result.status === "snapped" && soundMs !== undefined) {
    const delta = BigInt(soundMs) * divisor - BigInt(word.at) * scale;
    const [lower, upper] = edge === "start" ? [-150n, 150n] as const : [-120n, 80n] as const;
    if (delta >= lower * divisor && delta <= upper * divisor) {
      const precisionMs = Math.max(result.target.precisionMs, word.precisionMs, edge === "start" ? 100 : 150);
      return { ...result, target: { ...result.target, precisionMs }, evidence: {
        basis: "sound-and-word", text: "sound agrees with word", wordState: "agrees", precisionMs, wordPass: word.pass,
      }};
    }
  }

  if (latest.pass !== word.pass || latest.basis !== "word" || latest.at !== word.at ||
      latest.precisionMs !== word.precisionMs || latest.by.engine !== word.by.engine || latest.by.model !== word.by.model) {
    return { ...result, evidence: { ...soundEvidence(result, "ineligible"), wordPass: word.pass } };
  }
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
