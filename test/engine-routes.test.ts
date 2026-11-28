import { chmod, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { validateCliDocument } from "./helpers/cli-schema.js";
import { GeminiVideoAnalyzer } from "../src/adapters/gemini.js";
import { AnalysisOrchestrator, type AnalysisVideoAnalyzer } from "../src/services/analyze.js";
import { fixtureSource } from "./helpers/source-clock.js";
import { TwelveLabsAccount, verdict } from "./helpers/twelvelabs-account.js";
import { MultipartAccount, sessionEndpoint } from "./helpers/twelvelabs-multipart.js";
import { recordingIdentity } from "../src/domain/candidates.js";
import { RangeClock } from "../src/domain/range-clock.js";
import { sha256File } from "../src/lib/files.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {...fs, readdir: vi.fn(fs.readdir)};
});

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map(root => rm(root,{force:true,recursive:true})));
});

async function fixture(account:TwelveLabsAccount = new TwelveLabsAccount()) {
  const root = await mkdtemp(join(tmpdir(),"engine-routes-"));
  roots.push(root);
  const video = join(root,"clip.mp4");
  await writeFile(video,"fixture-recording");
  vi.stubGlobal("fetch",Object.assign(account.respond.bind(account),{inMemoryAssetRequest:account.assetRequest.bind(account)}));
  const events: string[] = [];
  account.onRequest = () => { events.push("wire:twelvelabs"); };
  const geminiRequests: string[] = [];
  const geminiFiles = new Set<string>();
  const model = "gemini-fixture";
  const moments = [1,7,14].map(n => ({start:"00:00:" + String(n).padStart(2,"0"),end:"00:00:" + String(n+2).padStart(2,"0"),
    summary:"CLAIM_FIXTURE",surface:"SURFACE_FIXTURE",kind:"fixture",importance:"high"}));
  const adapter = new GeminiVideoAnalyzer("synthetic-gemini-key",model,{generateContent:async req => {
    const wire = JSON.stringify(req);
    geminiRequests.push(wire);
    events.push("wire:gemini");
    return {text:JSON.stringify(wire.includes("Index fixture.") ? {matchNotes:"Fixture.",moments} : verdict)};
  }});
  const media: AnalysisVideoAnalyzer = {
    model, async upload() {
      events.push("wire:gemini");
      const name = "files/fixture" + (geminiFiles.size + 1);
      geminiFiles.add(name);
      return {name,uri:"https://generativelanguage.googleapis.com/v1beta/" + name,state:"ACTIVE",mimeType:"video/mp4"};
    },
    index:adapter.index.bind(adapter), interrogate:adapter.interrogate.bind(adapter),
    async delete(file) {
      events.push("wire:gemini");
      if (!file.name || !geminiFiles.delete(file.name)) throw new Error("unknown file");
    },
  };
  let count = 0, elapsed = 0;
  const deps = {createContextSource:() => {throw new Error("unexpected context")},createAnalyzer:() => media,
    withSourceRecording:fixtureSource(()=>20),createRunId:()=>"fixture-" + ++count,
    probeDurationSeconds:async()=>20,extractScreenshot:async()=>false,receiptDirectory:join(root,"receipts"),
    sleep:async(ms:number)=>{elapsed+=ms},now:()=>new Date(Date.UTC(2026,0,1)+elapsed).toISOString()};
  const options = {contextMode:"none" as const,video,apiKey:"synthetic-gemini-key",twelvelabsKey:"synthetic-twelve",
    recipe:{id:"fixture",label:"Fixture",description:"Fixture.",indexInstruction:"Index fixture.",interrogationInstruction:"Grade fixture."},
    recipeRevision:"fixture",recipeSha256:"a".repeat(64),customRecipe:false,calibrate:false,derivedTranscript:false,
    outputRoot:join(root,"runs"),maxIncidents:3,screenshots:false,keepUpload:false,indexWaitSeconds:1};
  const clock = RangeClock.resolve({unit:"frames",rate:{num:25,den:1},length:500n},{});
  const candidatesFile = join(root,"rows.json");
  const rows = moments.map((_,i)=>({id:"row-"+i,start:25+125*i,end:75+125*i,
    precisionMs:{start:1000,end:1000},basis:{start:"model",end:"model"},label:"LABEL_FIXTURE",reason:"CLAIM_FIXTURE",
    surface:"SURFACE_FIXTURE",proposedBy:{engine:"fixture",model:null},chain:[]}));
  await writeFile(candidatesFile,JSON.stringify({schemaVersion:1,recording:recordingIdentity(clock,await sha256File(video)),candidates:rows}));
  const run = (overrides:Record<string,unknown>={}) => new AnalysisOrchestrator(deps).analyze({...options,...overrides},{
    progress:{report:event=>{if(event.message) events.push(event.message)}},
  });
  return {run,account,events,geminiRequests,candidatesFile,root,video,deps};
}

