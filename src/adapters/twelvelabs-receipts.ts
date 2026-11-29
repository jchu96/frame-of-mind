import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { readAccountHome } from "../cli-launch.js";
import { userSettingsPath } from "../key-command-settings.js";
import { proveKeptReceipt, removeKept } from "./library-resources.js";
import { lease } from "./job-record.js";
import { trustedDirectory } from "./job-path.js";
import { copyReceipt, remoteId, type CleanupCall, type CopyReceipt } from "../domain/engine-receipts.js";
import { ContractError } from "../domain/contract-error.js";

function validSavedReceipt(r:Omit<CopyReceipt,"accountScope">) {
  if (!r.owned) return false;
  if (r.retention === "keep") return r.operation === "index" && !!r.library && !!r.recording && r.retentionSource === "named-library";
  return r.operation !== "index" && !r.library && r.retentionSource === "default";
}
const saved = z.strictObject({localPath:z.string().optional(),receipt:copyReceipt.refine(validSavedReceipt), pid:z.int().positive().nullable(), host:z.string()});
const listed = saved.extend({receipt:copyReceipt.partial({accountScope:true})
  .refine(r=>validSavedReceipt(r) && (r.accountScope !== undefined || r.retention === "keep"))});
type Saved = z.infer<typeof saved>;
type Listed = z.infer<typeof listed>;
export type ReadableReceipts<T = Saved> = {readable:true; path:string; records:T[]};
type ReceiptScan<T = Saved> = ReadableReceipts<T> | {readable:false; path:string|null};
type Request = (path:string, init?: RequestInit) => Promise<Response>;
const startupRetryMs = 3000;
type RetryProgress = {signal:AbortSignal; confirmed:()=>void};
type Source = Pick<CopyReceipt,"recordingSha256"|"sentSha256"|"sentSpan">;

export function receiptDirectory() {
  if (process.platform === "win32") return join(userInfo().homedir,"AppData","Local","frameofmind","scratch-receipts");
  const settings = userSettingsPath(readAccountHome(), process.platform);
  if (!settings) throw new ContractError("CAPABILITY_MISSING","A private account directory is required for Twelve Labs scratch receipts.");
  return join(dirname(settings),"scratch-receipts");
}

async function privateDir(dir:string, create:boolean) {
  // Walk from the nearest existing ancestor so no component can redirect creation.
  let ancestor = dir;
  while (!await lstat(ancestor).catch(error=>{
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  })) ancestor = dirname(ancestor);
  trustedDirectory(ancestor);
  if (ancestor !== dir) {
    if (!create) return false;
    await mkdir(dir,{recursive:true,mode:0o700});
  }
  trustedDirectory(dir);
  const s = await lstat(dir);
  if (!s.isDirectory() || (process.geteuid && ((s.mode & 0o077) || (s.mode & 0o500) !== 0o500 || s.uid !== process.geteuid())) || await realpath(dir) !== dir)
    throw new ContractError("PERMISSION_DENIED","The scratch receipt directory must be private and owned by the current account.");
  return true;
}

async function readReceiptFile<T extends Listed>(directory:string, file:string, schema:{parse:(input:unknown)=>T}) {
  const handle = await open(join(directory,file),constants.O_NOFOLLOW | constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    const entry = await lstat(join(directory,file));
    if (!entry.isFile() || entry.dev !== info.dev || entry.ino !== info.ino) throw new Error("Unsafe receipt entry.");
    if (!info.isFile() || info.size > 16_384 || info.nlink !== 1 || (process.geteuid && (info.uid !== process.geteuid() || !(info.mode & 0o400) || (info.mode & 0o077)))) throw new Error("Unsafe receipt file.");
    const row = schema.parse(JSON.parse(await handle.readFile("utf8")));
    if (row.receipt.receiptId+".json" !== file) throw new Error("Mismatched receipt identity.");
    return row;
  } finally { await handle.close(); }
}

async function pendingRecords<T extends Listed>(directory:string, includeDeleted:boolean, schema:{parse:(input:unknown)=>T}) {
  const found:T[] = [];
  for (const file of await readdir(directory)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(file)) continue;
    const row=await readReceiptFile(directory,file,schema);
    if (includeDeleted || row.receipt.state!=="deleted") found.push(row);
  }
  return found;
}

