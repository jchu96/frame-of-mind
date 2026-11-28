// Resource identity always starts with the private receipt. Listing the index
// establishes search scope, but does not grant ownership of its other entries.
import { z } from "zod";
import { remoteId, type CopyReceipt } from "../domain/engine-receipts.js";
import { ContractError } from "../domain/contract-error.js";

export const MARENGO_MODEL = "marengo3.0";
export type LibraryRequest = (path:string,init?:RequestInit)=>Promise<Response>;
export const jsonPost = (body:unknown):RequestInit => ({
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
});
export const entryPath = (r:CopyReceipt) => "/indexes/"+r.indexId+"/indexed-assets/"+r.indexedAssetId;
export function indexEntryState(status:unknown):"ready"|"failed"|"indexing"|"unknown" {
  switch (status) {
    case "ready": return "ready";
    case "failed": return "failed";
    case "pending":
    case "queued":
    case "indexing":
    case "validating": return "indexing";
    default: return "unknown";
  }
}

export const indexFailedMessage = "The provider could not index this recording. Delete it from the library and add it again, or analyse the file on its own with analyze --video FILE.";
export function indexFailed() {
  return new ContractError("PROVIDER_REFUSED",indexFailedMessage,{engine:"twelvelabs",phase:"index",reason:"index-failed"});
}

export function invalidLibraryReply() {
  return new ContractError("PROVIDER_REFUSED","Twelve Labs returned an unverified library resource.",{engine:"twelvelabs",phase:"index",reason:"invalid-reply"});
}
export const indexDetails = z.object({
  _id:remoteId,index_name:z.string(),expires_at:z.iso.datetime({offset:true}).nullish(),
  models:z.array(z.object({model_name:z.string(),model_options:z.array(z.string())})),
});
export async function inspectResources(row:CopyReceipt, request:LibraryRequest, now:string) {
  row.checkedAt = now;
  row.sourceState = "unknown";
  row.entryState = "unknown";
  if (row.assetId) {
    try {
      const response = await request("/assets/"+row.assetId);
      if (response.status===404) row.sourceState="absent";
      else if (response.ok) {
        const value = await response.json();
        if (value?._id===row.assetId && value.user_metadata?.operationId===row.operationId) row.sourceState="present";
      }
    } catch { /* The entry can still be checked when the source is unreachable. */ }
  }
  if (!row.indexId) return;
  try {
    const response = await request("/indexes/"+row.indexId);
    if (response.status===404) {
      row.entryState = row.indexExpiresAt && Date.parse(row.indexExpiresAt)<=Date.parse(now) ? "expired" : "absent";
      return;
    }
    if (!response.ok) return;
    const index = indexDetails.safeParse(await response.json());
    if (!index.success || index.data._id!==row.indexId || index.data.index_name!==row.library ||
        !index.data.models.some(m=>m.model_name===row.model)) return;
    if (index.data.expires_at!==undefined) row.indexExpiresAt=index.data.expires_at;
    if (!row.indexedAssetId) return true;
    const entry = await request(entryPath(row));
    if (entry.status===404) row.entryState="absent";
    else if (entry.ok) {
      const value = await entry.json();
      if (value?._id!==row.indexedAssetId || value.asset_id!==row.assetId) return;
      row.entryState=indexEntryState(value.status);
    }
    return true;
  } catch { /* An unreadable entry stays unknown regardless of the source observation. */ }
}

async function foreignLink(row:CopyReceipt, request:LibraryRequest, allowOwnEntry:boolean) {
  const asset = "/assets/"+row.assetId;
  for (const path of [asset+"/indexed-assets","/knowledge-stores?asset_id="+row.assetId,asset+"/entities"]) {
    const response = await request(path);
    if (!response.ok) return "link-check-unavailable";
    const page = await response.json();
    if (!Array.isArray(page?.data) || page.page_info?.page!==1 || ![0,1].includes(page.page_info.total_page)
      || page.page_info.total_results!==page.data.length) return "link-check-unavailable";
    for (const link of page.data) {
      if (!(allowOwnEntry && path===asset+"/indexed-assets" && link?._id===row.indexedAssetId && link.index?._id===row.indexId))
        return "linked";
    }
  }
  return null;
}

export async function removeKept(row:CopyReceipt, request:LibraryRequest, now:string) {
  if (!row.owned || row.retention!=="keep" || !row.assetId) return "identity-unconfirmed";
  await inspectResources(row,request,now);
  if (row.sourceState==="unknown" || row.entryState==="unknown") return "identity-unconfirmed";
  if (row.entryState==="ready" || row.entryState==="indexing" || row.entryState==="failed") {
    if (row.sourceState!=="present") return "identity-unconfirmed";
    const blocked = await foreignLink(row,request,true);
    if (blocked) return blocked;
    const deleted = await request(entryPath(row),{method:"DELETE"});
    if (!deleted.ok && deleted.status!==404) return "delete-refused";
    if ((await request(entryPath(row))).status!==404) return "unconfirmed-deletion";
    row.entryState = "absent";
  }
  if (row.sourceState==="present") {
    const blocked = await foreignLink(row,request,false);
    if (blocked) return blocked;
    const path = "/assets/"+row.assetId;
    const removed = await request(path,{method:"DELETE"});
    if (!removed.ok && removed.status!==404) return removed.status===409 ? "linked" : "delete-refused";
    if ((await request(path)).status!==404) return "unconfirmed-deletion";
    row.sourceState="absent";
  }
  return null;
}
