import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { ContractError } from "../domain/contract-error.js";
import { DIRECT_UPLOAD_BYTES, MULTIPART_UPLOAD_BYTES, libraryLimitHint, libraryPolicy, multipartDisclosure } from "../domain/engine-plan.js";
import type { CopyReceipt } from "../domain/engine-receipts.js";
import { inspectResources, removeKept } from "../adapters/library-resources.js";
import { TwelveLabs, twelveTransport } from "../adapters/twelvelabs.js";
import { adoptKeptReceipts, accountScope, pendingMultipartCount, readLibraryListReceipts, readScopedListReceipts, LibraryBusy, ScratchReceipts, type AdoptionTarget } from "../adapters/twelvelabs-receipts.js";
import { createRunId, mimeForPath, sha256File } from "../lib/files.js";
import { withMediaTransfer } from "../lib/media-transfer.js";
import { withSourceRecording } from "./source-recording.js";

export const libraryName = z.string().min(1).max(100).regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u);
type Dependencies = {
  key?:string; receiptDirectory?:string; now?:()=>string; sleep?:(ms:number)=>Promise<void>; tell:(line:string)=>Promise<void>;
  withSourceRecording?:typeof withSourceRecording; createRunId?:()=>string; indexWaitSeconds?:number;
};
const unreadable = () => new ContractError("CAPABILITY_MISSING","Private library receipts are unreadable.",
  {engine:"twelvelabs",reason:"receipts-unreadable",phase:"prepare",sent:false});

function listEntry<T extends Pick<Partial<CopyReceipt>,"accountScope"|"sourceState"|"entryState">>(receipt:T, scope:string|undefined) {
  const ownedByKeyInUse = receipt.accountScope && scope ? receipt.accountScope === scope : "unknown" as const;
  return {...receipt,entryState:receipt.entryState ?? "unknown",sourceState:receipt.sourceState ?? "unknown",ownedByKeyInUse};
}

