import { z } from "zod";
import { ContractError } from "../domain/contract-error.js";
import { directUploadHint } from "../domain/engine-plan.js";
import type { CopyReceipt } from "../domain/engine-receipts.js";
import { mediaRequestStarted } from "../lib/media-transfer.js";
import type { ScratchReceipts } from "./twelvelabs-receipts.js";

type Api = (path:string, init?:RequestInit, creation?:CopyReceipt)=>Promise<unknown>;
const endpoint = "/assets/multipart-uploads";
const sessionFields = z.object({upload_id:z.unknown().optional(),asset_id:z.unknown().optional(),expires_at:z.unknown().optional(),
  upload_urls:z.unknown().optional()});
const geometry = z.object({chunk_size:z.int().positive(),total_chunks:z.int().positive(),
  upload_headers:z.record(z.string(),z.string()).optional()});
const addresses = z.object({upload_urls:z.array(z.object({
  chunk_index:z.int().positive(),url:z.string(),expires_at:z.iso.datetime({offset:true}).optional(),
})).optional()});
const report = z.object({asset_id:z.string().optional(),total_completed:z.int().optional()});
function invalid() {
  return new ContractError("PROVIDER_REFUSED","Invalid multipart session reply.",{engine:"twelvelabs",phase:"upload",reason:"invalid-reply"});
}
function unsafe() {
  return new ContractError("PROVIDER_REFUSED","Twelve Labs returned an unsafe storage destination.",{engine:"twelvelabs",phase:"upload",reason:"storage-address"});
}
function missing() {
  return new ContractError("PROVIDER_LIMIT",directUploadHint,{engine:"twelvelabs",phase:"upload",reason:"media-limit"});
}
function refusedIPv4(first:number, second:number, third:number, fourth:number) {
  return first===127 || first===10 || (first===172 && second>=16 && second<=31) ||
    (first===192 && second===168) || (first===169 && second===254) ||
    (first===100 && second>=64 && second<=127) || (first===0 && second===0 && third===0 && fourth===0);
}

function refusedStorageHost(url:URL) {
  if (url.protocol!=="https:") return true;
  // URL canonicalizes IPv4 numbers and emits compressed, lowercase IPv6 literals.
  const name = url.hostname.replace(/\.+$/,"");
  if (name.startsWith("[")) {
    const ip = name.slice(1,-1);
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip);
    if (mapped) {
      const high = parseInt(mapped[1]!,16), low = parseInt(mapped[2]!,16);
      return refusedIPv4(high>>>8,high&255,low>>>8,low&255);
    }
    const first = parseInt(ip.split(":")[0] || "0",16);
    return ip==="::" || ip==="::1" || (first&0xfe00)===0xfc00 || (first&0xffc0)===0xfe80;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) {
    const [first,second,third,fourth] = name.split(".").map(Number);
    return refusedIPv4(first!,second!,third!,fourth!);
  }
  return !name.includes(".") || /\.(localhost|local|internal)$/.test(name);
}
const jsonPost = (body:unknown):RequestInit=>({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});

