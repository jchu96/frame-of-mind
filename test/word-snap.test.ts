import { expect, test, vi } from "vitest";
import type { Candidate } from "../src/domain/candidates.js";
import { measurementSearch, proposalEdges } from "../src/domain/proposal-edges.js";
import { RangeClock } from "../src/domain/range-clock.js";
import { decimalMs, proposeRecords, snapSettings, summarizeSnaps, type Boundaries, type Edge, type SnapResult } from "../src/domain/snap.js";
import { compareWord } from "../src/domain/word-snap.js";
import { validateCliDocument } from "./helpers/cli-schema.js";

const clock = RangeClock.resolve({ unit: "samples", rate: { num: 48000, den: 1 }, length: 960000n }, {});
type Pass = Candidate["chain"][number];
function word(edge: Edge, at: number, precisionMs = 400, engine = edge === "start" ? "twelvelabs" : "premiere"): Pass {
  return { pass: 1, edge, at, precisionMs, by: { engine, model: engine === "premiere" ? "1.0" : null }, basis: "word" };
}
function row(chain: Pass[], start = 48000, end = 288000): Candidate {
  return { id: "remark", start, end, precisionMs: {start: 1000, end: 1000}, basis: {start: "model", end: "model"},
    proposedBy: {engine: "finder", model: null}, label: "", reason: "", chain };
}
function sound(ms: number, noisy = false): SnapResult {
  return { status: "snapped", target: { clock: "source", seconds: decimalMs(ms), origin: "audio-envelope",
    gridMs: 10, precisionMs: noisy ? 300 : 50 }, shiftMs: 0, gapMs: 500, alternativesMs: [], noisy };
}
function context(owner: Candidate, width = 400) {
  return { owner, clock, claims: proposalEdges(owner, clock), width };
}
const miss: SnapResult = { status: "no-boundary", alternativesMs: [] };

function guidedSearch(edge: Edge, chain: Pass[], points: number[], noisy = false, acousticRadius: 50 | 200 = 50) {
  const owner = row(chain, 1400 * 48, 5600 * 48);
  const first = proposalEdges(owner, clock, "sound-search");
  const claims = proposalEdges(owner, clock);
  const windows = [{start:measurementSearch(first, "start", clock, 1500), end:measurementSearch(first, "end", clock, 1500)}];
  const edges: Boundaries = {start:[], end:[], precisionMs:acousticRadius};
  edges[edge] = points.map(ms => ({
    ms, oppositeMs: ms + (edge === "start" ? 200 : -200), gapMs:500, gapLowerBound:false,
    coreStartMs:ms, coreEndMs:ms + 200,
    sound:{noisy, floorDbfs:-90},
  }));
  const filters = vi.spyOn(edges[edge], "filter");
  const record = proposeRecords([{start:first.start.at / 48,end:first.end.at / 48}], edges, "source", snapSettings(), windows, {
    clock, items:[{proposal:owner,candidate:{proposalEdges:claims}}], searchClaims:[first],
  }).records[0]![edge];
  return { record, scans:filters.mock.calls.length };
}

test.each([
  {edge:"start" as const, at:1090, ms:1150, p:80, acoustic:50 as const, noisy:false, radius:100},
  {edge:"end" as const, at:5910, ms:5850, p:80, acoustic:50 as const, noisy:false, radius:150},
  {edge:"start" as const, at:1090, ms:1150, p:240, acoustic:200 as const, noisy:false, radius:240},
  {edge:"end" as const, at:5910, ms:5850, p:80, acoustic:200 as const, noisy:false, radius:200},
  {edge:"start" as const, at:1090, ms:1150, p:80, acoustic:50 as const, noisy:true, radius:300},
  {edge:"end" as const, at:5910, ms:5850, p:420, acoustic:50 as const, noisy:true, radius:420},
])("word-guided-second-search measures a missed $edge at $ms with radius $radius", ({edge,at,ms,p,acoustic,noisy,radius}) => {
  expect(guidedSearch(edge, [], [ms], noisy, acoustic).record.status).toBe("no-boundary");
  const {record} = guidedSearch(edge, [word(edge, at * 48, p)], [ms], noisy, acoustic);
  expect(record).toMatchObject({status:"snapped", noisy, shiftMs:ms - at,
    target:{seconds:decimalMs(ms),precisionMs:radius}, evidence:{
      basis:"sound-and-word",text:"sound agrees with word",wordState:"agrees",wordPass:1,precisionMs:radius,
    }});
});

