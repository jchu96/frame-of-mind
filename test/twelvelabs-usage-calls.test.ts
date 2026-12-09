import { expect, it, vi } from "vitest";
import { TwelveLabs, twelveTransport } from "../src/adapters/twelvelabs.js";
import { ScratchReceipts } from "../src/adapters/twelvelabs-receipts.js";
import { RangeClock } from "../src/domain/range-clock.js";
import { UsageCallRecorder } from "../src/domain/usage-calls.js";
import { builtInRecipe } from "../src/recipes/index.js";

it.each([
  ["poll-503","refused",503], ["poll-408","refused",408], ["failed","refused",undefined],
  ["canceled","refused",undefined], ["network","no-reply",undefined], ["unreadable","no-reply",undefined],
  ["bad-content","reply",undefined], ["output-only","reply",undefined],
] as const)("accounts once for an analyze task ending in %s", async (ending,result,status) => {
  const now = () => "2026-01-01T00:00:00.000Z";
  const recorder = new UsageCallRecorder(now);
  const receipts = new ScratchReceipts({readable:true,path:"unused",records:[]},"fixture","fixture",now);
  vi.spyOn(receipts,"write").mockResolvedValue();
  const sha = "a".repeat(64);
  const asset = await receipts.intent({recordingSha256:sha,sentSha256:sha,sentSpan:["0","250"]},"upload");
  asset.assetId = "a".repeat(24);
  const task = "b".repeat(24);
  let operation: string;
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      operation = JSON.parse(String(init.body)).custom_id;
      return Response.json({task_id:task});
    }
    if (status) return Response.json({}, {status});
    if (ending === "network") throw new TypeError("no connection");
    if (ending === "unreadable") return new Response("{");
    return Response.json({task_id:task,custom_id:operation,status:result === "reply" ? "ready" : ending,
      result:{data:"{",usage:ending === "output-only" ? {output_tokens:3} : {input_tokens:0,output_tokens:3}}});
  });
  vi.stubGlobal("fetch",fetch);
  try {
    const clock = RangeClock.resolve({unit:"frames",rate:{num:25,den:1},length:250n},{});
    const engine = new TwelveLabs(twelveTransport("fixture"),receipts,{path:"unused",mime:"video/mp4",bytes:1,duration:10,sha,sentSha:sha,clock},
      "flat",1,now,async()=>{},async()=>{},()=>{},undefined,undefined,undefined,undefined,1,recorder);
    await expect(engine.gradeEntry(asset,()=>{}, {candidateId:"row-1",start:"00:00:01",end:"00:00:03",summary:""},
      undefined,builtInRecipe("decisions"))).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    const entries = recorder.finish();
    expect(entries).toMatchObject([{call:1,attempt:1,engine:"twelvelabs",pass:"detail",candidateId:"row-1",result,utc:now()}]);
    expect(entries?.[0]?.status).toBe(status);
    expect(entries?.[0]?.usage).toEqual(ending === "bad-content" ? {promptTokens:0,outputTokens:3,totalTokens:3} : undefined);
  } finally { vi.unstubAllGlobals(); }
});