export class RecordingLibrary {
  constructor(private readonly deps:Dependencies) {}
  private get now() { return this.deps.now ?? (()=>new Date().toISOString()); }
  private async account(target:AdoptionTarget, create=false) {
    if (!this.deps.key) throw new ContractError("KEY_MISSING","Set the Twelve Labs key.",{engine:"twelvelabs"});
    const ledger = await readScopedListReceipts(this.deps.receiptDirectory,create,"receiptId" in target);
    if (!ledger.readable) throw unreadable();
    const request=twelveTransport(this.deps.key);
    const adopted=await adoptKeptReceipts(ledger,this.deps.key,target,request,this.now,this.deps.tell);
    const catalog = new ScratchReceipts(ledger,this.deps.key,(this.deps.createRunId ?? createRunId)(),this.now);
    const records = ledger.records.map(r=>r.receipt).filter(r=>r.retention==="keep" && r.accountScope===catalog.accountScope);
    return {catalog,request,records,ledger,adopted};
  }
  add(name:string,files:string[],forbidMultipart=false) {
    return withMediaTransfer(async()=>{
      const {request,catalog,records} = await this.account({library:name},true);
      const expiries = [...new Set(records.flatMap(r=>r.library===name && r.state!=="deleted" && r.indexExpiresAt ? [r.indexExpiresAt] : []))].sort();
      await this.deps.tell("With --library "+name+", what this run adds "+libraryPolicy+(expiries.length ? " ("+expiries.join(", ")+")" : "")+
        ". Twelve Labs receives the recording, checks the index and polls the queue. Gemini receives nothing.");
      if (!forbidMultipart) {
        for (const path of files) {
          const size = await stat(path).then(info=>info.size,()=>0);
          if (size>DIRECT_UPLOAD_BYTES && size<=MULTIPART_UPLOAD_BYTES) {
            await this.deps.tell(multipartDisclosure);
            break;
          }
        }
      }
      const entries:CopyReceipt[] = [];
      for (const path of files) {
        try {
          const bytes = (await stat(path)).size;
          const multipart = bytes>DIRECT_UPLOAD_BYTES;
          if (bytes>MULTIPART_UPLOAD_BYTES) throw new ContractError("PROVIDER_LIMIT","Twelve Labs multipart uploads accept up to 10 GiB.",{engine:"twelvelabs",reason:"media-limit"});
          if (multipart && forbidMultipart) throw new ContractError("PROVIDER_LIMIT",libraryLimitHint,{engine:"twelvelabs",reason:"media-limit"});
          const sha = await sha256File(path);
          const receipt = await (this.deps.withSourceRecording ?? withSourceRecording)(resolve(path),{},"analysis",()=>{},async(file,clock,_audio,picture)=>{
            const duration = clock.observedEnd===undefined ? undefined : clock.elapsed(clock.observedEnd-clock.from);
            if (duration===undefined || duration< (clock.grid.unit==="samples" ? 1 : 4) || duration>14400 ||
              (clock.grid.unit!=="samples" && (!picture?.width || !picture.height || picture.width<360 || picture.height<360 ||
                picture.width>5184 || picture.height>2160 || Math.max(picture.height,picture.width)*10>Math.min(picture.height,picture.width)*24)))
              throw new ContractError("PROVIDER_LIMIT","Recording outside Marengo input limits.",{engine:"twelvelabs",reason:"media-limit"});
            const service = new TwelveLabs(request,catalog,{path:file,originalPath:resolve(path),sha,sentSha:sha,bytes,mime:mimeForPath(path),duration,clock},
              "flat",this.deps.indexWaitSeconds,this.now,this.deps.sleep ?? (ms=>new Promise(done=>setTimeout(done,ms))),this.deps.tell,()=>{},undefined,name);
            if (multipart) await service.prepareLargeUpload([this.deps.key!]);
            return service.ensureLibrary();
          });
          entries.push(receipt);
        } catch (error) {
          if (error instanceof ContractError) throw error;
          throw new ContractError("INVALID_INPUT","The local recording could not be read.");
        }
      }
      return entries;
    });
  }
  async list(local:boolean) {
    if (local) {
      const ledger = await readLibraryListReceipts(this.deps.receiptDirectory);
      if (!ledger.readable) throw unreadable();
      const scope = this.deps.key ? accountScope(this.deps.key) : undefined;
      const entries = ledger.records.filter(row=>row.receipt.retention==="keep").map(row=>listEntry(row.receipt,scope));
      return {lastKnown:true,pendingMultipart:pendingMultipartCount(ledger.records),retention:libraryPolicy,entries};
    }
    const unchecked = new Map<string,"busy"|"network">();
    const {catalog,request,records,ledger,adopted} = await this.account({list:true,unchecked});
    const entries = new Map<string,{receipt:CopyReceipt;checkedInThisRun:boolean}>();
    for (const {receipt} of ledger.records) {
      if (receipt.retention==="keep" && receipt.state!=="deleted" && receipt.accountScope!==catalog.accountScope)
        entries.set(receipt.receiptId,{receipt,checkedInThisRun:false});
    }
    for (const [id,receipt] of adopted) entries.set(id,{receipt,checkedInThisRun:true});
    const own = records.filter(row=>row.state!=="deleted" && !adopted.has(row.receiptId));
    for (const name of new Set(own.map(row=>row.library!))) {
      try {
        await catalog.withLibrary(name,async rows=>{
          const pending=rows.filter(row=>!adopted.has(row.receiptId));
          for (const receipt of pending) entries.set(receipt.receiptId,{receipt,checkedInThisRun:false});
          for (const known of pending) {
            if (known.reason==="multipart-unfinished" || (!known.assetId && !known.indexId)) continue;
            const row={...known};
            const inspection=await inspectResources(row,request,this.now());
            if (inspection.keyRefused) throw new ContractError("KEY_REFUSED","The provider refused this key.",
              {engine:"twelvelabs",phase:"prepare",reason:"key-refused",sent:false});
            if (inspection.unavailable) {
              unchecked.set(name,"network");
              break;
            }
            if (row.step!=="delete" && row.state!=="unconfirmed") {
              row.state = row.entryState==="ready" && row.sourceState==="present" ? "kept" : "pending";
              if (row.entryState==="failed") row.reason="index-failed";
              else if (row.reason==="index-failed") row.reason=null;
            }
            await catalog.write(row,false);
            entries.set(row.receiptId,{receipt:row,checkedInThisRun:true});
          }
        },readScopedListReceipts);
      } catch (error) {
        if (!(error instanceof LibraryBusy)) throw error;
        unchecked.set(name,"busy");
        for (const receipt of own) if (receipt.library===name) entries.set(receipt.receiptId,{receipt,checkedInThisRun:false});
      }
    }
    for (const [name,reason] of unchecked) await this.deps.tell("Library "+name+" was not checked in this run: "+reason+".");
    return {lastKnown:false,adopted:adopted.size,pendingMultipart:pendingMultipartCount(ledger.records,catalog.accountScope),retention:libraryPolicy,
      entries:Array.from(entries.values(),({receipt,checkedInThisRun})=>({...listEntry(receipt,catalog.accountScope),checkedInThisRun}))};
  }
  async delete(id:string) {
    const {catalog,request,records} = await this.account({receiptId:id});
    const record=records.find(r=>r.receiptId===id);
    if (!record) throw new ContractError("NOT_FOUND","Unknown library receipt in this account.");
    if (record.state==="deleted") return record;
    return catalog.withLibrary(record.library!,async rows=>{
      const row=rows.find(r=>r.receiptId===id);
      if (!row) throw new ContractError("NOT_FOUND","Library receipt is no longer active.");
      if (row.reason==="multipart-unfinished") return row;
      row.step="delete";
      row.state="pending";
      await catalog.write(row,false);
      try { row.reason = await removeKept(row,request,this.now()); }
      catch { row.reason="unconfirmed-deletion"; }
      if (row.reason===null) { row.state="deleted"; row.deletedAt=this.now(); }
      row.checkedAt=this.now();
      await catalog.write(row,false);
      return row;
    });
  }
}
