import { recordingSchema } from "./candidates.js";
import { boundSchema } from "./source-bound.js";
import { z } from "zod";

export const remoteId = z.string().regex(/^[0-9a-f]{24}$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const copyReceipt = z.strictObject({
  receiptId:z.uuid(), operationId:z.uuid(), runId:z.string(), engine:z.literal("twelvelabs"),
  operation:z.enum(["upload","propose","grade","index"]), accountScope:hash, recordingSha256:hash, sentSha256:hash,
  sentSpan:z.tuple([z.string(),z.string()]), owned:z.boolean(), retention:z.enum(["run","keep"]),
  retentionSource:z.enum(["default","named-library"]), assetId:remoteId.optional(), taskId:remoteId.optional(),
  uploadId:remoteId.optional(), expiresAt:z.iso.datetime({offset:true}).optional(), storageHost:z.string().max(260).optional(),
  createdAt:z.iso.datetime(), checkedAt:z.iso.datetime(), deletedAt:z.iso.datetime().nullable(),
  state:z.enum(["kept","pending","unconfirmed","deleted"]),
  library:z.string().optional(), model:z.string().optional(), recording:recordingSchema.optional(),
  indexId:remoteId.optional(), indexedAssetId:remoteId.optional(), indexExpiresAt:z.iso.datetime({offset:true}).nullable().optional(),
  entryState:z.enum(["unknown","indexing","ready","absent","expired","failed"]).optional(),
  sourceState:z.enum(["unknown","present","absent"]).optional(),
  step:z.enum(["index-intent","upload-intent","upload","entry-intent","index","delete"]).optional(),
  reason:z.enum(["creation-unknown","create-refused","identity-unconfirmed","cleanup","linked","link-check-unavailable","delete-refused","task-pending","unconfirmed-deletion","multipart-unfinished","index-failed"]).nullable(),
});
export const evidenceKind = z.enum(["picture","sound","words"]);
export type EvidenceKind = z.infer<typeof evidenceKind>;
export const searchReceipt = z.strictObject({
  queries:z.array(z.strictObject({ordinal:z.int().positive(),budget:z.int().positive(),evidenceKinds:z.array(evidenceKind),
    returned:z.int().nonnegative(),kept:z.int().nonnegative(),gradedWindows:z.int().nonnegative()})),
  omittedByLimit:z.int().nonnegative(),
  windows:z.array(z.strictObject({candidateId:z.string(),members:z.array(z.strictObject({id:z.string(),rank:z.int().positive()}))})),
});
export type SearchReceipt = z.infer<typeof searchReceipt>;
export type CopyReceipt = z.infer<typeof copyReceipt>;
const modelCall = z.strictObject({
  role:z.enum(["proposer","grader"]), engine:z.enum(["gemini","twelvelabs"]), model:z.string(),
  material:z.string(), sentExtent:z.tuple([z.number(),z.number().nullable()]),
  inferenceWindow:z.tuple([z.number(),z.number().nullable()]), bytes:z.int().nonnegative().optional(),
  utc:z.iso.datetime(), state:z.enum(["attempted","sent","unknown"]), result:z.enum(["complete","partial","failed"]),
  sentStillTimes:z.array(boundSchema).max(3).optional(),
  reason:z.string().optional(),
});
const cleanupCall = modelCall.extend({
  role:z.literal("cleanup"), engine:z.literal("twelvelabs"), model:z.null(), material:z.literal("none"),
  bytes:z.literal(0), copies:z.int().nonnegative(), sentExtent:z.null(), inferenceWindow:z.null(),
});
export const engineCall = z.union([modelCall,cleanupCall]);
export type CleanupCall = z.infer<typeof cleanupCall>;
export type EngineCall = z.infer<typeof engineCall>;
export const engineRunFields = {
  search:searchReceipt.optional(), library:z.array(copyReceipt).optional(), engineCalls:z.array(engineCall).optional(),
  indexWait:z.strictObject({limitSeconds:z.int().positive(),elapsedMs:z.int().nonnegative()}).optional(),
};