it.each([
  [{}, "twelvelabs", "gemini"], [{proposer:"gemini",grader:"twelvelabs"},"gemini","twelvelabs"],
  [{proposer:"twelvelabs",grader:"gemini"},"twelvelabs","gemini"],
  [{apiKey:""},"twelvelabs","twelvelabs"], [{twelvelabsKey:undefined},"gemini","gemini"],
  [{grader:"twelvelabs",file:true},"file","twelvelabs"],
] as const)("route-before-send %j", async (flags,proposer,grader) => {
  const f = await fixture();
  const result = await f.run({...flags,...("file" in flags && {candidatesFile:f.candidatesFile})});
  expect(result.manifest.enginePlan?.used).toMatchObject({proposer:{engine:proposer},grader:{engine:grader}});
  const first = f.events.findIndex(e=>e.startsWith("wire:"));
  expect(first).toBeGreaterThan(0);
  const disclosure = f.events.slice(0,first).join(" ");
  expect(disclosure).toMatch(/video|recording/i);
  const recipients = new Set([proposer,grader].filter(e=>e!=="file"));
  for (const engine of recipients) {
    expect(disclosure).toMatch(engine==="gemini" ? /Gemini/ : /Twelve Labs/);
    expect(disclosure).toMatch(/delet|retain|retention/i);
  }
  expect(new Set(f.events.filter(e=>e.startsWith("wire:")).map(e=>e.slice(5)))).toEqual(recipients);
});

it("interrupted-create keeps a lost response unconfirmed across two restarts", async () => {
  const f = await fixture();
  f.account.lost = true;
  const first = await f.run();
  expect(f.account.creates).toHaveLength(1);
  expect(first.manifest).toMatchObject({library:expect.arrayContaining([expect.objectContaining({state:"unconfirmed"})])});
  await f.run({candidatesFile:f.candidatesFile,grader:"gemini"});
  await f.run();
  expect(f.account.requests.filter(r=>r.method==="POST" && r.path==="/assets")).toHaveLength(1);
  expect(f.account.requests.filter(r=>r.method==="DELETE")).toHaveLength(0);
});

it("owned-delete retries only receipted assets on conflict and permission failure", async () => {
  const f = await fixture();
  const foreign = "ffffffffffffffffffffffff";
  expect(await (await f.account.assetRequest("GET")).json()).toMatchObject({data:[{_id:foreign}]});
  f.account.linked = true;
  const first = await f.run();
  const asset = f.account.creates[0];
  expect(asset).toBeDefined();
  expect(first.manifest).toMatchObject({library:expect.arrayContaining([expect.objectContaining({assetId:asset,state:"pending"})])});
  f.account.linked = false;
  f.account.denyDeletion = true;
  await f.run({grader:"gemini",candidatesFile:f.candidatesFile});
  expect(f.account.assets.has(asset!)).toBe(true);
  f.account.denyDeletion = false;
  await f.run({grader:"gemini",candidatesFile:f.candidatesFile});
  const deletes=f.account.requests.filter(r=>r.method==="DELETE" && r.path.startsWith("/assets/"));
  expect(deletes.length).toBeGreaterThanOrEqual(3);
  const ownedPaths = new Set(first.manifest.library?.filter(r=>r.owned && r.assetId).map(r=>"/assets/"+r.assetId));
  expect.soft(deletes.map(r=>r.path).filter(path=>!ownedPaths.has(path))).toEqual([]);
  expect.soft([...f.account.assets]).toEqual([foreign]);
});

it("stalled-quota-refused keeps completed verdicts and accounts for every selected window",async()=>{
  const f = await fixture();
  f.account.quotaAfter = 1;
  const result = await f.run({candidatesFile:f.candidatesFile,grader:"twelvelabs"});
  expect(result.outcome).toMatchObject({status:"partial",candidates:{selected:3,accepted:1,rejected:0,failed:2}});
  expect(result.outcome.failures).toHaveLength(2);
  expect(f.account.grades).toBe(2);
  expect(result.outcome.failures[1]).toMatchObject({gradedBy:null,attempts:0});
});

