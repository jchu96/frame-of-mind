import { remoteId, type EvidenceKind, type SearchReceipt } from "../domain/engine-receipts.js";
import { readCandidates, type Candidate, type CandidateRecording } from "../domain/candidates.js";
import type { RangeClock } from "../domain/range-clock.js";
import { ContractError } from "../domain/contract-error.js";
import { MARENGO_MODEL } from "./library-resources.js";

const invalidSearchReply = () => new ContractError("PROVIDER_REFUSED","Invalid Twelve Labs search result.",{engine:"twelvelabs",phase:"propose",reason:"invalid-reply"});

type Decimal = {units:bigint; divisor:bigint};
type Hit = {row:Candidate;rank:number;first:Decimal;last:Decimal};
const zero = {units:0n,divisor:1n};
const compare = (a:Decimal,b:Decimal) => a.units*b.divisor-b.units*a.divisor;
const ceil = (n:bigint,d:bigint) => (n+d-1n)/d;
function decimal(value:unknown):Decimal {
  if (typeof value!=="string" || value.length>80) throw invalidSearchReply();
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) throw invalidSearchReply();
  const places = (match[2]?.length ?? 0)-Number(match[3] ?? 0);
  if (Math.abs(places)>100) throw invalidSearchReply();
  return {units:BigInt(match[1]+(match[2] ?? ""))*10n**BigInt(Math.max(0,-places)),divisor:10n**BigInt(Math.max(0,places))};
}
export function parseSearchPage(text:string) {
  try {
    // Project clip objects during parsing. Only the native numeric tokens for
    // start and end, the indexed video ID and rank cross this boundary.
    const page = JSON.parse(text,(key:string,value:unknown,ctx?:{source?:string})=>{
      if (key==="start" || key==="end") return typeof value==="number" ? ctx?.source : undefined;
      if (["","data","page_info","next_page_token","video_id","rank"].includes(key) || /^\d+$/.test(key)) return value;
      return undefined;
    });
    if (!Array.isArray(page?.data)) throw invalidSearchReply();
    const next:unknown=page.page_info?.next_page_token;
    if (next!=null && (typeof next!=="string" || next.length>4096)) throw invalidSearchReply();
    return {rows:page.data as unknown[],next:typeof next==="string" && next ? next : null};
  } catch { throw invalidSearchReply(); }
}
const evidenceOptions = {picture:"visual",sound:"audio",words:"transcription"};
export type IndexedSearchSource = {recording:CandidateRecording;from:bigint;end?:bigint;rate:{num:number;den:number}};
type Query = {indexId:string;queries:readonly string[];budget:number;evidence:EvidenceKind[];
  includeHit?:(entryId:string)=>Promise<boolean>;
  request:(path:string,init?:RequestInit)=>Promise<Response>};
type Group = {entryId:string;ordinal:number;hits:Hit[];best:number};

function project(clip:Record<string,unknown>,source:IndexedSearchSource,phrase:string,ordinal:number,result:number):Hit|undefined {
  if (typeof clip.rank!=="number" || !Number.isSafeInteger(clip.rank) || clip.rank<1) throw invalidSearchReply();
  const first=decimal(clip.start),last=decimal(clip.end);
  const difference=compare(last,first);
  if (compare(first,zero)<0n || difference<=0n) throw invalidSearchReply();
  const precision=Number(ceil(1000n*difference,first.divisor*last.divisor));
  const {num,den}=source.rate;
  const start=source.from+first.units*BigInt(num)/(first.divisor*BigInt(den));
  let end=source.from+ceil(last.units*BigInt(num),last.divisor*BigInt(den));
  if (source.end!==undefined && end>source.end) end=source.end;
  if (start>=end) return;
  const candidate={id:"hit-"+ordinal+"-"+result,start:Number(start),end:Number(end),precisionMs:{start:precision,end:precision},
    basis:{start:"search-hit",end:"search-hit"},label:"Search hit",reason:phrase+" (rank "+clip.rank+")",
    proposedBy:{engine:"twelvelabs",model:MARENGO_MODEL},searchPhrase:phrase,chain:[]};
  const [row]=readCandidates({schemaVersion:1,recording:source.recording,candidates:[candidate]},source.recording,"engine",source.end);
  // Include the sent span's offset when comparing hits from different entries of the same recording.
  const offset=(d:Decimal)=>({units:d.units*BigInt(num)+source.from*BigInt(den)*d.divisor,divisor:d.divisor*BigInt(num)});
  return {row:row!,rank:clip.rank,first:offset(first),last:offset(last)};
}

