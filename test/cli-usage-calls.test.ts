import { Command } from "commander";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { program } from "../src/cli-main.js";
import { runCli } from "../src/cli-contract.js";
import { GeminiVideoAnalyzer } from "../src/adapters/gemini.js";
import { usageCallsSchema } from "../src/domain/usage-calls.js";
import { runFailureManifestSchema } from "../src/domain/run-failure.js";
import * as analysis from "../src/services/analyze.js";
import { fixtureSource } from "./helpers/source-clock.js";
import { validateCliDocument } from "./helpers/cli-schema.js";

const roots: string[] = [];
const priorExit = process.exitCode;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = priorExit;
  await Promise.all(roots.splice(0).map(root => rm(root,{recursive:true,force:true})));
});

const counts = {promptTokens:2,outputTokens:1,totalTokens:3};
const usageMetadata = {promptTokenCount:2,totalTokenCount:3};
const detail = {text:JSON.stringify({accepted:true,kind:"event",title:"Event",summary:"An event."}),usageMetadata};
const moments = [1,3].map(s => ({start:"00:00:0"+s,end:"00:00:0"+(s+1),kind:"event",summary:"Event",importance:"high"}));

async function command(mode: "failure" | "cancel" | "repair", measured = true) {
  const root = await mkdtemp(join(tmpdir(),"usage-calls-"));
  roots.push(root);
  const video = join(root,"fixture.mp4");
  const output = join(root,"runs");
  await writeFile(video,"fixture");
  vi.stubEnv("GEMINI_API_KEY","fixture");
  vi.stubEnv("SENTRY_DSN","");
  let time = 0;
  let release!: () => void;
  const late = new Promise<void>(resolve => { release = resolve; });
  let firstDone!: () => void;
  const first = new Promise<void>(resolve => { firstDone = resolve; });
  let pending: Promise<unknown> | undefined;
  const service = new analysis.AnalysisOrchestrator({
    createContextSource() { throw new Error("unexpected context"); },
    withSourceRecording:fixtureSource(()=>10),probeDurationSeconds:async()=>10,
    extractScreenshot:async()=>false, sleep:async()=>{},
    createAnalyzer(key,_options,usageCalls) {
      let sends = 0;
      const adapter = new GeminiVideoAnalyzer(key,"gemini-test",{usageCalls, now:()=>time, sleep:async()=>{},
        generateContent:async () => {
          const n = ++sends;
          if (mode === "repair" && n === 1) throw Object.assign(new Error("busy"), {status:503});
          if (mode === "repair" && n === 2) return {text:"invalid", usageMetadata};
          if (n === (mode === "repair" ? 3 : 1)) {
            if (mode === "cancel") process.emit("SIGINT");
            return {text:JSON.stringify({matchNotes:"fixture",moments}),...(measured && {usageMetadata})};
          }
          if (mode === "failure" && n === 3) await late;
          return detail;
        }});
      return {
        model:adapter.model,upload:async()=>({name:"files/fixture",uri:"https://example.test/file",mimeType:"video/mp4"}),
        delete:async()=>{}, index:adapter.index.bind(adapter), measuredUsageByPass:()=>adapter.measuredUsageByPass(),
        async interrogate(...args) {
          const reply = adapter.interrogate(...args);
          if (mode !== "failure") return reply;
          if (sends === 2) {
            try { return await reply; } finally { firstDone(); }
          }
          // The caller's deadline expires while the provider still owns the request.
          pending = reply;
          await first;
          time = 37;
          throw new Error("deadline while grading");
        },
      };
    },
  });
  vi.spyOn(analysis,"analyzeMeeting").mockImplementation((opts,exec) => service.analyze({...opts,detailConcurrency:2},exec));
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  const stderr = vi.spyOn(process.stderr,"write").mockImplementation(()=>true);
  const cli = new Command().addCommand(program.commands.find(c=>c.name()==="analyze")!);
  try {
    await runCli(cli,["analyze","--source","none","--video",video,"--output",output,"--no-calibrate",
      "--no-derived-transcript","--no-screenshots","--proposer","gemini","--grader","gemini","--json"]);
    return {output,document:validateCliDocument("analyze",stdout.mock.calls.map(([s])=>s).join("")),
      lines:stderr.mock.calls.map(([s])=>String(s)).join("").split("\n")};
  } finally { release(); await pending; }
}

it("publishes reconciled per-pass totals after a 503 resend and a repair", async () => {
  const {document} = await command("repair");
  const manifest = JSON.parse(await readFile(join(document.runFolder,"manifest.json"),"utf8"));
  expect(document.tokenUsage).toEqual(manifest.tokenUsage);
  expect(document).not.toHaveProperty("usageCalls");
  const entries = usageCallsSchema.parse(manifest.usageCalls);
  expect(entries.map(e=>[e.call,e.attempt,e.resendReason])).toEqual([
    [1,1,undefined],[1,2,"status"],[1,3,"repair"],[2,1,undefined],[3,1,undefined],
  ]);
  expect(Object.keys(manifest.tokenUsage).sort()).toEqual(["detail","index"]);
  for (const pass of ["index","detail"]) {
    const sum = {promptTokens:0,outputTokens:0,totalTokens:0};
    for (const e of entries.filter(e=>e.pass===pass && e.engine==="gemini")) {
      for (const key of ["promptTokens","outputTokens","totalTokens"] as const) sum[key] += e.usage?.[key] ?? 0;
    }
    expect(sum).toEqual(manifest.tokenUsage[pass]);
  }
});

it("publishes a detail failure with an open send and includes measured tokens in the CLI error", async () => {
  const {document} = await command("failure");
  const failure = runFailureManifestSchema.parse(JSON.parse(await readFile(join(document.error.details.runFolder,"failure-manifest.json"),"utf8")));
  expect(failure.phase).toBe("detail");
  expect(failure.usageCalls).toMatchObject([
    {call:1,pass:"index",result:"reply",usage:counts},
    {call:2,pass:"detail",result:"reply",usage:counts},
    {call:3,pass:"detail",result:"no-reply",durationMs:37},
  ]);
  expect(failure.usageCalls![2]).not.toHaveProperty("usage");
  expect(failure.usageCalls!.slice(1).map(e=>e.candidateId).sort()).toEqual(["gemini-1","gemini-2"]);
  expect(failure.tokenUsage).toEqual({index:counts,detail:counts});
  expect(document.error.details.tokens).toEqual({promptTokens:4,outputTokens:2,totalTokens:6});
});

it.each([true,false])("cancels without library copies and reports only measured usage (measured=%s)", async measured => {
  const {output,document,lines} = await command("cancel",measured);
  expect(document.error.code).toBe("CANCELLED");
  expect(document.error.details?.runFolder).toBeUndefined();
  expect(lines.filter(line=>line.startsWith("tokens:"))).toEqual(measured ? ['tokens: {"promptTokens":2,"outputTokens":1,"totalTokens":3}'] : []);
  expect(await readdir(output).catch((error:NodeJS.ErrnoException)=>{if(error.code==="ENOENT") return []; throw error;})).toEqual([]);
});
