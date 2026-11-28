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
export class LibrarySearch {
  readonly receipt:SearchReceipt = {queries:[],omittedByLimit:0,windows:[]};
  readonly members = new Map<string,Candidate[]>();
  async propose(args:{indexId:string;entryId:string;queries:readonly string[];budget:number;evidence:EvidenceKind[];
    clock:RangeClock;recording:CandidateRecording;request:(path:string,init?:RequestInit)=>Promise<Response>}) {
    const {clock,recording,budget} = args;
    const groups:{ordinal:number;hits:Hit[];best:number}[]=[];
    for (const [queryIndex,phrase] of args.queries.entries()) {
      const ordinal=queryIndex+1;
      const stats={ordinal,budget,evidenceKinds:args.evidence,returned:0,kept:0,gradedWindows:0};
      this.receipt.queries.push(stats);
      const form=new FormData();
      form.set("filter",JSON.stringify({id:[args.entryId]}));
      form.set("index_id",args.indexId); form.set("query_text",phrase); form.set("group_by","clip"); form.set("operator","or");
      for (const kind of args.evidence) form.append("search_options",evidenceOptions[kind]);
      const eligible:Hit[]=[];
      let response=await args.request("/search",{method:"POST",body:form});
      const seen=new Set<string>();
      for (;;) {
        const page=parseSearchPage(await response.text());
        for (const value of page.rows) {
          const result=++stats.returned;
          if (!value || typeof value!=="object" || !("video_id" in value) || !remoteId.safeParse(value.video_id).success) throw invalidSearchReply();
          if (value.video_id!==args.entryId) continue;
          const clip=value as Record<string,unknown>;
          if (typeof clip.rank!=="number" || !Number.isSafeInteger(clip.rank) || clip.rank<1) throw invalidSearchReply();
          const first=decimal(clip.start),last=decimal(clip.end);
          const difference=compare(last,first);
          if (compare(first,zero)<0n || difference<=0n) throw invalidSearchReply();
          const precision=Number(ceil(1000n*difference,first.divisor*last.divisor));
          const {num,den}=clock.grid.rate;
          const start=clock.from+first.units*BigInt(num)/(first.divisor*BigInt(den));
          let end=clock.from+ceil(last.units*BigInt(num),last.divisor*BigInt(den));
          if (clock.observedEnd!==undefined && end>clock.observedEnd) end=clock.observedEnd;
          if (start>=end) continue;
          const candidate={id:"hit-"+ordinal+"-"+result,start:Number(start),end:Number(end),precisionMs:{start:precision,end:precision},
            basis:{start:"search-hit",end:"search-hit"},label:"Search hit",reason:phrase+" (rank "+clip.rank+")",
            proposedBy:{engine:"twelvelabs",model:MARENGO_MODEL},searchPhrase:phrase,chain:[]};
          const [row]=readCandidates({schemaVersion:1,recording,candidates:[candidate]},recording,"engine",clock.observedEnd);
          eligible.push({row:row!,rank:clip.rank,first,last});
        }
        if (!page.next) break;
        if (page.next==="." || page.next===".." || seen.has(page.next)) throw invalidSearchReply();
        seen.add(page.next);
        response=await args.request("/search/"+encodeURIComponent(page.next));
      }
      const kept=eligible.sort((a,b)=>a.rank-b.rank).slice(0,budget);
      stats.kept=kept.length;
      kept.sort((a,b)=>Number(compare(a.first,b.first)));
      for (const hit of kept) {
        const previous=groups.at(-1);
        if (previous?.ordinal===ordinal && compare(previous.hits.at(-1)!.last,hit.first)===0n) {
          previous.hits.push(hit);
          previous.best=Math.min(previous.best,hit.rank);
        } else groups.push({ordinal,hits:[hit],best:hit.rank});
      }
    }
    groups.sort((a,b)=>a.best-b.best || a.ordinal-b.ordinal || a.hits[0]!.row.start-b.hits[0]!.row.start);
    this.receipt.omittedByLimit=Math.max(0,groups.length-budget);
    const candidates=groups.slice(0,budget).map(({hits})=>{
      const members=hits.map(h=>h.row);
      const first=members[0]!,last=members.at(-1)!;
      this.members.set(first.id,members);
      this.receipt.windows.push({candidateId:first.id,members:hits.map(h=>({id:h.row.id,rank:h.rank}))});
      return {...first,end:last.end,precisionMs:{start:first.precisionMs.start,end:last.precisionMs.end}};
    });
    return {schemaVersion:1 as const,recording,candidates};
  }
}