async function scanReceipts<T extends Listed>(directory:string|undefined, create:boolean, includeDeleted:boolean, schema:{parse:(input:unknown)=>T}):Promise<ReceiptScan<T>> {
  try {
    directory ??= receiptDirectory();
    const exists = await privateDir(directory,create);
    return {readable:true, path:directory, records:exists ? await pendingRecords(directory,includeDeleted,schema) : []};
  } catch {
    return {readable:false, path:directory ?? null};
  }
}

export function readScratchReceipts(directory?:string, create=false, includeDeleted=false) {
  return scanReceipts(directory,create,includeDeleted,saved);
}

export function readLibraryListReceipts(directory?:string) {
  return scanReceipts(directory,false,false,listed);
}

// Named operations and live listing can reconcile only scoped receipts.
export async function readScopedListReceipts(directory?:string, create=false, includeDeleted=false):Promise<ReceiptScan> {
  const scan = await scanReceipts(directory,create,includeDeleted,listed);
  return scan.readable ? {...scan,records:scan.records.filter((row):row is Saved=>row.receipt.accountScope !== undefined)} : scan;
}

export function pendingMultipartCount(records:Listed[], scope?:string) {
  return records.filter(({receipt})=>receipt.reason==="multipart-unfinished" && (!scope || receipt.accountScope===scope)).length;
}

export function accountScope(key:string) {
  return createHash("sha256").update("twelvelabs account\0").update(key).digest("hex");
}

export function knownIndexExpiries(scan:ReceiptScan|undefined, name:string|undefined, key:string|undefined):string[] {
  if (!name || !key || !scan?.readable) return [];
  const scope = accountScope(key);
  const dates = scan.records.map(row=>row.receipt).flatMap(row=>
    row.accountScope===scope && row.library===name && row.retention==="keep" && row.indexExpiresAt ? [row.indexExpiresAt] : []);
  return [...new Set(dates)].sort();
}

async function writeSavedReceipt(directory:string, saved:Saved, signal?:AbortSignal) {
  const path = join(directory,saved.receipt.receiptId+".json");
  const tmp = join(directory,"."+randomUUID());
  try {
    const handle = await open(tmp,"wx",0o600);
    try {
      await handle.writeFile(JSON.stringify(saved));
      await handle.sync();
    } finally { await handle.close(); }
    signal?.throwIfAborted();
    await rename(tmp,path);
    if (process.platform !== "win32") {
      const parent = await open(directory,"r");
      try { await parent.sync(); } finally { await parent.close(); }
    }
  } finally { await unlink(tmp).catch(()=>undefined); }
}

function libraryLockPath(directory:string, scope:string, name:string) {
  const id = createHash("sha256").update(scope).update("\0").update(name).digest("hex");
  return join(directory,"library-"+id+".lock");
}

export class LibraryBusy extends ContractError {
  constructor() {
    super("PROVIDER_UNREACHABLE","Another operation is updating this library.",{engine:"twelvelabs",phase:"index",reason:"network"});
  }
}

