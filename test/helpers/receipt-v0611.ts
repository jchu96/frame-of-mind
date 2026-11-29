// Released v0.6.11 receipt contract used by the older reader.
import { recordingSchema } from "../../src/domain/candidates.js";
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
