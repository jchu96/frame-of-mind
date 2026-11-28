import { ContractError } from "../domain/contract-error.js";
import { AsyncLocalStorage } from "node:async_hooks";

const transfers = new AsyncLocalStorage<{started: boolean; source?: Record<string, unknown>}>();

/** One command owns the history of all its uploads, including calibration and retries. */
export function withMediaTransfer<T>(work: () => Promise<T>): Promise<T> {
  const run = async () => {
    try { return await work(); }
    catch (error) {
      const details = preparationDetails(undefined,error);
      if (details && error instanceof Error) {
        Object.assign(error, {details:{...(error instanceof ContractError && error.details), ...details}});
      }
      throw error;
    }
  };
  return transfers.getStore() ? run() : transfers.run({started:false}, run);
}

export function preparationDetails(source?: Record<string, unknown>, error?:unknown) {
  const transfer = transfers.getStore();
  if (!transfer || transfer.started) return;
  if (source) transfer.source = source;
  // A previous upload can fail indexing even when this command sent no media.
  const phase = error instanceof ContractError && error.details?.reason==="index-failed" ? "index" : "prepare";
  return {...transfer.source,phase,sent:false} as const;
}

export function mediaRequestStarted() {
  const transfer = transfers.getStore();
  if (transfer) transfer.started = true;
}

export function uploadMedia<T>(uploader: {tracksMediaRequests?: boolean; upload(path: string, mime: string): Promise<T>},
  path: string, mime: string) {
  // An opaque transport may send bytes as soon as we call it.
  if (!uploader.tracksMediaRequests) mediaRequestStarted();
  return uploader.upload(path, mime);
}