test.each([{ms:920,p:200}, {ms:1180,p:80}])("word-guided-second-search keeps the word alone for $ms with radius $p", ({ms,p}) => {
  const {record} = guidedSearch("start", [word("start", 1090 * 48, p)], [ms]);
  expect(record).toMatchObject({status:"no-boundary", evidence:{basis:"word-alone",text:"word alone, no sound boundary",
    wordClaim:{samples:String(1090 * 48),precisionMs:p},precisionMs:Math.max(130,p)}});
  expect(record).not.toHaveProperty("target");
});

test("word-guided-second-search skips clean hits and ineligible or superseded words", () => {
  const pass = word("start", 1090 * 48, 160);
  for (const [chain, points] of [
    [[pass], [1040,1230]],
    [[{...pass,by:{engine:"premiere",model:null}}], [1150]],
    [[pass,{...pass,pass:2,basis:"shot" as const,at:1120 * 48,precisionMs:100}], [950]],
  ] as [Pass[], number[]][]) {
    const control = guidedSearch("start", chain.filter(p => p.basis !== "word"), points);
    const withWord = guidedSearch("start", chain, points);
    expect(withWord.scans).toBe(control.scans);
    const {evidence:controlEvidence, ...acoustic} = control.record;
    const {evidence, ...actual} = withWord.record;
    expect(actual).toEqual(acoustic);
    expect(evidence?.basis).toBe(acoustic.status === "snapped" ? "sound-and-word" : "none");
    expect(controlEvidence?.wordState).toBe("absent");
  }
});

test("word-guided-second-search rolls back a recovered end that crosses a clean neighbor", () => {
  const rows = [row([word("end",5910 * 48,80)],48000,5600 * 48), row([],5920 * 48,10000 * 48)];
  const first = rows.map(r => proposalEdges(r, clock, "sound-search"));
  const windows = first.map(c => ({start:measurementSearch(c,"start",clock,1500), end:measurementSearch(c,"end",clock,1500)}));
  const items = rows.map(proposal => ({proposal, candidate:{proposalEdges:proposalEdges(proposal,clock)}}));
  const point = {gapMs:500,gapLowerBound:false,sound:{noisy:false,floorDbfs:-90}};
  const edges: Boundaries = {precisionMs:50,
    start:[{...point,ms:5920,oppositeMs:6200,coreStartMs:5920,coreEndMs:6200}],
    end:[{...point,ms:5960,oppositeMs:5760}]};
  const ranges = first.map(c => ({start:c.start.at / 48, end:c.end.at / 48}));
  const control = proposeRecords(ranges,edges,"source",snapSettings(),windows);
  const {records} = proposeRecords(ranges,edges,"source",snapSettings(),windows,{clock,items,searchClaims:first});
  expect(records[0]!.end).toMatchObject({status:"ambiguous",alternativesMs:[5960]});
  const {evidence,...neighbor} = records[1]!.start;
  expect(neighbor).toEqual(control.records[1]!.start);
  expect(evidence?.basis).toBe("sound-alone");
});

test.each(["start", "end"] as const)("signed-word-window compares both inclusive %s limits to one sample beyond", edge => {
  const left = (edge === "start" ? -150 : -120) * 48;
  const right = (edge === "start" ? 150 : 80) * 48;
  for (const [delta, status] of [[left-1,"word-preferred"], [left,"snapped"], [right,"snapped"], [right+1,"word-preferred"]] as const) {
    const owner = row([word(edge, 3000 * 48 - delta)]);
    const result = compareWord(sound(3000, true), edge, 3000, context(owner));
    expect(result.status).toBe(status);
    expect(result.evidence?.wordState).toBe(status === "snapped" ? "agrees" : "disagrees");
  }
});

