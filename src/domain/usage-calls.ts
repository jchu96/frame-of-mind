import { z } from "zod";
import { usagePassSchema } from "./token-usage.js";

const count = z.int().nonnegative();
const usage = z.strictObject({
  promptTokens: count, outputTokens: count, totalTokens: count,
  cachedTokens: count.optional(), thoughtsTokens: count.optional(),
  promptByKind: z.array(z.strictObject({kind: z.enum(["picture", "sound", "text"]), tokens: count})).max(3).optional(),
});

const entry = z.strictObject({
  call: z.int().positive(), attempt: z.int().positive(),
  resendReason: z.enum(["status", "no-reply", "repair"]).optional(),
  pass: usagePassSchema, engine: z.enum(["gemini", "twelvelabs"]), model: z.string().min(1),
  utc: z.iso.datetime(), durationMs: count, result: z.enum(["reply", "refused", "no-reply"]),
  status: z.int().min(100).max(599).optional(), candidateId: z.string().min(1).optional(), usage: usage.optional(),
}).refine(e => (e.attempt > 1) === (e.resendReason !== undefined))
  .refine(e => e.status === undefined || e.result === "refused")
  .refine(e => e.usage === undefined || e.result === "reply")
  .refine(e => e.candidateId === undefined || e.pass === "detail");

export const usageCallsSchema = z.array(entry).max(16_384);
export type UsageCall = z.infer<typeof entry>;
export type RequestUsage = z.infer<typeof usage>;
type Outcome = Pick<UsageCall, "result" | "status" | "usage">;
type Identity = Pick<UsageCall, "model" | "engine" | "pass" | "candidateId">;
export type ResendReason = NonNullable<UsageCall["resendReason"]>;
export type LogicalCall = ReturnType<UsageCallRecorder["logicalCall"]>;

export class UsageCallRecorder {
  private calls = 0;
  private readonly entries: UsageCall[] = [];
  private readonly pending = new Set<() => void>();
  private closed = false;

  constructor(private readonly utc = () => new Date().toISOString()) {}

  logicalCall(identity: Identity, now = () => performance.now()) {
    let call: number | undefined;
    let attempt = 0;
    return (resendReason?: ResendReason) => {
      if (this.closed) return;
      call ??= ++this.calls;
      const start = now();
      const row: UsageCall = {...identity, call, attempt: ++attempt, utc: this.utc(),
        ...(attempt > 1 && {resendReason}), durationMs: 0, result: "no-reply"};
      this.entries.push(row);
      const finish = (outcome: Outcome) => {
        if (this.pending.delete(close)) Object.assign(row, outcome, {durationMs: Math.max(0, Math.round(now() - start))});
      };
      const close = () => finish({result: "no-reply"});
      this.pending.add(close);
      return finish;
    };
  }

  /** Seal at publication. A late response cannot revise a failed run. */
  finish() {
    this.closed = true;
    for (const close of this.pending) close();
    if (!this.entries.length) return undefined;
    const total = this.entries.reduce((sum, row) => sum + (row.engine === "gemini" ? row.usage?.totalTokens ?? 0 : 0), 0);
    if (!Number.isSafeInteger(total)) for (const row of this.entries) delete row.usage;
    return this.entries;
  }
}