async function appendAdoption(directory:string, receipt:CopyReceipt, to:string, at:string) {
  const parent = dirname(directory);
  trustedDirectory(parent);
  const path = join(parent,"library-adoptions.log");
  const handle = await open(path,constants.O_APPEND|constants.O_CREAT|constants.O_WRONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
  try {
    const info = await handle.stat();
    const entry = await lstat(path);
    if (!entry.isFile() || !info.isFile() || info.dev!==entry.dev || info.ino!==entry.ino || info.nlink!==1 ||
        (process.geteuid && (info.uid!==process.geteuid() || (info.mode & 0o777)!==0o600))) throw new Error("Unsafe adoption log.");
    const line = JSON.stringify({at,receiptId:receipt.receiptId,from:receipt.accountScope,to})+"\n";
    if ((await handle.write(line)).bytesWritten!==Buffer.byteLength(line)) throw new Error("Incomplete adoption log.");
    await handle.sync();
  } finally { await handle.close(); }
  if (process.platform!=="win32") {
    const dir=await open(parent,"r");
    try { await dir.sync(); } finally { await dir.close(); }
  }
}

export type AdoptionTarget = {list:true; unchecked:Map<string,"busy"|"network">} | {library:string} | {receiptId:string};
function eligible(row:CopyReceipt, scope:string, target:AdoptionTarget) {
  return row.retention==="keep" && row.owned && row.state!=="deleted" && row.assetId && row.accountScope && row.accountScope!==scope &&
    row.reason!=="multipart-unfinished" && ("library" in target ? row.library===target.library :
      "receiptId" in target ? row.receiptId===target.receiptId : true);
}

export async function adoptKeptReceipts(ledger:ReadableReceipts, key:string, target:AdoptionTarget, request:Request,
  now:()=>string, tell:(message:string)=>Promise<void>) {
  const scope = accountScope(key);
  const adopted = new Map<string,CopyReceipt>();
  const unavailable = () => {
    if (!("list" in target)) throw new ContractError("PROVIDER_UNREACHABLE","Could not verify a receipt made with another key.",
      {engine:"twelvelabs",phase:"prepare",reason:"network",sent:false});
  };
  try {
    for (const record of ledger.records) {
      const previous = record.receipt;
      if (!eligible(previous,scope,target)) continue;
      const locks = [];
      try {
        for (const owner of [previous.accountScope,scope].sort()) {
          const lock=lease(libraryLockPath(ledger.path,owner,previous.library!),false);
          if (!lock) break;
          locks.push(lock);
        }
        if (locks.length!==2) {
          if ("list" in target) { target.unchecked.set(previous.library!,"busy"); continue; }
          throw new LibraryBusy();
        }
        let fresh:Saved;
        try {
          fresh=await readReceiptFile(ledger.path,previous.receiptId+".json",saved);
        } catch { unavailable(); continue; }
        Object.assign(record,fresh);
        const row=fresh.receipt;
        if (!eligible(row,scope,target)) continue;
        if (row.accountScope!==previous.accountScope || row.library!==previous.library) {
          if ("list" in target) target.unchecked.set(previous.library!,"busy");
          unavailable(); continue;
        }
        const result=await proveKeptReceipt(row,request,now());
        if (result.outcome==="unavailable") {
          if ("list" in target) target.unchecked.set(row.library!,"network");
          unavailable(); continue;
        }
        if (result.outcome==="foreign") continue;
        const observed=result.observation;
        const next={...row,accountScope:scope,checkedAt:observed.checkedAt};
        if ("sourceState" in row) next.sourceState=observed.sourceState;
        if ("entryState" in row) next.entryState=observed.entryState;
        if ("indexExpiresAt" in row) next.indexExpiresAt=observed.indexExpiresAt;
        try {
          await appendAdoption(ledger.path,row,scope,observed.checkedAt);
        } catch { unavailable(); continue; }
        await writeSavedReceipt(ledger.path,{...fresh,receipt:next});
        record.receipt=next;
        adopted.set(next.receiptId,{...observed,accountScope:scope});
      } finally { for (const lock of locks.reverse()) lock.close(); }
    }
  } finally {
    if (adopted.size) await tell("Adopted "+adopted.size+" library "+(adopted.size===1 ? "receipt." : "receipts."));
  }
  return adopted;
}

export class ScratchReceipts {
  readonly copies:CopyReceipt[] = [];
  readonly accountScope:string;
  readonly directory:string;
  private readonly paths = new Map<string,string>();
  private readonly pendingKept:CopyReceipt[];
  private readonly retryGroups:CopyReceipt[][];
  private readonly unresolved = new Set<string>();

  constructor(private readonly ledger:ReadableReceipts, key:string, private readonly runId:string, private readonly now:()=>string) {
    this.accountScope = accountScope(key);
    this.directory = ledger.path;
    this.pendingKept=ledger.records.map(row=>row.receipt).filter(r=>r.retention==="keep" && r.step==="delete" && r.owned && r.accountScope===this.accountScope && r.state!=="deleted");
    this.retryGroups = this.recoverable(ledger.records);
  }
  async write(receipt:CopyReceipt, active:boolean, signal?:AbortSignal) {
    await writeSavedReceipt(this.directory,{receipt,localPath:this.paths.get(receipt.receiptId),pid:active ? process.pid : null,host:hostname()},signal);
  }
  private recoverable(records:Saved[]) {
    const groups = new Map<string,Saved[]>();
    for (const row of records) {
      const receipt = row.receipt;
      if (receipt.accountScope !== this.accountScope || receipt.retention === "keep") continue;
      if (receipt.state === "unconfirmed" || receipt.reason === "multipart-unfinished") this.unresolved.add(receipt.operation+"-"+receipt.sentSha256);
      const group = groups.get(receipt.runId) ?? [];
      group.push(row);
      groups.set(receipt.runId,group);
    }
    return [...groups.values()].filter(group=>!group.some(({pid,host}) => {
      if (host !== hostname()) return true;
      if (!pid) return false;
      try { process.kill(pid,0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; }
    })).map(group=>group.map(row=>row.receipt));
  }

  async knownLibrary(name:string) {
    if (this.ledger.records.some(({receipt})=>receipt.library===name && receipt.accountScope===this.accountScope)) return true;
    return lstat(libraryLockPath(this.directory,this.accountScope,name)).then(()=>true,(error:NodeJS.ErrnoException)=>{
      if (error.code==="ENOENT") return false;
      throw error;
    });
  }
  async withLibrary<T>(name:string, work:(copies:CopyReceipt[], hasHistory:boolean)=>Promise<T>, read=readScopedListReceipts) {
    const lock = lease(libraryLockPath(this.directory,this.accountScope,name),false);
    if (!lock) throw new LibraryBusy();
    try {
      const scan = await read(this.directory,false,true);
      if (!scan.readable) throw new ContractError("CAPABILITY_MISSING","Private receipts are unreadable.",{engine:"twelvelabs",phase:"prepare",sent:false,reason:"receipts-unreadable"});
      // A competing key can adopt between the initial proof and this lock.
      // Re-start the command before treating a newly foreign copy as missing.
      const priorScopes=new Map(this.ledger.records.map(({receipt})=>[receipt.receiptId,receipt.accountScope]));
      if (scan.records.some(({receipt})=>eligible(receipt,this.accountScope,{library:name}) &&
          priorScopes.get(receipt.receiptId)!==receipt.accountScope)) throw new LibraryBusy();
      const rows = scan.records.filter(row=>row.receipt.retention==="keep" && row.receipt.library===name && row.receipt.accountScope===this.accountScope);
      for (const row of rows) if (row.localPath) this.paths.set(row.receipt.receiptId,row.localPath);
      return await work(rows.map(row=>row.receipt).filter(receipt=>receipt.state!=="deleted"),rows.length>0);
    } finally { lock.close(); }
  }

  async keepIntent(source:Source, name:string, model:string, recording:NonNullable<CopyReceipt["recording"]>, localPath:string) {
    const time = this.now();
    const receipt:CopyReceipt = {...source,receiptId:randomUUID(),operationId:randomUUID(),runId:this.runId,engine:"twelvelabs",operation:"index",
      accountScope:this.accountScope,library:name,model,recording,owned:true,retention:"keep",retentionSource:"named-library",
      createdAt:time,checkedAt:time,deletedAt:null,state:"unconfirmed",step:"index-intent",reason:"creation-unknown",entryState:"unknown",sourceState:"unknown"};
    this.paths.set(receipt.receiptId,localPath);
    await this.write(receipt,false);
    this.copies.push(receipt);
    return receipt;
  }

  static async retryAtStart(
    resolveAccount:(signal:AbortSignal,remainingMs:()=>number)=>Promise<{catalog:ScratchReceipts;request:Request}|undefined>,
    tell:(message:string)=>Promise<void>, now:()=>string,
  ):Promise<CleanupCall|undefined> {
    const controller = new AbortController();
    const {signal} = controller;
    const deadline = performance.now()+startupRetryMs;
    const call:CleanupCall = {role:"cleanup",engine:"twelvelabs",model:null,material:"none",bytes:0,
      copies:0,sentExtent:null,inferenceWindow:null,utc:now(),state:"attempted",result:"failed"};
    let confirmed = 0;
    let contacted = false;
    const attempt = async () => {
      const account = await resolveAccount(signal,()=>Math.max(1,Math.ceil(deadline-performance.now())));
      signal.throwIfAborted();
      if (!account) return;
      const groups = account.catalog.retryGroups;
      const kept = account.catalog.pendingKept;
      call.copies = groups.flat().filter(r=>r.reason !== "multipart-unfinished" && (r.assetId || r.taskId)).length + kept.length;
      if (!call.copies) return;
      await tell(`Retrying deletion of ${call.copies} Twelve Labs ${kept.length ? "receipted" : "scratch"} ${call.copies === 1 ? "copy" : "copies"}. No material is sent.`);
      const request:Request = (path,init) => {
        signal.throwIfAborted();
        contacted = true;
        return account.request(path,{...init,signal});
      };
      for (const pending of kept) {
        signal.throwIfAborted();
        await account.catalog.withLibrary(pending.library!,async rows=>{
          signal.throwIfAborted();
          const row=rows.find(r=>r.receiptId===pending.receiptId && r.owned && r.step==="delete");
          if (!row) return;
          row.reason=await removeKept(row,request,now());
          signal.throwIfAborted();
          row.checkedAt=now();
          if (row.reason===null) { row.state="deleted"; row.deletedAt=row.checkedAt; }
          await account.catalog.write(row,false,signal);
          if (!row.reason) confirmed++;
        });
      }
      for (const group of groups) {
        await account.catalog.cleanup(group,request,{signal,confirmed:()=>{confirmed++;}});
      }
    };

    let timer:ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_,reject)=>{
      timer = setTimeout(()=>{ controller.abort(); reject(signal.reason); },startupRetryMs);
    });
    try {
      await Promise.race([attempt(),timeout]);
      if (!call.copies) return;
      if (confirmed !== call.copies) call.reason = "retry-unconfirmed";
    } catch {
      call.reason = signal.aborted ? "retry-timeout" : "retry-unavailable";
    } finally {
      clearTimeout(timer);
    }
    call.state = contacted ? (signal.aborted ? "unknown" : "sent") : "attempted";
    call.result = !call.reason ? "complete" : confirmed ? "partial" : "failed";
    return call;
  }

  async intent(source:Source, operation:CopyReceipt["operation"]) {
    if (this.unresolved.has(operation+"-"+source.sentSha256))
      throw new ContractError("PROVIDER_UNREACHABLE","A previous scratch creation is unconfirmed.",{engine:"twelvelabs",phase:operation,reason:"network"});
    const time = this.now();
    const receipt:CopyReceipt = {...source,receiptId:randomUUID(),operationId:randomUUID(),runId:this.runId,engine:"twelvelabs",
      operation,accountScope:this.accountScope,owned:true,retention:"run",retentionSource:"default",
      createdAt:time,checkedAt:time,deletedAt:null,state:"unconfirmed",reason:"creation-unknown"};
    await this.write(receipt,true);
    this.copies.push(receipt);
    return receipt;
  }
  async refused(receipt:CopyReceipt) {
    receipt.state = "deleted";
    receipt.reason = "create-refused";
    receipt.checkedAt = receipt.deletedAt = this.now();
    await this.write(receipt,false);
  }
  async created(receipt:CopyReceipt, id:unknown) {
    const parsed = remoteId.safeParse(id);
    if (!parsed.success) throw new ContractError("PROVIDER_REFUSED","Invalid creation response.",{engine:"twelvelabs",phase:receipt.operation,reason:"invalid-reply"});
    if (receipt.retention==="keep") {
      Object.assign(receipt,{assetId:parsed.data,sourceState:"present",step:"upload",state:"pending",reason:null});
      await this.write(receipt,false);
      return parsed.data;
    }
    if (receipt.operation === "upload") receipt.assetId = parsed.data;
    else receipt.taskId = parsed.data;
    receipt.state = "pending"; receipt.reason = "cleanup";
    await this.write(receipt,true);
    return parsed.data;
  }
  async saveSession(receipt:CopyReceipt, reply:{upload_id?:unknown;asset_id?:unknown;expires_at?:unknown}) {
    const upload = remoteId.safeParse(reply.upload_id);
    const asset = remoteId.safeParse(reply.asset_id);
    const expiry = z.iso.datetime({offset:true}).safeParse(reply.expires_at);
    if (asset.success || upload.success) {
      if (asset.success) receipt.assetId = asset.data;
      if (upload.success) receipt.uploadId = upload.data;
      if (expiry.success) receipt.expiresAt = expiry.data;
      receipt.state = "pending";
      receipt.reason = "multipart-unfinished";
      await this.write(receipt,true);
    }
    if (reply.expires_at !== undefined && !expiry.success)
      throw new ContractError("PROVIDER_REFUSED","Incomplete multipart session reply.",{engine:"twelvelabs",phase:"upload",reason:"invalid-reply"});
    return {assetId:asset.success ? asset.data : undefined,uploadId:upload.success ? upload.data : undefined};
  }
  async announceHost(receipt:CopyReceipt, host:string) {
    receipt.storageHost = host;
    await this.write(receipt,true);
  }
  private async cleanup(copies:CopyReceipt[],request:Request,retry?:RetryProgress) {
    const tasks = copies.filter(r=>r.operation !== "upload");
    for (const receipt of [...tasks,...copies.filter(r=>r.operation === "upload")]) {
      retry?.signal.throwIfAborted();
      if (receipt.state === "deleted") continue;
      const path = receipt.operation === "upload" && receipt.assetId ? "/assets/"+receipt.assetId :
        receipt.operation !== "upload" && receipt.taskId ? "/analyze/tasks/"+receipt.taskId : undefined;
      const next = {...receipt};
      if (path && receipt.reason !== "multipart-unfinished") {
        try {
          next.reason = await this.remove(receipt,path,request,tasks);
          next.state = next.reason === null ? "deleted" : "pending";
        } catch { next.state = "pending"; next.reason = "unconfirmed-deletion"; }
      }
      retry?.signal.throwIfAborted();
      // A startup retry may only advance durable evidence after confirmed absence.
      if (retry && next.state !== "deleted") continue;
      next.checkedAt = this.now();
      if (next.state === "deleted") next.deletedAt = next.checkedAt;
      await this.write(next,false,retry?.signal);
      Object.assign(receipt,next);
      retry?.confirmed();
    }
  }
  private async remove(receipt:CopyReceipt,path:string,request:Request,tasks:CopyReceipt[]):Promise<CopyReceipt["reason"]> {
    const identity = await request(path);
    if (identity.status === 404) return null;
    if (!identity.ok) return "identity-unconfirmed";
    const resource = await identity.json();
    const owned = receipt.assetId ? resource._id === receipt.assetId && resource.user_metadata?.operationId === receipt.operationId
      : resource.task_id === receipt.taskId && resource.custom_id === receipt.operationId;
    if (!owned) return "identity-unconfirmed";
    if (receipt.operation === "upload") {
      if (tasks.some(r=>r.state !== "deleted")) return "task-pending";
      const lists = [path+"/indexed-assets","/knowledge-stores?asset_id="+receipt.assetId,path+"/entities"];
      for (const list of lists) {
        try {
          const response = await request(list);
          if (!response.ok) return "link-check-unavailable";
          const page = await response.json();
          if (!Array.isArray(page.data) || !page.page_info) return "link-check-unavailable";
          const total = page.page_info.total_results;
          if (page.data.length || (Number.isSafeInteger(total) && total > 0)) return "linked";
          if (total !== 0 || page.page_info.page !== 1 || ![0,1].includes(page.page_info.total_page)) return "link-check-unavailable";
        } catch { return "link-check-unavailable"; }
      }
    }
    const result = await request(path,{method:"DELETE"});
    if (result.status === 404) return null;
    if (!result.ok) return result.status === 409 ? receipt.assetId ? "linked" : "task-pending" : "delete-refused";
    return (await request(path)).status === 404 ? null : "unconfirmed-deletion";
  }
  async finish(request:Request) { await this.cleanup(this.copies.filter(r=>r.retention==="run" && r.owned), request); }
}