test("signed-word-window carries the wider of the noisy radius and the word radius", () => {
  for (const p of [90, 460]) {
    const c = context(row([word("start", 48000, p)]));
    const radius = Math.max(p, 300);
    expect(compareWord(sound(1000, true), "start", 1000, c)).toMatchObject({
      status: "snapped", noisy: true, target: { precisionMs: radius }, evidence: { basis: "sound-and-word", precisionMs: radius },
    });
  }
});

test("clean-sound-word-changes-nothing searches from the preceding nonword pass on each edge", () => {
  const shot = {...word("start", 50000, 600), basis:"shot" as const};
  const first = word("start", 51500, 120);
  const last = word("end", 288500, 150);
  const owner = row([shot, {...first,pass:2}, {...last,pass:3}]);
  const control = proposalEdges(row([shot]), clock);
  expect(proposalEdges(owner, clock, "sound-search")).toEqual(control);
  expect(proposalEdges(owner, clock)).toMatchObject({start:{at:51500,pass:2},end:{at:288500,pass:3}});
});

test("no-usable-pass excludes forbidden authors and edges from agreement and filling", () => {
  for (const [edge, engine] of [["start","premiere"], ["end","editor"], ["end","twelvelabs"], ["start","transcribe"],
    ["end","frame-of-mind"], ["end","unknown"]] as const) {
    const c = context(row([word(edge, 144000, 90, engine)]));
    for (const ms of [3000, 3200]) {
      const acoustic = sound(ms);
      const {evidence, ...legacy} = compareWord(acoustic, edge, ms, c);
      expect(legacy).toEqual(acoustic);
      expect(evidence).toMatchObject({ basis: "sound-alone", wordState: "ineligible", precisionMs: 50, wordPass: null });
    }
    expect(compareWord(miss, edge, undefined, c).evidence).toMatchObject({basis:"none", wordState:"ineligible", precisionMs:null});
  }
  const c = context(row([]));
  c.owner.basis.end = "word";
  expect(compareWord(miss, "end", undefined, c).evidence).toMatchObject({basis:"none", wordState:"absent"});
  expect(compareWord(sound(3000), "start", 3000).evidence?.text).toBe("sound alone");
});

test("word-fill-and-disagree keeps native precision and separates estimates from measurements", () => {
  const c = context(row([word("end", 144000, 120)]), 120);
  const fill = compareWord(miss, "end", undefined, c);
  const reject = compareWord(sound(3110, true), "end", 3110, c);
  for (const [result, text] of [[fill, "word alone, no sound boundary"], [reject, "word alone, sound disagrees"]] as const) {
    expect(result.evidence).toMatchObject({basis:"word-alone", text, precisionMs:150, wordPass:1,
      wordClaim:{unit:"sample", samples:"144000", precisionMs:120, pass:1}});
    for (const key of ["target", "exactTime", "gapMs", "frameReference", "shiftMs"]) expect(result).not.toHaveProperty(key);
  }
  expect(fill.status).toBe("no-boundary");
  expect(reject).toMatchObject({status:"word-preferred", alternativesMs:[3110]});
  expect(summarizeSnaps({settings:snapSettings(), records:[{start:fill,end:reject}]})).toEqual({
    total:2, counts:{snapped:0, ambiguous:0, unavailable:0, "no-boundary":1, "word-preferred":1, soundAlone:0, agreed:0, wordAlone:2},
  });
  const start = compareWord(miss, "start", undefined, context(row([word("start",48000,80)])));
  expect(start.evidence?.precisionMs).toBe(130);
});

test("latest-claim-and-old-bundle allows older agreement and preserves the latest fallback", () => {
  const first = word("end", 144000, 420);
  const c = context(row([first, {...first, pass:2, basis:"shot", at:145000, precisionMs:180}]), 180);
  expect(compareWord(sound(3040), "end", 3040, c)).toMatchObject({target:{precisionMs:50},
    evidence:{basis:"sound-and-word", wordPass:1}});
  for (const acoustic of [miss, {status:"ambiguous", alternativesMs:[3040]}, {status:"unavailable"}] as const) {
    const result = compareWord(acoustic as SnapResult, "end", undefined, c);
    expect(result.status).toBe(acoustic.status);
    expect(result.evidence).toMatchObject({basis:"none", wordState:"ineligible", precisionMs:null});
    expect(result.evidence).not.toHaveProperty("wordClaim");
  }
  expect(c.claims.end).toMatchObject({basis:"shot", pass:2, precisionMs:180});
  expect(compareWord(miss, "end", undefined, {...c,width:undefined}).evidence?.basis).toBe("none");
  expect(compareWord(sound(3040), "end", 3040, {...c,width:5}).evidence?.basis).toBe("sound-alone");
});

