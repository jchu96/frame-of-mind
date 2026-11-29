import { constants, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { open, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { createScratch } from "../adapters/scratch.js";
import { entryPath, indexDetails, indexEntryState, invalidLibraryReply, MARENGO_MODEL } from "../adapters/library-resources.js";
import { adoptKeptReceipts, accountScope, readScopedListReceipts, ScratchReceipts } from "../adapters/twelvelabs-receipts.js";
import { LibrarySearch, searchLibrary, type IndexedSearchSource } from "../adapters/twelvelabs-search.js";
import { checkedTwelveRequest, twelveTransport } from "../adapters/twelvelabs.js";
import type { CandidatesDocument } from "../domain/candidates.js";
import { CandidateAnalysisError, type CandidateFailureCode } from "../domain/analysis-outcome.js";
import { ContractError, UsageError } from "../domain/contract-error.js";
import { checkRoles, enginePlan, engineReason, type EnginePlan, type EngineReason, type RouteDecision } from "../domain/engine-plan.js";
import type { CopyReceipt } from "../domain/engine-receipts.js";
import { sha256File } from "../lib/files.js";
import type { AnalyzeExecutionOptions, AnalyzeResult, VideoOnlyAnalyzeOptions } from "./analyze.js";

export type ShootOptions=Omit<VideoOnlyAnalyzeOptions,"video"> & {video?:string;library:string;maxShootMoments?:number};
type RankedWindow={recordingSha256:string;candidateId:string;rank:number;queryOrdinal:number;scheduled:boolean;path:string|null};
type Result={recordingSha256:string} & (
  {state:"run";runId:string} | {state:"unmeasured";reason:"file-missing"|"fingerprint-mismatch"} |
  {state:"failed";receiptId:string;reason?:EngineReason | CandidateFailureCode | "unexpected_failure"}
);
export interface ShootSource {
  entries:ReadonlyMap<string,CopyReceipt>;
  search:LibrarySearch;
  document:CandidatesDocument;
  scheduled:number;
  plan:EnginePlan;
  disclose:(line:string)=>Promise<void>;
}
type Dependencies={
  receiptDirectory?:string;now:()=>string;sleep:(ms:number)=>Promise<void>;model:string;
  grade:(options:VideoOnlyAnalyzeOptions,source:ShootSource)=>Promise<AnalyzeResult>;
};
export const shootFailureMessage="Library search could not finish. Each file can be analysed on its own with analyze --video FILE.";
export const allEntriesFailedMessage="Every entry in this library failed indexing. There is nothing to search. Each file can be analysed on its own with analyze --video FILE.";

export function requireShootRoute(decision:RouteDecision) {
  if (decision.includeSecond) return;
  const details={engine:"twelvelabs",phase:"prepare",sent:false};
  throw new ContractError(decision.secondPresent ? "CAPABILITY_MISSING" : "KEY_MISSING",shootFailureMessage,
    {...details,...(decision.reason && {reason:decision.reason})});
}

async function withSnapshot(localPath:string|undefined, hash:string, execution:AnalyzeExecutionOptions,
  grade:(video:string)=>Promise<AnalyzeResult>):Promise<AnalyzeResult|"file-missing"|"fingerprint-mismatch"> {
  if (!localPath) return "file-missing";
  const scratch=await createScratch("analyze",execution.jobScratchRoot);
  try {
    // The private copy pins exactly the bytes checked, through every upload and measurement.
    const video=join(scratch,"recording"+extname(localPath).toLowerCase());
    const handle=await open(localPath,constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch((error:NodeJS.ErrnoException)=>{
      if (error.code==="ENOENT" || error.code==="ENOTDIR") return undefined;
      throw error;
    });
    if (!handle) return "file-missing";
    try {
      if (!(await handle.stat()).isFile()) return "fingerprint-mismatch";
      await pipeline(handle.createReadStream(),createWriteStream(video,{flags:"wx",mode:0o600}),{signal:execution.signal});
    } finally { await handle.close(); }
    if (await sha256File(video)!==hash) return "fingerprint-mismatch";
    return await grade(video);
  } finally { await rm(scratch,{recursive:true,force:true}); }
}

export async function analyzeShoot(options:ShootOptions,execution:AnalyzeExecutionOptions,deps:Dependencies) {
  const queries=options.query ?? options.recipe.searchQueries ?? [];
  const budget=options.maxIncidents;
  const limit=options.maxShootMoments ?? budget;
  if (!queries.length || options.video || options.candidatesFile || options.remoteFileName || options.from || options.to) {
    throw new UsageError("conflicting-options","Conflicting whole-shoot options.");
  }
  checkRoles({...options,query:queries},false,options.recipe.engines);
  if (!Number.isSafeInteger(limit) || limit<0) throw new UsageError("invalid-max-moments","Invalid shoot moment limit.");
  if (options.routeDecision) requireShootRoute(options.routeDecision);
  const key=options.twelvelabsKey;
  if (!key) throw new ContractError("KEY_MISSING",shootFailureMessage,{engine:"twelvelabs",phase:"prepare",sent:false});
  const plan=enginePlan({...options,recipe:options.recipe.engines,file:false,model:deps.model,search:true,hitsOnly:limit===0,preview:false,
    available:!!options.apiKey,twelveAvailable:true,retention:options.retention ?? (options.keepUpload ? "provider" : "run")});
  const grader=plan.used!.grader.engine==="gemini" ? "Gemini" : "Twelve Labs";
  const lines:string[]=[];
  const disclose=async (line:string)=>{
    lines.push(line);
    await execution.progress?.report({kind:"stage",stage:"fetching_context",message:line});
  };
  plan.disclosures=lines;
  const ledger=await readScopedListReceipts(deps.receiptDirectory);
  if (!ledger.readable) {
    plan.reason="receipts-unreadable";
    plan.used=null;
    throw new ContractError("CAPABILITY_MISSING",shootFailureMessage,
      {engine:"twelvelabs",reason:plan.reason,phase:"prepare",sent:false,enginePlan:plan});
  }
  const transport=twelveTransport(key);
  if (ledger.records.some(({receipt})=>receipt.library===options.library && receipt.accountScope!==accountScope(key))) {
    await disclose("Checking library receipt ownership with Twelve Labs. No recording is sent.");
    await adoptKeptReceipts(ledger,key,{library:options.library},path=>transport(path,{signal:execution.signal}),deps.now,disclose);
    execution.signal?.throwIfAborted();
  }
  const scope=accountScope(key);
  const catalog=ledger.records.filter(({receipt:r})=>r.accountScope===scope && r.library===options.library &&
    r.retention==="keep" && r.model===MARENGO_MODEL && r.step!=="delete" && r.recording && r.indexedAssetId && r.indexId);
  const files=new Map(catalog.map(row=>[row.receipt.recordingSha256,row]));
  await disclose("Twelve Labs receives the search query only. 0 recordings, 0 seconds, 0 bytes of media.");
  const duration=({receipt}:{receipt:CopyReceipt})=>{
    const r=receipt.recording!;
    const end=Number(r.length ?? receipt.sentSpan[1]);
    return r.unit==="tick" ? end*r.tick.num/r.tick.den : end*r.rate.den/r.rate.num;
  };
  let queueSeconds=0;
  if (limit===0) {
    for (const row of files.values()) queueSeconds+=duration(row);
    await disclose("Nothing is graded: the shoot limit is 0. No recording is opened or sent.");
  } else {
    const present=new Map<string,{seconds:number;bytes:number}>();
    for (const row of catalog) {
      const info=row.localPath && await stat(row.localPath).catch(()=>undefined);
      if (!info || !info.isFile()) continue;
      const hash=row.receipt.recordingSha256,previous=present.get(hash);
      present.set(hash,{seconds:Math.max(previous?.seconds ?? 0,duration(row)),bytes:Math.max(previous?.bytes ?? 0,info.size)});
    }
    const recordings=Math.min(limit,present.size);
    const durations=[...present.values()].map(row=>row.seconds);
    queueSeconds=durations.reduce((sum,n)=>sum+n,0);
    const largest=(values:number[])=>values.sort((a,b)=>b-a).slice(0,recordings).reduce((sum,n)=>sum+n,0);
    const seconds=largest(durations);
    if (grader==="Gemini") await disclose("Gemini grades at most "+recordings+" recordings, "+seconds+" seconds, "+largest([...present.values()].map(row=>row.bytes))+
      " bytes, plus the scheduled stills and scoped context disclosed before grading.");
    else await disclose("Twelve Labs grades at most "+recordings+" indexed recordings, "+seconds+
      " seconds, 0 new recording bytes. Stills and scoped context are disclosed before grading.");
    if (!plan.graderToldClaim) await disclose("The proposal claim is withheld from the grader.");
  }
  await disclose("Library entries stay until you delete them or the provider's index expires."+
    (plan.retention.gemini ? " Gemini upload retention: "+plan.retention.gemini+"." : ""));
  const request=(path:string,init?:RequestInit)=>checkedTwelveRequest(transport,deps.sleep,execution.signal,"propose",path,init);
  const candidatesByFingerprint:Record<string,CandidatesDocument>={};
  const results:Result[]=[];
  const counts={hitRecordings:0,runs:0,unmeasured:0,unmatchedHits:0,failedEntries:0,returned:0,kept:0,scheduled:0,omitted:0};
  const receiptsByEntry=new Map<string,CopyReceipt>();
  const pathsByEntry=new Map<string,string|undefined>();
  let outcome:Awaited<ReturnType<typeof searchLibrary>>;
  try {
    const lookup=await (await request("/indexes?index_name="+encodeURIComponent(options.library))).json();
    if (!Array.isArray(lookup?.data) || lookup.data.length!==1 || lookup.page_info?.total_results!==1) throw invalidLibraryReply();
    const idx=indexDetails.safeParse(lookup.data[0]);
    if (!idx.success || idx.data.index_name!==options.library || !idx.data.models.some(m=>m.model_name===MARENGO_MODEL)) throw invalidLibraryReply();
    const entries=new Map<string,IndexedSearchSource>();
    const indexed=catalog.filter(({receipt})=>receipt.indexId===idx.data._id);
    for (const row of indexed) {
      const r=row.receipt,recording=r.recording!;
      if (recording.recordingSha256!==r.recordingSha256 || entries.has(r.indexedAssetId!)) throw invalidLibraryReply();
      const rate=recording.unit==="tick" ? {num:recording.tick.den,den:recording.tick.num} : recording.rate;
      receiptsByEntry.set(r.indexedAssetId!,r);
      pathsByEntry.set(r.indexedAssetId!,row.localPath);
      entries.set(r.indexedAssetId!,{recording,rate,from:BigInt(r.sentSpan[0]),end:BigInt(r.sentSpan[1])});
    }
    const failed=new Set<string>();
    const checkEntry=async (r:CopyReceipt,wait:boolean)=>{
      const begin=Date.parse(deps.now());
      const limitMs=(options.indexWaitSeconds ?? Math.ceil(900+queueSeconds/2))*1000;
      let nextLine=30_000;
      for (;;) {
        const e=await (await request(entryPath(r))).json();
        if (e?._id!==r.indexedAssetId || e.asset_id!==r.assetId) throw invalidLibraryReply();
        const state=indexEntryState(e.status);
        if (state==="ready") return state;
        if (state==="unknown") throw invalidLibraryReply();
        if (state==="failed") {
          const receipts=new ScratchReceipts(ledger,key,r.runId,deps.now);
          await receipts.withLibrary(options.library,async rows=>{
            const current=rows.find(row=>row.receiptId===r.receiptId && row.step==="index" &&
              row.indexId===r.indexId && row.indexedAssetId===r.indexedAssetId && row.assetId===r.assetId);
            if (current) {
              current.entryState="failed";
              current.reason="index-failed";
              current.state="pending";
              current.checkedAt=deps.now();
              await receipts.write(current,false);
            }
          });
          failed.add(r.indexedAssetId!);
          entries.delete(r.indexedAssetId!);
          counts.failedEntries=failed.size;
          if (!entries.size) throw new ContractError("PROVIDER_REFUSED",allEntriesFailedMessage,
            {engine:"twelvelabs",phase:"index",reason:"index-failed"});
          return state;
        }
        if (!wait) return state;
        const elapsed=Date.parse(deps.now())-begin;
        if (elapsed>=limitMs) throw new ContractError("PROVIDER_UNREACHABLE",shootFailureMessage,{engine:"twelvelabs",phase:"index",reason:"index-timeout"});
        if (elapsed>=nextLine) { await disclose("Twelve Labs indexing queue is still pending."); nextLine+=30_000; }
        await deps.sleep(Math.min(5000,limitMs-elapsed));
        execution.signal?.throwIfAborted();
      }
    };
    const pendingHits=new Map<string,CopyReceipt>();
    for (const {receipt} of indexed) {
      const waitBeforeSearch=receipt.entryState==="indexing" || receipt.entryState==="failed";
      if (await checkEntry(receipt,waitBeforeSearch)==="indexing") pendingHits.set(receipt.indexedAssetId!,receipt);
    }
    // A previously ready entry that is now indexing only holds up the shoot if it has a hit.
    const includeHit=async (id:string)=>{
      const pending=pendingHits.get(id);
      if (pending) {
        await checkEntry(pending,true);
        pendingHits.delete(id);
      }
      return !failed.has(id);
    };
    outcome=await searchLibrary({indexId:idx.data._id,queries,budget,evidence:options.searchEvidence ?? ["picture","sound","words"],
      request,includeHit:pendingHits.size ? includeHit : undefined},entries);
    for (const row of indexed) if (entries.has(row.receipt.indexedAssetId!)) files.set(row.receipt.recordingSha256,row);
  } catch (error) {
    execution.signal?.throwIfAborted();
    const fault=error instanceof ContractError ? error : invalidLibraryReply();
    plan.reason=engineReason.safeParse(fault.details?.reason).data ?? "invalid-reply";
    plan.used=null;
    throw new ContractError(fault.code,plan.reason==="index-failed" ? fault.message : shootFailureMessage,{...fault.details,enginePlan:plan});
  } finally {
    if (counts.failedEntries) {
      const noun=counts.failedEntries===1 ? "entry" : "entries";
      await disclose(counts.failedEntries+" "+noun+" could not be indexed. Each can be deleted and added again.");
    }
  }
  counts.unmatchedHits=outcome.unmatchedHits;
  counts.returned=outcome.returned;
  if (counts.unmatchedHits) await disclose("Unmatched hits in the shared index: "+counts.unmatchedHits+".");
  const windows:(RankedWindow & {start:number})[]=[];
  for (const hash of [...outcome.matched].sort()) {
    const search=outcome.sources.get(hash)!;
    candidatesByFingerprint[hash]={schemaVersion:1,recording:files.get(hash)!.receipt.recording!,candidates:search.candidates};
    counts.kept+=search.receipt.queries.reduce((n,q)=>n+q.kept,0);
    counts.omitted+=search.receipt.omittedByLimit;
    for (const group of search.groups.slice(0,budget)) {
      const {id,start}=group.hits[0]!.row;
      windows.push({recordingSha256:hash,candidateId:id,rank:group.best,queryOrdinal:group.ordinal,start,
        scheduled:false,path:pathsByEntry.get(group.entryId) ?? null});
    }
  }
  counts.hitRecordings=outcome.matched.size;
  windows.sort((a,b)=>a.rank-b.rank || a.queryOrdinal-b.queryOrdinal ||
    (a.recordingSha256<b.recordingSha256 ? -1 : a.recordingSha256>b.recordingSha256 ? 1 : 0) || a.start-b.start);
  const ranked=windows.map(({start,...row})=>row);
  const scheduled=new Map<string,RankedWindow[]>();
  for (const row of ranked.slice(0,limit)) {
    const selected=scheduled.get(row.recordingSha256);
    if (selected) selected.push(row);
    else scheduled.set(row.recordingSha256,[row]);
  }
  counts.omitted+=ranked.length;
  for (const [hash,document] of Object.entries(candidatesByFingerprint)) {
    const selected=scheduled.get(hash) ?? [];
    if (selected.length===0) continue;
    execution.signal?.throwIfAborted();
    const {localPath,receipt}=files.get(hash)!;
    const search=outcome.sources.get(hash)!;
    const take=selected.length;
    search.receipt.omittedByLimit+=document.candidates.length-take;
    try {
      const run=await withSnapshot(localPath,hash,execution,video=>{
        for (const row of selected) row.scheduled=true;
        counts.scheduled+=take;
        counts.omitted-=take;
        return deps.grade({...options,video,contextMode:"none"},{entries:receiptsByEntry,search,document,scheduled:take,plan,disclose});
      });
      if (typeof run==="string") {
        results.push({recordingSha256:hash,state:"unmeasured",reason:run});
        counts.unmeasured++;
        continue;
      }
      const outcome=run.outcome;
      const placedRowFailed=outcome.schemaVersion===2 && outcome.failures.some(failure=>
        failure.code==="evidence_out_of_range" && failure.reason==="invalid-reply");
      if (outcome.status==="failed" && !placedRowFailed) {
        const first=outcome.failures[0]!;
        const reason=outcome.schemaVersion===2 ? outcome.failures[0]?.reason : undefined;
        results.push({recordingSha256:hash,state:"failed",receiptId:receipt.receiptId,reason:reason ?? first.code});
      } else {
        results.push({recordingSha256:hash,state:"run",runId:run.manifest.runId});
        counts.runs++;
      }
    } catch (error) {
      execution.signal?.throwIfAborted();
      const reason=error instanceof ContractError ? engineReason.safeParse(error.details?.reason).data : undefined;
      results.push({recordingSha256:hash,state:"failed",receiptId:receipt.receiptId,
        reason:reason ?? (error instanceof CandidateAnalysisError ? error.code : "unexpected_failure")});
    }
  }
  return {library:options.library,candidatesByFingerprint,ranked,results,counts,enginePlan:plan};
}
