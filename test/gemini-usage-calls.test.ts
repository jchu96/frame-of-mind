import { expect, it, vi } from "vitest";
import { Modality } from "@google/genai";
import { GeminiVideoAnalyzer } from "../src/adapters/gemini.js";
import { JobProviderTransport } from "../src/adapters/job-provider-transport.js";
import { ProviderStatusConflictError } from "../src/adapters/gemini-error-class.js";
import { UsageCallRecorder, usageCallsSchema } from "../src/domain/usage-calls.js";

const file = {uri:"https://example.test/file", mimeType:"audio/aac"};
const usageMetadata = {promptTokenCount:6, totalTokenCount:9, cachedContentTokenCount:0, thoughtsTokenCount:1,
  promptTokensDetails:[{modality:Modality.IMAGE,tokenCount:1},{modality:Modality.VIDEO,tokenCount:2},{modality:Modality.AUDIO,tokenCount:3}]};
const counts = {promptTokens:6,outputTokens:3,totalTokens:9};
const valid = {text:'{"segments":[]}', usageMetadata};

it("keeps one call across a 503 resend and a repair and reconciles every pass", async () => {
  const recorder = new UsageCallRecorder();
  let now = 1;
  const send = vi.fn().mockRejectedValueOnce(new ProviderStatusConflictError(503))
    .mockResolvedValueOnce({...valid,text:"invalid"}).mockResolvedValueOnce(valid)
    .mockResolvedValueOnce({...valid,text:'{"seconds":27}'});
  const analyzer = new GeminiVideoAnalyzer("fixture","gemini-test",{usageCalls:recorder,
    sleep:async () => { now += 1000; }, now:() => now, generateContent:async p => { now += 5; return send(p); }});
  await analyzer.transcribe(file);
  await analyzer.probeClipClock(file);
  const entries = usageCallsSchema.parse(recorder.finish());
  expect(entries.map(e => [e.call,e.attempt,e.resendReason,e.result,e.status,e.durationMs])).toEqual([
    [1,1,undefined,"refused",503,5],[1,2,"status","reply",undefined,5],
    [1,3,"repair","reply",undefined,5],[2,1,undefined,"reply",undefined,5],
  ]);
  expect(send).toHaveBeenCalledTimes(4);
  expect(entries[1]?.usage).toEqual({...counts,cachedTokens:0,thoughtsTokens:1,
    promptByKind:[{kind:"picture",tokens:3},{kind:"sound",tokens:3}]});
  for (const [pass,total] of Object.entries(analyzer.measuredUsageByPass()!)) {
    const rows = entries.filter(e => e.pass === pass);
    for (const key of ["promptTokens","outputTokens","totalTokens"] as const) {
      expect(rows.reduce((n,e) => n + (e.usage?.[key] ?? 0),0)).toBe(total[key]);
    }
  }
});

it("keeps a reply with no usage in send order without changing the measured sum", async () => {
  const utc = "2026-01-01T00:00:00.000Z";
  const recorder = new UsageCallRecorder(() => utc);
  const send = vi.fn().mockResolvedValueOnce({text:valid.text}).mockResolvedValueOnce(valid);
  const analyzer = new GeminiVideoAnalyzer("fixture","gemini-test",{usageCalls:recorder,now:()=>0,generateContent:send});
  await analyzer.transcribe(file);
  await analyzer.transcribe(file);
  const entries = recorder.finish()!;
  expect(entries[0]).toEqual({utc, call:1, attempt:1, pass:"transcript",engine:"gemini",model:"gemini-test",durationMs:0,result:"reply"});
  expect(entries[1]).toMatchObject({utc,call:2,attempt:1,result:"reply",usage:counts});
  expect(analyzer.measuredUsageByPass()).toEqual({transcript:counts});
  expect(analyzer.usageSnapshot()).toBeUndefined();
});

it("records a statusless provider error as no-reply",async () => {
  const recorder = new UsageCallRecorder();
  const analyzer = new GeminiVideoAnalyzer("fixture","gemini-test",{usageCalls:recorder,
    generateContent:async () => { throw new SyntaxError("invalid body"); }});
  await expect(analyzer.probeClipClock(file)).rejects.toThrow();
  expect(recorder.finish()).toMatchObject([{call:1,result:"no-reply"}]);
});

it("times admitted job sends from fetch and omits a local grant refusal",async () => {
  let now = 0;
  const recorder = new UsageCallRecorder(() => new Date(now).toISOString());
  const job = new JobProviderTransport(1,16,"provider",() => { now += 5; },
    () => { throw new Error("unexpected upload"); },undefined,async () => { now += 10; });
  const fetch = vi.fn(async () => {
    now += 7;
    return Response.json({candidates:[{content:{role:"model",parts:[{text:valid.text}]}}],usageMetadata});
  });
  vi.stubGlobal("fetch",fetch);
  try {
    const analyzer = new GeminiVideoAnalyzer("fixture","gemini-test",{jobTransport:job,usageCalls:recorder,now:()=>now});
    await analyzer.transcribe(file);
    await expect(analyzer.transcribe(file)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(recorder.finish()).toMatchObject([{call:1,attempt:1,utc:new Date(15).toISOString(),durationMs:7,result:"reply",usage:counts}]);
  } finally { vi.unstubAllGlobals(); }
});