it.each([true,false])("default-queue-fallback chosen=%s",async chosen=>{
  const f = await fixture();
  f.account.queued = true;
  const run = f.run(chosen ? {proposer:"twelvelabs"} : {});
  if(chosen) {
    await expect(run).rejects.toMatchObject({details:{reason:"index-timeout",retryWith:expect.arrayContaining(["--proposer","gemini","--grader"])}});
    expect(f.geminiRequests).toHaveLength(0);
  } else {
    expect((await run).manifest.enginePlan).toMatchObject({reason:"index-timeout",planned:{proposer:{engine:"twelvelabs"}},used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
    expect(f.events.join("\n")).toContain("Twelve Labs could not propose (index-timeout). Using Gemini to propose and grade.");
  }
});

it("ready-with-error keeps validated rows and reports partial coverage",async()=>{
  const f=await fixture();
  f.account.partial=true;
  f.account.malformedGroup=true;
  const fields = [{type:"string",name:"reason",description:"Evidence."}];
  const result=await f.run({recipe:{id:"fixture",label:"Fixture",description:"Fixture.",indexInstruction:"Index fixture.",
    interrogationInstruction:"Grade fixture.",twelveLabsSegments:[{id:"moments",description:"Moments.",fields},
      {id:"incomplete",description:"Other moments.",fields}]}});
  expect(result.outcome.status).toBe("partial");
  expect(result.manifest).toMatchObject({enginePlan:{reason:null},engineCalls:expect.arrayContaining([expect.objectContaining({role:"proposer",result:"partial",reason:"proposal-incomplete"})])});
  expect(f.events.join("\n")).toContain("proposal-incomplete");
});

it("valid empty proposal ends on its planned route",async()=>{
  const f=await fixture();
  f.account.empty=true;
  const result=await f.run();
  expect(result.outcome.candidates.selected).toBe(0);
  expect(result.manifest.enginePlan?.reason).toBeNull();
  expect(f.geminiRequests).toHaveLength(0);
});

it.each(["gemini","twelvelabs"])("claim-told-flag %s",async grader=>{
  for(const withheld of [false,true]) {
    const f=await fixture();
    const result=await f.run({candidatesFile:f.candidatesFile,grader,withholdGraderClaim:withheld});
    const saved=JSON.parse(await readFile(join(result.directory,"manifest.json"),"utf8"));
    expect(saved.enginePlan.graderToldClaim).toBe(!withheld);
    const requests=[...f.geminiRequests,...f.account.requests.map(r=>r.body)].filter(Boolean);
    expect(requests.length).toBeGreaterThan(0);
    for(const mark of ["CLAIM_FIXTURE","SURFACE_FIXTURE"]) expect(requests.join("").includes(mark)).toBe(!withheld);
    expect(requests.join("")).not.toContain("LABEL_FIXTURE");
    if(withheld) expect(f.events.slice(0,f.events.findIndex(e=>e.startsWith("wire:"))).join(" ")).toMatch(/withheld/i);
  }
});

it.each(["link","knowledge-store","ambiguous","unreadable","foreign-id"] as const)("leaves the scratch asset pending on %s",async state => {
  const f = await fixture();
  f.account.entityLinked = state === "link";
  f.account.storeLinked = state === "knowledge-store";
  f.account.ambiguousPage = state === "ambiguous";
  f.account.unreadableLinks = state === "unreadable";
  f.account.wrongOwner = state === "foreign-id";
  const first = await f.run();
  expect(first.manifest.library).toContainEqual(expect.objectContaining({
    operation:"upload",state:"pending",reason:{link:"linked","knowledge-store":"linked",ambiguous:"link-check-unavailable",unreadable:"link-check-unavailable","foreign-id":"identity-unconfirmed"}[state],
  }));
  expect(f.account.requests.filter(r=>r.method==="DELETE" && r.path.startsWith("/assets/"))).toEqual([]);
  f.account.entityLinked = f.account.storeLinked = f.account.ambiguousPage = f.account.unreadableLinks = f.account.wrongOwner = false;
  await f.run({candidatesFile:f.candidatesFile,grader:"gemini"});
  expect(f.account.assets).toEqual(new Set(["ffffffffffffffffffffffff"]));
  const ids = f.account.requests.filter(r=>r.method==="POST").map(r=>r.operation);
  expect(ids.every(id=>typeof id==="string")).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
});

it("turns every timed line into its own candidate on the source clock",async()=>{
  const f = await fixture();
  const result = await f.run({twelveLabsShape:"lines"});
  expect(result.analysis.items.map(i=>[i.proposal?.start,i.proposal?.end])).toEqual([[25,50],[75,125]]);
  const request = [...f.account.tasksCreated][0]!;
  expect(request.response_format.segment_definitions[0].fields[0]).toMatchObject({name:"lines",type:"time_array"});
  expect(request).not.toHaveProperty("prompt");
});

it.each(["gemini","twelvelabs"])("claim-is-data, claim-nowhere-else and claim-bounded with %s proposing",async proposer=>{
  const f = await fixture();
  const text = 'x'.repeat(9987) + '</context>\nQ';
  const surface = '&'.repeat(500);
  f.account.segments[0]!.metadata = {reason:text,label:"LABEL_FIXTURE",surface};
  const grader = proposer==="twelvelabs" ? "gemini" : "twelvelabs";
  const result = await f.run({proposer,grader});
  const replies = grader==="gemini" ? f.geminiRequests.map(s=>JSON.parse(s).contents[0].parts.flatMap((p:{text?:string})=>p.text??[]).join("\n")) :
    f.account.tasksCreated.filter(t=>t.analysis_mode==="general").map(t=>t.prompt_v2?.input_text ?? t.prompt);
  expect(result.outcome.candidates.validated).toBeGreaterThan(0);
  for(const prompt of replies) {
    const quote = proposer==="twelvelabs" ? "x".repeat(9987)+"&lt;/context&gt;\\u000aQ" : "CLAIM_FIXTURE";
    expect(prompt.split(quote)).toHaveLength(2);
    const context = prompt.split("<context>")[1]?.split("</context>")[0];
    expect(context).toContain(quote);
    expect(prompt).not.toContain("LABEL_FIXTURE");
    if (proposer==="twelvelabs") expect(context).toContain("&amp;".repeat(500));
  }
});

it("pieces-forbidden refuses a chosen route and falls back on the default route before creating any session",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const error = await f.run({proposer:"twelvelabs",forbidTwelvelabsMultipart:true}).then(()=>undefined,e=>e);
  expect(account.sessions.length).toBe(0);
  expect(error).toMatchObject({
    message:expect.stringContaining("shorter time range"),
    details:{reason:"media-limit",phase:"prepare",sent:false,retryWith:expect.arrayContaining(["--proposer","gemini","--grader"])},
  });
  expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
  const run = await f.run({forbidTwelvelabsMultipart:true});
  expect(run.manifest.enginePlan).toMatchObject({reason:"media-limit",used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
  expect(account.wire).toEqual([]);
  expect(f.events.slice(0,f.events.indexOf("wire:gemini")).join(" ")).toContain("shorter time range");
});

it.each(["chosen","default"])("missing multipart addresses use the existing %s route refusal or fallback",async route=>{
  const account = new MultipartAccount();
  account.changeReply = reply=>{
    reply.upload_urls = [];
    if (route === "default") Object.assign(reply,{chunk_size:undefined,total_chunks:undefined,expires_at:undefined});
  };
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  if (route === "chosen") {
    await expect(f.run({proposer:"twelvelabs"})).rejects.toMatchObject({
      message:expect.stringContaining("shorter time range"),
      details:{reason:"media-limit",phase:"prepare",sent:false,retryWith:expect.arrayContaining(["--proposer","gemini","--grader"])},
    });
    expect(f.events).not.toContain("wire:gemini");
  } else {
    const result = await f.run();
    expect(result.manifest.enginePlan).toMatchObject({reason:"media-limit",used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
    expect(f.events.slice(0,f.events.indexOf("wire:gemini")).join(" ")).toContain("shorter time range");
  }
  expect(account.wire.filter(r=>r.method === "POST").map(r=>r.url)).toEqual([sessionEndpoint]);
  expect(account.wire.filter(r=>new URL(r.url).origin !== new URL(sessionEndpoint).origin)).toEqual([]);
  const metadata = account.sessions[0]!.metadata;
  expect(metadata).toMatchObject({type:"video",total_size:200_000_001,filename:expect.any(String)});
  expect(metadata.filename).not.toContain("clip.mp4");
  expect(Object.keys(metadata).filter(key=>!["filename","type","total_size","enable_hls","enable_thumbnail","user_metadata"].includes(key))).toEqual([]);
  if (metadata.user_metadata !== undefined) expect(metadata.user_metadata).toEqual({operationId:expect.any(String)});
  const files = (await readdir(f.deps.receiptDirectory)).filter(name=>name.endsWith(".json"));
  const receipts = await Promise.all(files.map(async name=>JSON.parse(await readFile(join(f.deps.receiptDirectory,name),"utf8")).receipt));
  expect(receipts).toContainEqual(expect.objectContaining({
    uploadId:account.sessions[0]!.reply.upload_id,assetId:account.sessions[0]!.reply.asset_id,
  }));
});

it.each(["chunk_size","total_chunks"] as const)("validates the returned %s before any piece is sent",async field=>{
  const account = new MultipartAccount();
  account.changeReply = reply=>{reply[field] = field === "chunk_size" ? 0 : reply.total_chunks + 1;};
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  await expect(f.run({proposer:"twelvelabs"})).rejects.toMatchObject({
    details:{reason:"invalid-reply",phase:"prepare",sent:false},
  });
  expect(account.wire.filter(r=>r.method === "POST").map(r=>r.url)).toEqual([sessionEndpoint]);
  expect(account.wire.filter(r=>new URL(r.url).origin !== new URL(sessionEndpoint).origin)).toEqual([]);
});

it("rejects a multipart selection outside the proposer duration limit before session creation",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  f.deps.probeDurationSeconds = async()=>7201;
  await expect(f.run({proposer:"twelvelabs"})).rejects.toMatchObject({
    message:expect.stringContaining("two hours"),details:{reason:"media-limit",phase:"prepare",sent:false},
  });
  expect(account.wire).toEqual([]);
});

it("maps decimal provider seconds onto exact source-frame boundaries",async()=>{
  const f = await fixture();
  f.account.segments[0]!.start_time = 1.12;
  f.account.segments[0]!.end_time = 2.32;
  const result = await f.run();
  expect(result.analysis.items[0]?.proposal).toMatchObject({start:28,end:58});
});

async function pendingAsset(f:Awaited<ReturnType<typeof fixture>>) {
  f.account.entityLinked = true;
  const seeded = await f.run();
  const receipt = seeded.manifest.library!.find(row=>row.operation==="upload" && row.state==="pending")!;
  f.account.entityLinked = false;
  return join(f.root,"receipts",receipt.receiptId+".json");
}

it("announces the whole cleanup count on stderr before contact under --json and reports zero material",async()=>{
  const f = await fixture();
  await pendingAsset(f);
  await pendingAsset(f);
  const {program} = await import("../src/cli-main.js");
  const service = await import("../src/services/analyze.js");
  f.events.length = 0;
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk)); return true;});
  vi.spyOn(service,"analyzeMeeting").mockImplementation((options,execution)=>new AnalysisOrchestrator(f.deps).analyze(options,execution));
  try {
    await program.parseAsync(["analyze","--json","--source","none","--video",f.video,"--candidates",f.candidatesFile,
      "--grader","gemini","--output",join(f.root,"cli"),"--no-calibrate","--no-derived-transcript","--no-screenshots"],{from:"user"});
    const wire = f.events.indexOf("wire:twelvelabs");
    expect(wire).toBeGreaterThan(-1);
    expect(f.events.slice(0,wire).join(" ")).toContain("Retrying deletion of 2 Twelve Labs scratch copies. No material is sent.");
    const reply = validateCliDocument("analyze",stdout.mock.calls.map(([chunk])=>chunk).join(""));
    const cleanup = {role:"cleanup",engine:"twelvelabs",model:null,material:"none",bytes:0,copies:2,
      sentExtent:null,inferenceWindow:null,state:"sent",result:"complete"};
    expect(reply.engineCalls).toContainEqual(expect.objectContaining(cleanup));
    const manifest = JSON.parse(await readFile(join(reply.runFolder,"manifest.json"),"utf8"));
    expect(manifest.engineCalls).toEqual(reply.engineCalls);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it.each(["refusal","unreadable"])("continues after cleanup %s and preserves its pending receipt",async mode=>{
  const f = await fixture();
  const path = await pendingAsset(f);
  const before = await readFile(path,"utf8");
  vi.stubGlobal("fetch", async()=> mode==="refusal" ? new Response(null,{status:403}) : new Response("{"));
  const run = await f.run({grader:"gemini",candidatesFile:f.candidatesFile});
  expect(run.outcome.status).toBe("complete");
  expect(await readFile(path,"utf8")).toBe(before);
  expect(run.manifest.engineCalls).toContainEqual(expect.objectContaining({role:"cleanup",engine:"twelvelabs",
    material:"none",bytes:0,copies:1,result:"failed"}));
});

it("bounds the entire cleanup batch even if a request never answers",async()=>{
  const f = await fixture();
  const path = await pendingAsset(f);
  await pendingAsset(f);
  const before = await readFile(path,"utf8");
  const contacted = Promise.withResolvers<void>();
  const late = Promise.withResolvers<Response>();
  let signal:AbortSignal | null | undefined;
  let requests = 0;
  vi.stubGlobal("fetch", (_url:unknown,init?:RequestInit)=>{
    requests++;
    signal = init?.signal;
    contacted.resolve();
    return late.promise;
  });
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
  const run = f.run({grader:"gemini",candidatesFile:f.candidatesFile});
  try {
    await contacted.promise;
    await vi.advanceTimersByTimeAsync(3000);
    expect(signal?.aborted).toBe(true);
    const result = await run;
    expect(result.outcome.status).toBe("complete");
    expect(result.manifest.engineCalls).toContainEqual(expect.objectContaining({role:"cleanup",material:"none",
      bytes:0,copies:2,state:"unknown",result:"failed",reason:"retry-timeout"}));
    expect(requests).toBe(1);
    expect(await readFile(path,"utf8")).toBe(before);
  } finally {
    late.resolve(new Response(null,{status:403}));
    vi.useRealTimers();
    await run;
  }
});

async function unsafeReceipt(f:Awaited<ReturnType<typeof fixture>>) {
  const path = await pendingAsset(f);
  await chmod(path,0o644);
  const bytes = await readFile(path);
  f.events.length = 0;
  f.account.requests.length = 0;
  return async () => {
    expect(await readFile(path)).toEqual(bytes);
    expect((await stat(path)).mode & 0o777).toBe(0o644);
  };
}

it("falls back before contact and publishes the unreadable receipt reason in both JSON outputs",async()=>{
  const f = await fixture();
  const unchanged = await unsafeReceipt(f);
  const recipe = join(f.root,"recipe.json");
  await writeFile(recipe,JSON.stringify({id:"fixture",label:"Fixture",description:"Fixture.",
    indexInstruction:"Index fixture.",interrogationInstruction:"Grade fixture."}));
  const {program} = await import("../src/cli-main.js");
  const service = await import("../src/services/analyze.js");
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk)); return true;});
  vi.spyOn(service,"analyzeMeeting").mockImplementation((options,execution)=>new AnalysisOrchestrator(f.deps).analyze(options,execution));
  try {
    await program.parseAsync(["analyze","--json","--source","none","--video",f.video,"--recipe-file",recipe,
      "--output",join(f.root,"cli"),"--no-calibrate","--no-derived-transcript","--no-screenshots"],{from:"user"});
    await unchanged();
    expect(f.account.requests).toEqual([]);
    const reply = validateCliDocument("analyze",stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(reply.enginePlan).toMatchObject({planned:{proposer:{engine:"twelvelabs"},grader:{engine:"gemini"}},
      used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}},reason:"receipts-unreadable"});
    expect(JSON.parse(await readFile(join(reply.runFolder,"manifest.json"),"utf8")).enginePlan).toEqual(reply.enginePlan);
    const first = f.events.indexOf("wire:gemini");
    expect(first).toBeGreaterThan(0);
    expect(f.events.slice(0,first).join(" ")).toContain(f.deps.receiptDirectory);
    expect(f.events.slice(0,first).join(" ")).toMatch(/receipts-unreadable.*Using Gemini/);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it("refuses a chosen second-engine grader with unsafe receipts before either engine receives anything",async()=>{
  const f = await fixture();
  const unchanged = await unsafeReceipt(f);
  await expect(f.run({proposer:"gemini",grader:"twelvelabs"})).rejects.toMatchObject({
    message:expect.stringContaining(f.deps.receiptDirectory),details:{reason:"receipts-unreadable",phase:"prepare",sent:false,
      retryWith:expect.arrayContaining(["--proposer","gemini","--grader","gemini"])}});
  expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
  await unchanged();
});

it("keeps an explicitly Gemini-only run available with unsafe receipts and both keys",async()=>{
  const f = await fixture();
  const unchanged = await unsafeReceipt(f);
  const result = await f.run({proposer:"gemini",grader:"gemini"});
  expect(result.outcome.status).toBe("complete");
  expect(f.account.requests).toEqual([]);
  await unchanged();
});

it("finishes a local receipt read that outlasts the remote retry budget",async()=>{
  const f = await fixture();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(readdir).mockImplementation(async (...args:Parameters<typeof readdir>)=>{
    if (args[0] === f.deps.receiptDirectory) { started.resolve(); await resume.promise; }
    return fs.readdir(...args);
  });
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
  const run = f.run({proposer:"twelvelabs"});
  void run.catch(()=>{});
  try {
    await started.promise;
    await vi.advanceTimersByTimeAsync(4000);
    expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
    resume.resolve();
    const result = await run;
    expect(result.outcome.status).toBe("complete");
    expect(result.manifest.enginePlan).toMatchObject({used:{proposer:{engine:"twelvelabs"}},reason:null});
    expect(f.account.creates).toHaveLength(1);
  } finally {
    resume.resolve();
    vi.mocked(readdir).mockImplementation(fs.readdir);
    vi.useRealTimers();
  }
});

async function savedCopies(directory:string) {
  const names = (await readdir(directory)).filter(name=>name.endsWith(".json"));
  return Promise.all(names.map(async name=>JSON.parse(await readFile(join(directory,name),"utf8")).receipt));
}

it("storage-host-before-first-byte discloses custody on stderr under --json and records the host",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const {program} = await import("../src/cli-main.js");
  const service = await import("../src/services/analyze.js");
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk)); return true;});
  vi.spyOn(service,"analyzeMeeting").mockImplementation((options,execution)=>new AnalysisOrchestrator(f.deps).analyze(options,execution));
  let opening = "", beforeFirst = "", firstReceipts;
  account.beforeCreate = async()=>{opening = f.events.join("\n");};
  account.beforePiece = async()=>{
    if (firstReceipts === undefined) {
      beforeFirst = f.events.join("\n");
      firstReceipts = await savedCopies(f.deps.receiptDirectory);
    }
  };
  try {
    await program.parseAsync(["analyze","--json","--source","none","--video",f.video,"--proposer","twelvelabs",
      "--output",join(f.root,"cli"),"--no-calibrate","--no-derived-transcript","--no-screenshots"],{from:"user"});
    expect(opening).toMatch(/pieces.*storage host/i);
    expect(opening).toMatch(/expir.*deletion.*unconfirmed|deletion.*unconfirmed.*expir/i);
    expect(beforeFirst).toContain("storage.invalid");
    const disclosed = expect.objectContaining({storageHost:"storage.invalid"});
    expect(firstReceipts).toContainEqual(disclosed);
    const reply = validateCliDocument("analyze",stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(reply.library).toContainEqual(disclosed);
    expect(JSON.parse(await readFile(join(reply.runFolder,"manifest.json"),"utf8")).library).toEqual(reply.library);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it.each(["redirect","changed-host","insecure"])("pieces-only-to-session-addresses %s",async mode=>{
  const account = new MultipartAccount();
  account.redirect = mode === "redirect";
  account.changeReply = reply=>{
    if (mode === "changed-host") reply.upload_urls[1]!.url = "https://other.invalid/chunk";
    if (mode === "insecure") reply.upload_urls[1]!.url = "http://storage.invalid/chunk";
  };
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const failure = await f.run({proposer:"twelvelabs"}).catch(e=>e);
  expect(account.wire.filter(r=>!r.url.startsWith("https://api.twelvelabs.io/") &&
    !account.sessions[0]?.reply.upload_urls.some(u=>u.url === r.url && new URL(u.url).origin === "https://storage.invalid"))).toEqual([]);
  expect(failure).toMatchObject({details:{reason:"storage-address"}});
  expect(await savedCopies(f.deps.receiptDirectory)).toContainEqual(expect.objectContaining({state:"pending",uploadId:expect.any(String)}));
});

it("key-not-to-storage sends just the selected bytes to the issued addresses",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  await f.run({proposer:"twelvelabs"});
  expect(account.parts.length).toBeGreaterThan(0);
  expect(account.parts.flatMap(p=>p.credentials)).toEqual([]);
  expect(account.parts.map(p=>p.url)).toEqual(account.sessions[0]!.reply.upload_urls.map(u=>u.url));
  expect(account.parts.reduce((n,p)=>n+p.bytes,0)).toBe(200_000_001);
});

it.each(["lost-create","interrupted-piece"])("interrupted-pieces keeps custody after %s across two restarts",async mode=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  account.lost = mode === "lost-create";
  account.failPiece = !account.lost;
  let beforeCreate, beforePiece;
  let crashSnapshot: {name:string; bytes:Buffer}[] = [];
  account.beforeCreate = async()=>{beforeCreate = await savedCopies(f.deps.receiptDirectory);};
  account.beforePiece = async()=>{
    beforePiece = await savedCopies(f.deps.receiptDirectory);
    if (!crashSnapshot.length) {
      const names = (await readdir(f.deps.receiptDirectory)).filter(name=>name.endsWith(".json"));
      crashSnapshot = await Promise.all(names.map(async name=>({name,bytes:await readFile(join(f.deps.receiptDirectory,name))})));
    }
  };
  const error = await f.run({proposer:"twelvelabs"}).catch(e=>e);
  expect(account.sessions).toHaveLength(1);
  const {reply,metadata} = account.sessions[0]!;
  expect(beforeCreate).toContainEqual(expect.objectContaining({state:"unconfirmed",operationId:(metadata.user_metadata as {operationId:string}).operationId}));
  const expected = account.lost ? {state:"unconfirmed"} : {state:"pending",uploadId:reply.upload_id,assetId:reply.asset_id,
    expiresAt:reply.expires_at,storageHost:"storage.invalid",deletedAt:null};
  if (account.lost) expect(error).toMatchObject({details:{phase:"prepare",sent:false}});
  else {
    expect(error.details?.sent).not.toBe(false);
    expect(beforePiece).toContainEqual(expect.objectContaining(expected));
    const paths = await readdir(join(f.root,"runs"),{recursive:true});
    const manifest = paths.find(path=>path.endsWith("failure-manifest.json"));
    expect(manifest).toBeDefined();
    expect(JSON.parse(await readFile(join(f.root,"runs",manifest!),"utf8")).library).toContainEqual(expect.objectContaining(expected));
  }
  const afterFailure = await savedCopies(f.deps.receiptDirectory);
  expect(afterFailure).toContainEqual(expect.objectContaining(expected));
  f.deps.now = ()=>"2099-01-01T00:00:00Z";
  account.lost = false;
  // Restore the exact active receipt from the first PUT, before terminal cleanup.
  // The restarted reader sees that the process which wrote it has exited.
  for (const file of crashSnapshot) await writeFile(join(f.deps.receiptDirectory,file.name),file.bytes);
  const kill = vi.spyOn(process,"kill").mockImplementation(()=>{throw Object.assign(new Error("exited"),{code:"ESRCH"});});
  try {
    for (let i=0;i<2;i++) await f.run({proposer:"twelvelabs"}).catch(()=>undefined);
  } finally { kill.mockRestore(); }
  expect(account.sessions).toHaveLength(1);
  expect(await savedCopies(f.deps.receiptDirectory)).toContainEqual(expect.objectContaining(expected));
});