test("signed-word-window scans past a word outside the latest search radius", () => {
  const older = word("end", 2990 * 48, 700);
  const newer = {...word("end", 3160 * 48, 300), pass:2};
  const latest = {...newer, basis:"shot" as const, pass:3, at:3000 * 48, precisionMs:120};
  const c = context(row([older,newer,latest], 48000, 3000 * 48), 120);
  expect(compareWord(sound(3000), "end", 3000, c).evidence).toMatchObject({
    basis:"sound-and-word", wordPass:1, precisionMs:50,
  });
});

test("latest-claim-and-old-bundle respects member ownership, mate, cut and mixed-position overlap", () => {
  const first = row([word("end", 96000, 200)], 48000, 96000);
  const second = row([word("start", 98400, 400)], 98400, 192000);
  const rows = [first, second];
  const windows = rows.map(() => ({start:{width:500,minMs:0,maxMs:5000}, end:{width:500,minMs:0,maxMs:5000}}));
  const point = {gapMs:500, gapLowerBound:false, sound:{noisy:true, floorDbfs:-90, speechAboveFloorDb:40}};
  const edges: Boundaries = {precisionMs:50, start:[{...point, ms:1880, oppositeMs:2300, coreStartMs:1880, coreEndMs:2300}],
    end:[{...point, ms:1860, oppositeMs:1400}]};
  const items = rows.map(proposal => ({proposal, candidate:{proposalEdges:proposalEdges(proposal,clock)}}));
  const ranges = [{start:1000,end:2000},{start:2050,end:4000}];
  const result = proposeRecords(ranges, edges, "source", snapSettings(), windows, {clock,items});
  expect(result.records[0]!.end.status).toBe("word-preferred");
  // A 170 ms disagreement at the second start also restores its claim.
  expect(result.records[1]!.start.status).toBe("word-preferred");
  second.chain = [];
  items[1]!.candidate.proposalEdges = proposalEdges(second, clock);
  const mixed = proposeRecords(ranges, edges, "source", snapSettings(), windows, {clock,items});
  expect(mixed.records[1]!.start).toMatchObject({status:"ambiguous", alternativesMs:[1880]});

  // The same conflict with a clean neighbor withdraws the conflicting word placement.
  edges.start[0]!.sound = {noisy:false, floorDbfs:-90, speechAboveFloorDb:80};
  const clean = proposeRecords(ranges, edges, "source", snapSettings(), windows, {clock,items});
  expect(clean.records[1]!.start).toMatchObject({status:"snapped",target:{seconds:"1.880",precisionMs:50}});
  expect(clean.records[0]!.end).toMatchObject({status:"snapped",target:{seconds:"1.860"},evidence:{wordState:"ineligible"}});

  const merged = {...items[0]!, proposalMembers:[first, row([])]};
  const own = proposeRecords([ranges[0]!], undefined, "source", snapSettings(), windows, {clock,items:[merged]});
  expect(own.records[0]!.end.evidence?.wordState).toBe("absent");
  const c = context(first);
  const cut = RangeClock.resolve(clock.grid, {to:"1.9"});
  expect(compareWord(miss, "end", undefined, {...c,clock:cut}).evidence?.wordState).toBe("ineligible");
  expect(compareWord(miss, "end", undefined, {...c,claims:{...c.claims,start:c.claims.end}}).evidence?.wordState).toBe("ineligible");
});

test("snap-evidence-round-trip accepts a legacy CLI result and a new agreed radius", () => {
  const request = {clock:"source", edge:"end", at:"3"};
  for (const result of [sound(3000), compareWord(sound(3000, true), "end", 3000, context(row([word("end",144000,427)])))]) {
    const output = {schemaVersion:1, snapSettings:snapSettings(), request, result};
    expect(validateCliDocument("snap", JSON.stringify(output))).toEqual(output);
  }
});