export class LibrarySearch {
  readonly receipt:SearchReceipt = {queries:[],omittedByLimit:0,windows:[]};
  readonly entryByCandidate=new Map<string,string>();
  readonly members = new Map<string,Candidate[]>();
  readonly groups:Group[]=[];
  candidates:Candidate[]=[];
  async propose(args:Query & {entryId:string;clock:RangeClock;recording:CandidateRecording}) {
    const {clock,recording}=args;
    const result=await searchLibrary(args,new Map([[args.entryId,{recording,rate:clock.grid.rate,from:clock.from,end:clock.observedEnd}]]),this);
    return {schemaVersion:1 as const,recording,candidates:result.sources.get(recording.recordingSha256)!.candidates};
  }
}

/** Search once per query and rank its hits separately for each recording. */
export async function searchLibrary(args:Query, entries:Map<string,IndexedSearchSource>, single?:LibrarySearch) {
  const sources=new Map<string,LibrarySearch>();
  for (const {recording} of entries.values()) {
    if (!sources.has(recording.recordingSha256)) sources.set(recording.recordingSha256,single ?? new LibrarySearch());
  }
  let unmatchedHits=0,returned=0;
  const matched=new Set<string>();
  for (const [index,phrase] of args.queries.entries()) {
    const ordinal=index+1;
    const hitsBySource=new Map<LibrarySearch,{entryId:string;hit:Hit}[]>();
    for (const search of sources.values()) {
      hitsBySource.set(search,[]);
      search.receipt.queries.push({
        ordinal,budget:args.budget,evidenceKinds:args.evidence,returned:0,kept:0,gradedWindows:0});
    }
    const form=new FormData();
    if (entries.size) form.set("filter",JSON.stringify({id:[...entries.keys()]}));
    form.set("index_id",args.indexId); form.set("query_text",phrase); form.set("group_by","clip"); form.set("operator","or");
    for (const kind of args.evidence) form.append("search_options",evidenceOptions[kind]);
    let response=await args.request("/search",{method:"POST",body:form});
    const seen=new Set<string>();
    let result=0;
    for (;;) {
      const page=parseSearchPage(await response.text());
      for (const value of page.rows) {
        ++result; ++returned;
        const clip=value as Record<string,unknown>|null;
        const id=remoteId.safeParse(clip?.video_id);
        if (!clip || !id.success) throw invalidSearchReply();
        if (args.includeHit && !await args.includeHit(id.data)) continue;
        const source=entries.get(id.data);
        if (single) single.receipt.queries[index]!.returned++;
        if (!source) { unmatchedHits++; continue; }
        const hash=source.recording.recordingSha256;
        const search=sources.get(hash)!;
        if (!single) search.receipt.queries[index]!.returned++;
        const hit=project(clip,source,phrase,ordinal,result);
        if (hit) {
          matched.add(hash);
          hitsBySource.get(search)!.push({entryId:id.data,hit});
        }
      }
      if (!page.next) break;
      if (page.next==="." || page.next===".." || seen.has(page.next)) throw invalidSearchReply();
      seen.add(page.next);
      response=await args.request("/search/"+encodeURIComponent(page.next));
    }
    for (const [search,hits] of hitsBySource) {
      const kept=hits.sort((a,b)=>a.hit.rank-b.hit.rank).slice(0,args.budget);
      search.receipt.queries[index]!.kept=kept.length;
      kept.sort((a,b)=>a.entryId.localeCompare(b.entryId) || Number(compare(a.hit.first,b.hit.first)));
      for (const {entryId,hit} of kept) {
        const previous=search.groups.at(-1);
        if (previous?.entryId===entryId && previous.ordinal===ordinal && compare(previous.hits.at(-1)!.last,hit.first)===0n) {
          previous.hits.push(hit);
          previous.best=Math.min(previous.best,hit.rank);
        } else search.groups.push({entryId,ordinal,hits:[hit],best:hit.rank});
      }
    }
  }
  for (const search of sources.values()) {
    search.groups.sort((a,b)=>a.best-b.best || a.ordinal-b.ordinal || a.hits[0]!.row.start-b.hits[0]!.row.start);
    search.receipt.omittedByLimit=Math.max(0,search.groups.length-args.budget);
    search.candidates=search.groups.slice(0,args.budget).map(({entryId,hits})=>{
      const members=hits.map(h=>h.row);
      const first=members[0]!,last=members.at(-1)!;
      search.entryByCandidate.set(first.id,entryId);
      search.members.set(first.id,members);
      search.receipt.windows.push({candidateId:first.id,members:hits.map(h=>({id:h.row.id,rank:h.rank}))});
      return {...first,end:last.end,precisionMs:{start:first.precisionMs.start,end:last.precisionMs.end}};
    });
  }
  return {sources,matched,unmatchedHits,returned};
}