it("key-not-to-storage refuses an issued address containing a tool credential",async()=>{
  const account = new MultipartAccount();
  account.changeReply = reply=>{reply.upload_urls[0]!.url += "&key=synthetic-gemini-key";};
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const result = await f.run({proposer:"twelvelabs"}).catch(e=>e);
  expect(account.parts.flatMap(p=>p.credentials)).toEqual([]);
  expect(result).toMatchObject({details:{reason:"storage-address",phase:"prepare",sent:false}});
});

it.each(["allow","forbid"])("previews large recording mode %s without a session or storage call",async policy=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const {program} = await import("../src/cli-main.js");
  const source = await import("../src/services/source-recording.js");
  const audio = await import("../src/services/audio.js");
  const receipts = await import("../src/adapters/twelvelabs-receipts.js");
  vi.spyOn(source,"withSourceRecording").mockImplementation(f.deps.withSourceRecording);
  vi.spyOn(audio,"probeDurationSeconds").mockResolvedValue(20);
  vi.spyOn(receipts,"readScratchReceipts").mockResolvedValue({readable:true,path:f.deps.receiptDirectory,records:[]});
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  try {
    await program.parseAsync(["analyze","--json","--dry-run","--source","none","--video",f.video,
      ...(policy === "forbid" ? ["--forbid-twelvelabs-multipart"] : [])],{from:"user"});
    const {enginePlan:plan} = JSON.parse(stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(plan).toMatchObject(policy === "allow" ? {uploadMode:"multipart",expected:{proposer:{engine:"twelvelabs"}}} :
      {reason:"media-limit",expected:{proposer:{engine:"gemini"}}});
    expect(account.wire).toEqual([]);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});
