import { AsyncLocalStorage } from "node:async_hooks";
import type { JobProviderTransport } from "./job-provider-transport.js";
import { ContractError } from "../domain/contract-error.js";
import { GoogleGenAI } from "@google/genai";
import {
  classifyTransportFailure, evidencedFault, ProviderEvidenceError, hasConflictingProviderStatus,
  ProviderStatusConflictError,
} from "./gemini-error-class.js";

/** Per-invocation dispatch callback. Concurrent generations may reach fetch out of order. */
export const generationDispatch = new AsyncLocalStorage<() => void>();

/**
 * @google/genai 2.21.0 has no public fetch hook and stringifies error envelopes
 * into ApiError.message. This per-client compatibility seam intercepts its
 * existing JSON read before that lossy conversion; it never reads message text
 * or changes global fetch. Real-SDK refusal tests pin the private apiCall seam.
 * Replace this shim with HttpOptions.fetch when adopting an SDK that supports it.
 */
export class StatusAwareGeminiClient extends GoogleGenAI {
  constructor(apiKey: string, timeout: number, job?: JobProviderTransport) {
    super({ apiKey, ...(job && {vertexai: false}), httpOptions: { timeout } });
    const transport = this.apiClient as unknown as {
      apiCall: (...args: unknown[]) => Promise<Response>;
    };
    if (typeof transport.apiCall !== "function") {
      throw new Error("Gemini SDK error transport hook is unavailable.");
    }
    const apiCall = transport.apiCall.bind(this.apiClient);
    transport.apiCall = async (...args) => {
      const callerSignal = args[4] as AbortSignal | undefined;
      let response: Response;
      try {
        if (job) {
          const [url, init, , deadline, signal] = args as [string, RequestInit, unknown, number, AbortSignal?];
          const timeoutSignal = AbortSignal.timeout(deadline || timeout);
          response = await job.fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal }, generationDispatch.getStore());
        } else {
          if (!callerSignal?.aborted) generationDispatch.getStore()?.();
          response = await apiCall(...args);
        }
      }
      catch (error) {
        // The SDK's per-attempt deadline aborts fetch without a TimeoutError.
        // A caller's explicit cancellation uses the same exception name.
        const deadlineExpired = error instanceof Error && error.name === "AbortError" && !callerSignal?.aborted;
        if (deadlineExpired || classifyTransportFailure(error).fault === "PROVIDER_UNREACHABLE") {
          throw new ContractError("PROVIDER_UNREACHABLE", "Gemini gave no response.");
        }
        throw error;
      }
      if (!response.ok && response.headers.get("content-type")?.includes("application/json")) {
        const readJson = response.json.bind(response);
        response.json = async () => {
          const body: unknown = await readJson();
          if (hasConflictingProviderStatus(response.status, body)) {
            throw new ProviderStatusConflictError(response.status);
          }
          const code = evidencedFault(body);
          if (code) throw new ProviderEvidenceError(response.status, code);
          return body;
        };
      }
      return response;
    };
  }
}