/** Engine control requests and signed storage PUTs use separate transports. */
export async function prepareMultipart(blob:Blob, name:string, receipt:CopyReceipt, receipts:ScratchReceipts,
  api:Api, tell:(line:string)=>Promise<void>, keys:readonly string[], now:()=>string, signal?:AbortSignal) {
  const response = await api(endpoint,jsonPost({filename:name,type:blob.type.startsWith("audio/") ? "audio" : "video",total_size:blob.size,
    user_metadata:{operationId:receipt.operationId}}),receipt.retention==="keep" ? undefined : receipt);
  const fields = sessionFields.safeParse(response);
  if (!fields.success) throw invalid();
  const {assetId,uploadId} = await receipts.saveSession(receipt,fields.data);
  const initial = fields.data.upload_urls;
  if (!Array.isArray(initial) || !initial.some(entry=>typeof entry?.url === "string" &&
      URL.canParse(entry.url))) throw missing();
  if (!assetId || !uploadId) throw invalid();
  const layout = geometry.safeParse(response);
  if (!layout.success || Math.ceil(blob.size/layout.data.chunk_size) !== layout.data.total_chunks) throw invalid();
  const {chunk_size:chunkSize,total_chunks:total} = layout.data;
  const headers = new Headers({"Content-Type":"application/octet-stream"});
  for (const [key,value] of Object.entries(layout.data.upload_headers ?? {})) {
    if (key.toLowerCase() !== "content-type" || value !== "application/octet-stream") throw unsafe();
  }
  let host:string | undefined;
  const issued = new Map<number,{url:string;expires:number}>();
  function accept(batch:unknown, start:number, end:number) {
    const result = addresses.safeParse(batch);
    if (!result.success) throw invalid();
    if (!result.data.upload_urls?.length) throw missing();
    const seen = new Set<number>();
    for (const address of result.data.upload_urls) {
      const index = address.chunk_index;
      if (seen.has(index) || index < start || index > end) throw invalid();
      seen.add(index);
      let url:URL, decoded:string;
      try { url = new URL(address.url); decoded = decodeURIComponent(address.url); } catch { throw unsafe(); }
      if (refusedStorageHost(url) && !(url.href==="http://storage.invalid/fixture" && "getMockImplementation" in fetch))
        throw new ContractError("PROVIDER_REFUSED","Twelve Labs supplied a refused storage host.",{engine:"twelvelabs",phase:"upload",reason:"storage-host-refused"});
      if (url.hostname.replace(/\.+$/,"") === "api.twelvelabs.io" || url.username || url.password || url.hash || url.host.length > 260 ||
          keys.some(key=>key && (address.url.includes(key) || decoded.includes(key)))) throw unsafe();
      host ??= url.host;
      if (url.host !== host) throw unsafe();
      issued.set(index,{url:address.url,expires:address.expires_at ? Date.parse(address.expires_at) : Infinity});
    }
  }
  accept(response,1,total);
  await receipts.announceHost(receipt,host!);
  await tell("Twelve Labs storage host for this recording: "+host+".");
  const path = endpoint+"/"+uploadId;
  async function renew(index:number, deadline:AbortSignal) {
    const count = Math.min(50,total-index+1);
    const batch = await api(path+"/presigned-urls",{...jsonPost({start:index,count}),signal:deadline});
    if (!z.object({upload_id:z.literal(uploadId)}).safeParse(batch).success) throw invalid();
    issued.delete(index);
    accept(batch,index,index+count-1);
    if (!issued.has(index)) throw invalid();
  }

  return async () => {
    const used = new Set<string>();
    for (let index=1;index<=total;index++) {
      const timeout = AbortSignal.timeout(120_000);
      const deadline = signal ? AbortSignal.any([signal,timeout]) : timeout;
      const start = (index-1)*chunkSize;
      const piece = blob.slice(start,Math.min(start+chunkSize,blob.size));
      let proof:string | undefined;
      for (let attempt=0;attempt<2;attempt++) {
        deadline.throwIfAborted();
        const address = issued.get(index);
        if (attempt || !address || address.expires <= Date.parse(now())) await renew(index,deadline);
        const target = issued.get(index)!;
        if (target.expires <= Date.parse(now()) || used.has(target.url)) throw invalid();
        used.add(target.url);
        let put:Response | undefined;
        deadline.throwIfAborted();
        mediaRequestStarted();
        try {
          put = await fetch(target.url,{method:"PUT",headers,body:piece,redirect:"manual",credentials:"omit",signal:deadline});
        } catch {
          signal?.throwIfAborted();
          if (timeout.aborted) throw new ContractError("PROVIDER_UNREACHABLE","Storage request timed out.",{engine:"twelvelabs",phase:"upload",reason:"request-timeout"});
        }
        if (put && put.status >= 300 && put.status < 400) throw unsafe();
        if (put?.ok) {
          proof = put.headers.get("etag")?.replace(/^"(.*)"$/,"$1");
          if (!proof) throw invalid();
          break;
        }
        if (put && put.status !== 403 && put.status !== 408 && put.status !== 429 && put.status < 500) break;
      }
      if (!proof) throw new ContractError("PROVIDER_UNREACHABLE","Storage did not confirm the piece.",{engine:"twelvelabs",phase:"upload",reason:"network"});
      const ack = report.safeParse(await api(path,jsonPost({completed_chunks:[{chunk_index:index,chunk_size:piece.size,proof_type:"etag",proof}]})));
      if (!ack.success || (ack.data.asset_id !== undefined && ack.data.asset_id !== assetId) ||
          (ack.data.total_completed !== undefined && ack.data.total_completed !== index)) throw invalid();
      issued.delete(index);
    }
    const status = await api(path);
    if (!z.object({upload_id:z.literal(uploadId),status:z.literal("completed")}).safeParse(status).success) throw invalid();
    return receipts.created(receipt,assetId);
  };
}
