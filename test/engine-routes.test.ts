import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { validateCliDocument } from "./helpers/cli-schema.js";
import { GeminiVideoAnalyzer } from "../src/adapters/gemini.js";
import { AnalysisOrchestrator, type AnalysisVideoAnalyzer } from "../src/services/analyze.js";
import { fixtureSource } from "./helpers/source-clock.js";
import { TwelveLabsAccount, verdict } from "./helpers/twelvelabs-account.js";
import { MultipartAccount, sessionEndpoint } from "./helpers/twelvelabs-multipart.js";
import { recordingIdentity } from "../src/domain/candidates.js";
import { RangeClock } from "../src/domain/range-clock.js";
import { boundIndex, sourceBound } from "../src/domain/source-bound.js";
import type { extractScreenshot } from "../src/services/screenshots.js";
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

async function fixture(account:TwelveLabsAccount = new TwelveLabsAccount(), decodeSpeechEnvelope?:import("../src/services/analyze.js").AnalysisOrchestratorDependencies["decodeSpeechEnvelope"], uploadedBytes?:string[]) {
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
  const detailReply = vi.fn((): unknown => verdict);
  const moments = [1,7,14].map(n => ({start:"00:00:" + String(n).padStart(2,"0"),end:"00:00:" + String(n+2).padStart(2,"0"),
    summary:"CLAIM_FIXTURE",surface:"SURFACE_FIXTURE",kind:"fixture",importance:"high"}));
  const adapter = new GeminiVideoAnalyzer("synthetic-gemini-key",model,{generateContent:async req => {
    const wire = JSON.stringify(req);
    geminiRequests.push(wire);
    events.push("wire:gemini");
    return {text:JSON.stringify(wire.includes("Index fixture.") ? {matchNotes:"Fixture.",moments} : wire.includes("placement") ? account.placedVerdict() : detailReply())};
  }});
  const media: AnalysisVideoAnalyzer = {
    model, async upload(path) {
      events.push("wire:gemini");
      if (uploadedBytes) uploadedBytes.push(await readFile(path,"utf8"));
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
  const deps = {decodeSpeechEnvelope,createContextSource:() => {throw new Error("unexpected context")},createAnalyzer:() => media,
    withSourceRecording:fixtureSource(()=>20),createRunId:()=>"fixture-" + ++count,
    probeDurationSeconds:async()=>20,extractScreenshot:vi.fn<typeof extractScreenshot>(async()=>false),receiptDirectory:join(root,"receipts"),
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
  return {run,account,events,geminiRequests,detailReply,candidatesFile,root,video,deps,options,recipe:options.recipe};
}

it.each([
  ["complete", "00:00:02"],
  ["partial", "00:00:03"],
] as const)("records a %s run after regenerating end-second evidence", async (status, secondReply) => {
  const f = await fixture();
  // Only the first candidate (seconds 1–3) needs repair. The other two grade normally.
  f.detailReply.mockReturnValueOnce({ ...verdict, evidence: { timestamp: "00:00:03" } })
    .mockReturnValueOnce({ ...verdict, evidence: { timestamp: secondReply } });
  const run = await f.run({ twelvelabsKey: undefined });
  expect(run.outcome.status).toBe(status);
  expect(f.detailReply).toHaveBeenCalledTimes(4);
  if (status === "complete") {
    expect(run.outcome.failures).toEqual([]);
    expect(run.analysis.items).toHaveLength(3);
    expect(run.analysis.items[0]?.result.evidence?.timestamp).toBe(secondReply);
  } else {
    expect(run.analysis.items).toHaveLength(2);
    expect(run.outcome.failures).toMatchObject([{ candidateOrdinal: 1, code: "evidence_out_of_range", attempts: 2 }]);
    expect(run.outcome.failures[0]).not.toHaveProperty("issues");
  }
});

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

it("second-engine grader reply with an empty optional link validates", async () => {
  const f = await fixture();
  f.account.gradeReply = () => ({
    ...verdict, where:{appUrl:"",step:" \t",surface:"Timeline"}, evidence:{timestamp:"00:00:01"},
  });
  const run = await f.run({proposer:"gemini",grader:"twelvelabs",maxIncidents:1});
  expect(run.outcome.candidates.validated).toBe(1);
  expect(run.analysis.items[0]?.result.where).toEqual({surface:"Timeline"});
  expect(run.analysis.items[0]?.result.evidence?.timestamp).toBe("00:00:01");
  const task = f.account.tasksCreated[0]!;
  const prompt = task.prompt_v2?.input_text ?? task.prompt;
  expect(prompt).toContain("HH:MM:SS, never a range");
  expect(prompt).toContain("Never use an empty string");
  expect(task.response_format).toMatchObject({json_schema:{
    description:expect.stringContaining("Never use an empty string"),
    properties:{evidence:{properties:{timestamp:{description:expect.stringContaining("HH:MM:SS, never a range")}}}},
  }});
});

it.each([
  ["range alone", {evidence:{timestamp:"00:00:06-00:00:07"}}],
  ["range with empty link", {where:{appUrl:""}, evidence:{timestamp:"00:00:06 to 00:00:07"}}],
  ["three-digit hour", {evidence:{timestamp:"000:00:06"}}],
  ["empty required title", {title:""}],
  ["blank required detail value", {details:[{label:"Step",value:"  "}]}],
] as const)("answered grade with %s fails only that row and is recorded sent", async (_, fields) => {
  const f = await fixture();
  f.account.gradeReply = task => task.start_time === 6 ? {...verdict,...fields} : verdict;
  const run = await f.run({candidatesFile:f.candidatesFile,grader:"twelvelabs"});
  expect(run.outcome).toMatchObject({status:"partial",candidates:{accepted:2,validated:2,failed:1},
    failures:[{candidateId:"row-1",reason:"invalid-reply",attempts:1}]});
  expect(run.analysis.items.map(item=>item.candidateId)).toEqual(["row-0","row-2"]);
  expect(run.manifest.engineCalls?.filter(call=>call.role==="grader")).toMatchObject([
    {state:"sent",result:"complete"}, {state:"sent",result:"failed",reason:"invalid-reply"}, {state:"sent",result:"complete"},
  ]);
  expect(f.account.grades).toBe(3);
});

it("records an attempted grade when asset verification fails before the grading request", async () => {
  const f = await fixture();
  f.account.wrongOwner = true;
  const run = await f.run({candidatesFile:f.candidatesFile,grader:"twelvelabs",maxIncidents:1});
  expect(f.account.grades).toBe(0);
  expect(run.manifest.engineCalls?.filter(call=>call.role==="grader")).toMatchObject([
    {state:"attempted",result:"failed",reason:"invalid-reply"},
  ]);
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
      "--route","two-engines","--output",join(f.root,"cli"),"--no-calibrate","--no-derived-transcript","--no-screenshots"],{from:"user"});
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
  if (mode === "insecure") {
    expect(failure).toMatchObject({details:{reason:"storage-host-refused",phase:"prepare",sent:false,
      retryWith:expect.arrayContaining(["--proposer","gemini","--grader","gemini"])}});
  } else expect(failure).toMatchObject({details:{reason:"storage-address"}});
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
      "--route","two-engines",...(policy === "forbid" ? ["--forbid-twelvelabs-multipart"] : [])],{from:"user"});
    const {enginePlan:plan} = JSON.parse(stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(plan).toMatchObject(policy === "allow" ? {uploadMode:"multipart",expected:{proposer:{engine:"twelvelabs"}}} :
      {reason:"media-limit",expected:{proposer:{engine:"gemini"}}});
    expect(account.wire).toEqual([]);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

const searchRun = {library:"rushes",query:["opening"],proposer:"twelvelabs"};
async function filesBelow(directory:string):Promise<{path:string;body:string}[]> {
  const entries = await readdir(directory,{withFileTypes:true});
  const nested = await Promise.all(entries.map(async entry=>{
    const path = join(directory,entry.name);
    return entry.isDirectory() ? filesBelow(path) : [{path,body:await readFile(path,"utf8")}];
  }));
  return nested.flat();
}
async function libraryFor(f:Awaited<ReturnType<typeof fixture>>, key="synthetic-twelve") {
  const {RecordingLibrary} = await import("../src/services/recording-library.js");
  return new RecordingLibrary({...f.deps,key,tell:async(line:string)=>{f.events.push(line)}});
}

it("library list marks rows of another key",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [own] = await library.add("rushes",[f.video]);
  const directory = f.deps.receiptDirectory;
  const receipts = await import("../src/adapters/twelvelabs-receipts.js");
  const saved = JSON.parse(await readFile(join(directory,own!.receiptId+".json"),"utf8"));
  const otherKey = "synthetic-second-key";
  const foreignId = "00000000-0000-4000-8000-000000000002";
  const legacyId = "00000000-0000-4000-8000-000000000003";
  async function saveRow(id:string,scope?:string) {
    const receipt = {...saved.receipt,receiptId:id,operationId:id,accountScope:scope};
    await writeFile(join(directory,id+".json"),JSON.stringify({...saved,receipt}),{mode:0o600});
  }
  await saveRow(foreignId,receipts.accountScope(otherKey));
  f.account.requests.length = 0;
  await saveRow(legacyId);

  const {program} = await import("../src/cli-main.js");
  const settings = await import("../src/cli-settings.js");
  const select = (environment:NodeJS.ProcessEnv)=>settings.createCliSettings({cwd:f.root,accountHome:f.root,mode:"clean",environment});
  const getSettings = vi.spyOn(settings,"cliSettings").mockReturnValue(select({TWELVELABS_API_KEY:"synthetic-twelve"}));
  const localScan = receipts.readLibraryListReceipts, liveScan = receipts.readScopedListReceipts;
  vi.spyOn(receipts,"readLibraryListReceipts").mockImplementation(path=>localScan(path ?? directory));
  vi.spyOn(receipts,"readScopedListReceipts").mockImplementation(path=>liveScan(path ?? directory));
  const out = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  const list = async (...flags:string[])=>{
    out.mockClear();
    await program.parseAsync(["library","list",...flags],{from:"user"});
    const output = out.mock.calls.map(([chunk])=>String(chunk)).join("");
    for (const privateValue of [directory,f.video,otherKey,"synthetic-twelve"]) expect(output).not.toContain(privateValue);
    return output;
  };
  const flagsById = async ()=>{
    const {entries} = validateCliDocument("library-list",await list("--local","--json"));
    return Object.fromEntries(entries.map((row:{receiptId:string; ownedByKeyInUse:unknown})=>[row.receiptId,row.ownedByKeyInUse]));
  };
  try {
    const first = await flagsById();
    expect(first[foreignId]).toBe(false);
    expect(first).toEqual({[own!.receiptId]:true,[foreignId]:false,[legacyId]:"unknown"});
    const plain = (await list("--local")).split("\n");
    for (const [id,label] of [[own!.receiptId,"belongs to the current key"],[foreignId,"made with another key; a live list checks whether this account holds it"],[legacyId,"key ownership unknown"]] as const)
      expect(plain.find(line=>line.startsWith(id))).toContain(label);

    getSettings.mockReturnValue(select({TWELVELABS_API_KEY:otherKey}));
    expect(await flagsById()).toEqual({[own!.receiptId]:false,[foreignId]:true,[legacyId]:"unknown"});
    getSettings.mockReturnValue(select({}));
    expect(await flagsById()).toEqual({[own!.receiptId]:"unknown",[foreignId]:"unknown",[legacyId]:"unknown"});
    const {writeFixtureRuntime} = await import("./helpers/key-command-runtime.js");
    const helper = select({FRAME_OF_MIND_TWELVELABS_KEY_COMMAND:JSON.stringify([writeFixtureRuntime(f.root)])});
    const acquire = vi.spyOn(helper,"providerKey").mockImplementation(()=>{throw new Error("Unexpected offline key acquisition");});
    getSettings.mockReturnValue(helper);
    expect(await flagsById()).toEqual({[own!.receiptId]:"unknown",[foreignId]:"unknown",[legacyId]:"unknown"});
    expect(acquire).not.toHaveBeenCalled();
    expect(f.account.requests).toEqual([]);

    getSettings.mockReturnValue(select({TWELVELABS_API_KEY:"synthetic-twelve"}));
    const live = validateCliDocument("library-list",await list("--json"));
    expect(live.entries).toHaveLength(2);
    expect(live.entries).toEqual(expect.arrayContaining([expect.objectContaining({receiptId:own!.receiptId,ownedByKeyInUse:true}),expect.objectContaining({receiptId:foreignId,ownedByKeyInUse:false})]));
    expect(f.account.requests.filter(r=>r.method!=="GET")).toEqual([]);
    expect(f.account.requests.filter(r=>r.path==="/assets/"+own!.assetId)).toHaveLength(2);
    const stored = JSON.parse(await readFile(join(directory,own!.receiptId+".json"),"utf8"));
    expect(stored.receipt).not.toHaveProperty("ownedByKeyInUse");
  } finally {vi.restoreAllMocks();}
});

it("named-library-resume verifies a pending entry without repeating either create",async()=>{
  const f = await fixture();
  f.account.indexing = true;
  await expect(f.run(searchRun)).rejects.toMatchObject({details:{reason:"index-timeout"}});
  const [entry] = f.account.entries.values();
  expect(entry).toBeDefined();
  expect(f.events.join("\n")).toMatch(/pending.*resume/i);
  const before = f.account.requests.length;
  f.account.indexing = false;
  const resumed = await f.run(searchRun);
  expect(f.account.creates).toHaveLength(1);
  expect(f.account.entryCreates).toHaveLength(1);
  expect(resumed.manifest.library).toContainEqual(expect.objectContaining({
    assetId:entry!.asset_id,indexedAssetId:entry!._id,state:"kept",owned:false,
  }));
  expect(f.events.join("\n")).toMatch(/Resuming /);
  const paths = f.account.requests.slice(before).filter(r=>r.method==="GET").map(r=>r.path);
  expect(paths).toContain("/assets/"+entry!.asset_id);
  expect(paths).toContain("/indexes/"+entry!.index_id+"/indexed-assets/"+entry!._id);
});

it("lists a newly failed entry live and offline and counts the kept source in doctor",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [receipt] = await library.add("rushes",[f.video]);
  const cli = await routeCli(f,"ambient");
  const receipts = await import("../src/adapters/twelvelabs-receipts.js");
  const {readLibraryListReceipts,readScopedListReceipts} = receipts;
  vi.spyOn(receipts,"readLibraryListReceipts").mockImplementation(path=>readLibraryListReceipts(path ?? f.deps.receiptDirectory));
  vi.spyOn(receipts,"readScopedListReceipts").mockImplementation(path=>readScopedListReceipts(path ?? f.deps.receiptDirectory));
  f.account.entryStatus = "failed";
  try {
    for (const flags of [[],["--local"]]) {
      const args=["library","list",...flags];
      const json=validateCliDocument("library-list",await cli.invoke([...args,"--json"]));
      expect(json.entries).toMatchObject([{receiptId:receipt!.receiptId,entryState:"failed",reason:"index-failed"}]);
      expect(await cli.invoke(args)).toMatch(/failed.*index-failed/);
    }
    const doctor=validateCliDocument("doctor",await cli.invoke(["doctor","--json"]));
    expect(doctor.catalog).toMatchObject({kept:0,pending:1,unconfirmed:0});
  } finally { vi.restoreAllMocks(); }
});

it("failed-entry-deletable",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [receipt] = await library.add("rushes",[f.video]);
  const entry = "/indexes/"+receipt!.indexId+"/indexed-assets/"+receipt!.indexedAssetId;
  const source = "/assets/"+receipt!.assetId;
  f.account.entryStatus = "failed";
  f.account.requests.length = 0;
  const result = await library.delete(receipt!.receiptId);
  const requests = f.account.requests;
  expect(requests.filter(r=>r.method==="DELETE").map(r=>r.path)).toEqual([entry,source]);
  for (const path of [entry,source]) {
    const i = requests.findIndex(r=>r.method==="DELETE" && r.path===path);
    expect(new URL(requests[i]!.url).searchParams.has("force")).toBe(false);
    expect(requests[i+1]).toMatchObject({method:"GET",path});
  }
  expect(result).toMatchObject({state:"deleted",entryState:"absent",sourceState:"absent"});
});

it("preserves a failed entry when its receipt, source identity or links bar deletion",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [owned] = await library.add("rushes",[f.video]);
  const borrowed = (await f.run(searchRun)).manifest.library!.find(r=>r.receiptId===owned!.receiptId)!;
  const {removeKept} = await import("../src/adapters/library-resources.js");
  const {twelveTransport} = await import("../src/adapters/twelvelabs.js");
  f.account.entryStatus = "failed";
  f.account.requests.length = 0;
  expect(await removeKept(borrowed,twelveTransport("synthetic-twelve"),f.deps.now())).toBe("identity-unconfirmed");
  f.account.wrongOwner = true;
  expect(await library.delete(owned!.receiptId)).toMatchObject({reason:"identity-unconfirmed"});
  f.account.wrongOwner = false;
  f.account.entityLinked = true;
  expect(await library.delete(owned!.receiptId)).toMatchObject({reason:"linked"});
  f.account.entityLinked = false;
  f.account.entryStatus = "unrecognized";
  expect(await library.delete(owned!.receiptId)).toMatchObject({entryState:"unknown",reason:"identity-unconfirmed"});
  expect(f.account.requests.filter(r=>r.method==="DELETE")).toEqual([]);
});

const indexFailure = {code:"PROVIDER_REFUSED",details:{phase:"index",reason:"index-failed"},
  message:expect.stringMatching(/could not index.*delete.*add.*again.*on its own/is)};

it("failed-entry-no-reupload",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  f.account.entryStatus = "failed";
  await expect(library.add("rushes",[f.video])).rejects.toMatchObject(indexFailure);
  const [entry] = f.account.entries.values();
  const failed = {state:"pending",entryState:"failed",reason:"index-failed",assetId:entry!.asset_id,indexedAssetId:entry!._id};
  for (const local of [true,false]) expect((await library.list(local)).entries).toMatchObject([failed]);
  const [receipt] = (await library.list(true)).entries;
  f.account.requests.length = 0;
  const error = await f.run({library:"rushes"}).then(()=>undefined,fault=>fault);
  expect(error).toMatchObject(indexFailure);
  const {writeFailure} = await import("../src/cli-contract.js");
  const {withMediaTransfer} = await import("../src/lib/media-transfer.js");
  const exitCode = process.exitCode;
  try {
    await withMediaTransfer(async()=>writeFailure(error,line=>{
      const reply = validateCliDocument("analyze",line);
      expect(reply.error).toMatchObject({...indexFailure,details:{...indexFailure.details,sent:false}});
    }));
  } finally { process.exitCode=exitCode; }
  await expect(library.add("rushes",[f.video])).rejects.toMatchObject(indexFailure);
  const creates = () => f.account.requests.filter(r=>r.method==="POST" &&
    (r.path==="/assets" || r.path.endsWith("/indexed-assets"))).map(r=>r.path);
  expect(creates()).toEqual([]);
  expect(f.events).not.toContain("wire:gemini");
  expect(await library.delete(receipt!.receiptId)).toMatchObject({state:"deleted"});
  f.account.entryStatus = "ready";
  const [replacement] = await library.add("rushes",[f.video]);
  expect(replacement).toMatchObject({state:"kept",entryState:"ready"});
  expect(creates()).toEqual(["/assets","/indexes/"+entry!.index_id+"/indexed-assets"]);
});

it("owned-delete-library limits deletion to the named receipt and confirms both absences",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [receipt] = await library.add("rushes",[f.video]);
  const entry = [...f.account.entries.values()][0]!;
  expect(receipt).toBeDefined();
  // A second local recording gets its own receipt and remote IDs.
  const other = join(f.root,"other.mp4");
  await writeFile(other,"another fixture recording");
  await library.add("rushes",[other]);
  const before = f.account.requests.length;
  await f.run(searchRun);
  await f.run({candidatesFile:f.candidatesFile,grader:"gemini"});
  expect(f.account.requests.slice(before).filter(r=>r.method==="DELETE")).toEqual([]);
  const entryPath = "/indexes/"+entry.index_id+"/indexed-assets/"+entry._id;
  const assetPath = "/assets/"+entry.asset_id;
  f.account.entityLinked = true;
  expect(await library.delete(receipt!.receiptId)).toMatchObject({state:"pending",assetId:entry.asset_id});
  expect(f.account.requests.slice(before).filter(r=>r.method==="DELETE")).toEqual([]);
  f.account.entityLinked = false;
  f.account.denyDeletion = true;
  expect(await library.delete(receipt!.receiptId)).toMatchObject({state:"pending"});
  f.account.denyDeletion = false;
  f.account.linked = true;
  expect(await library.delete(receipt!.receiptId)).toMatchObject({state:"pending",assetId:entry.asset_id});
  f.account.linked = false;
  f.account.sourceStillVisible = true;
  const outstanding = await library.delete(receipt!.receiptId);
  expect([outstanding.state,outstanding.reason]).toEqual(["pending","unconfirmed-deletion"]);
  f.account.sourceStillVisible = false;
  expect(await library.delete(receipt!.receiptId)).toMatchObject({state:"deleted",receiptId:receipt!.receiptId});
  const deletes = f.account.requests.slice(before).filter(r=>r.method==="DELETE");
  expect([...new Set(deletes.map(r=>r.path))]).toEqual([entryPath,assetPath]);
  expect(deletes.every(r=>!r.url.includes("force=true"))).toBe(true);
  expect(f.account.assets.has(entry.asset_id)).toBe(false);
  expect(f.account.entries.size).toBe(1);
  expect(f.account.assets.size).toBe(2);
});

it("owned-delete-library preserves an unreceipted entry and source in the same index",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [receipt] = await library.add("rushes",[f.video]);
  const owned = receipt!;
  const foreign = {_id:"e".repeat(24),asset_id:"c".repeat(24),index_id:owned.indexId!,user_metadata:{}};
  f.account.assets.add(foreign.asset_id);
  f.account.entries.set(foreign._id,foreign);

  const before = f.account.requests.length;
  const result = await library.delete(owned.receiptId);
  const deletes = f.account.requests.slice(before).filter(r=>r.method==="DELETE").map(r=>r.path);
  expect.soft(deletes).toEqual([
    "/indexes/"+owned.indexId+"/indexed-assets/"+owned.indexedAssetId,
    "/assets/"+owned.assetId,
  ]);
  expect.soft([...f.account.entries.keys()]).toContain(foreign._id);
  expect.soft([...f.account.assets]).toContain(foreign.asset_id);
  expect.soft([...f.account.entries.keys()]).not.toContain(owned.indexedAssetId);
  expect.soft([...f.account.assets]).not.toContain(owned.assetId);
  expect(result.state).toBe("deleted");
});

it("owned-delete-library confines no-library cleanup to its scratch receipts when given a borrowed copy",async()=>{
  const f = await fixture();
  const library = await libraryFor(f);
  const [kept] = await library.add("rushes",[f.video]);
  const reuse = await f.run(searchRun);
  const borrowed = reuse.manifest.library!.find(row=>row.receiptId===kept!.receiptId)!;
  expect(borrowed).toMatchObject({owned:false,retention:"keep",state:"kept"});

  // A no-library run normally supplies only scratch receipts. Exercise the
  // cleanup boundary with the read-only receipt returned by actual reuse.
  const {ScratchReceipts} = await import("../src/adapters/twelvelabs-receipts.js");
  const finish = ScratchReceipts.prototype.finish;
  const injectBorrow = vi.spyOn(ScratchReceipts.prototype,"finish").mockImplementationOnce(function(
    this:InstanceType<typeof ScratchReceipts>, request:Parameters<typeof finish>[0],
  ) {
    this.copies.push({...borrowed});
    return finish.call(this,request);
  });
  const before = f.account.requests.length;
  try {
    const run = await f.run({candidatesFile:f.candidatesFile,grader:"twelvelabs"});
    expect(injectBorrow).toHaveBeenCalledTimes(1);
    const scratch = run.manifest.library!.filter(r=>r.runId===run.manifest.runId && r.owned && r.retention==="run");
    const allowed = scratch.flatMap(r=>r.assetId ? ["/assets/"+r.assetId] : r.taskId ? ["/analyze/tasks/"+r.taskId] : []);
    expect(allowed).toContainEqual(expect.stringMatching(/^\/assets\//));
    expect(allowed).toContainEqual(expect.stringMatching(/^\/analyze\/tasks\//));
    const deletes = f.account.requests.slice(before).filter(r=>r.method==="DELETE").map(r=>r.path);
    expect.soft(deletes.slice().sort()).toEqual(allowed.sort());
    expect.soft([...f.account.entries.keys()]).toContain(borrowed.indexedAssetId);
    expect.soft([...f.account.assets]).toContain(borrowed.assetId);
    expect(run.manifest.library).toContainEqual(borrowed);
  } finally {
    injectBorrow.mockRestore();
  }
});

it("catalog-path-private keeps the recording name in the private catalog and caller retry only",async()=>{
  const f = await fixture();
  const marker = "PRIVATE_PATH_FIXTURE";
  const folder = join(f.root,marker);
  await mkdir(folder);
  const video = join(folder,marker+".mp4");
  await writeFile(video,"fixture-recording");
  const library = await libraryFor(f);
  const added = await library.add("rushes",[video]);
  const run = await f.run({...searchRun,video});
  expect(added).toHaveLength(1);
  expect(run.outcome.candidates.selected).toBeGreaterThan(0);
  f.account.searchRows = ()=>[{rank:"bad",transcription:"irrelevant"}];
  const error = await f.run({...searchRun,video}).then(()=>undefined,e=>e);
  expect(error?.details?.retryWith).toContain(video);
  const {retryWith:_,...details} = error.details;
  const publicFiles = await filesBelow(join(f.root,"runs"));
  expect(publicFiles.some(file=>file.path.endsWith("failure-manifest.json"))).toBe(true);
  expect(publicFiles.map(file=>file.body).join("")).not.toContain("retryWith");
  const catalogFiles = await filesBelow(f.deps.receiptDirectory);
  expect(catalogFiles.some(file=>file.body.includes(video))).toBe(true);
  for (const file of catalogFiles.filter(file=>file.path.endsWith(".json"))) {
    const stored = JSON.parse(file.body);
    if (stored.receipt) expect(JSON.stringify(stored.receipt)).not.toContain(marker);
  }
  const local = await library.list(true);
  expect(JSON.stringify(local)).not.toContain(marker);
  const surfaces = [added,run.manifest,run.analysis,details,error.message,f.events,f.account.requests,f.geminiRequests,publicFiles];
  expect(JSON.stringify(surfaces)).not.toContain(marker);
});

it("hit-text-isolation drops transcriptions from valid and malformed search results",async()=>{
  const f = await fixture();
  const marker = "SPOKEN_FIXTURE_MARKER";
  const {parseSearchPage}=await import("../src/adapters/twelvelabs-search.js");
  for (const rank of [1,null]) {
    const page=parseSearchPage(JSON.stringify({data:[{video_id:"f".repeat(24),rank,start:4,end:13,transcription:marker}]}));
    expect(JSON.stringify(page.rows)).not.toContain(marker);
  }
  const run = await f.run(searchRun);
  expect(run.analysis.items[0]?.proposal).toMatchObject({reason:"opening (rank 1)",searchPhrase:"opening"});
  f.account.searchRows = video_id=>[{video_id,rank:marker,start:4,end:13,transcription:marker}];
  const error = await f.run(searchRun).then(()=>undefined,e=>e);
  expect(error?.details).toMatchObject({reason:"invalid-reply"});
  expect(JSON.stringify([f.account.requests,f.geminiRequests,f.events,error?.message,error?.details,
    await filesBelow(f.root)])).not.toContain(marker);
});

const captureFixtureStill:typeof extractScreenshot = async (_video, time, path, _window, position) => {
  if (!position) return false;
  await writeFile(path,time);
  position.captured(sourceBound(position.clock,boundIndex(position.target)));
  return true;
};

it.each(["gemini","twelvelabs"])("a placed hit narrower than its stills completes the run (%s)",async grader=>{
  const f=await fixture();
  f.deps.extractScreenshot.mockImplementation(captureFixtureStill);
  const times=["00:00:05","00:00:10","00:00:11"];
  f.account.placedVerdict=()=>({...verdict,placement:{start:125,end:275},
    evidence:{timestamp:times.shift(),verbatimUiText:"Fixture screen"}});
  const run=await f.run({...searchRun,query:["first","second","third"],grader});
  expect(run.outcome).toMatchObject({status:"partial",candidates:{selected:3,accepted:2,rejected:0,failed:1},
    failures:[{code:"evidence_out_of_range",reason:"invalid-reply"}]});
  const manifest=JSON.parse(await readFile(join(run.directory,"manifest.json"),"utf8"));
  const grades=manifest.engineCalls.filter((call:{role:string})=>call.role==="grader");
  expect(grades).toHaveLength(3);
  for (const call of grades) {
    expect(call).toMatchObject({state:"sent",sentStillTimes:[{frames:"50"},{frames:"250"},{frames:"450"}]});
  }
  const items=run.analysis.items;
  for (const item of items) {
    expect(item.stillTimes).toEqual(["00:00:10"]);
    expect(item.exactStillTimes).toEqual([grades[0].sentStillTimes[1]]);
  }
  const start=items.find(item=>item.result.evidence?.timestamp==="00:00:05");
  expect(start).toMatchObject({screenTextNotFromStill:true,result:{evidence:{exactTime:{frames:"125"}}}});
  expect(start?.result.evidence).not.toHaveProperty("verbatimUiText");
  expect(items.find(item=>item.result.evidence?.timestamp==="00:00:10")?.result.evidence?.verbatimUiText).toBe("Fixture screen");
});

it("omits a quoted still captured beyond the placement even when its label is inside",async()=>{
  const f=await fixture();
  f.deps.extractScreenshot.mockImplementation(async (_video,time,path,_window,position)=>{
    if (!position) return false;
    await writeFile(path,time);
    position.captured(sourceBound(position.clock,boundIndex(position.target)+1n));
    return true;
  });
  f.account.placedVerdict=()=>({...verdict,placement:{start:225,end:251},
    evidence:{timestamp:"00:00:10",verbatimUiText:"Fixture screen"}});
  const run=await f.run({...searchRun,screenshots:true});
  expect(run.analysis.items).toHaveLength(1);
  const item=run.analysis.items[0]!;
  expect(item).toMatchObject({stillTimes:[],exactStillTimes:[],screenTextNotFromStill:true,
    result:{evidence:{timestamp:"00:00:10",exactTime:{frames:"250"}}}});
  expect(item.result.evidence).not.toHaveProperty("verbatimUiText");
  expect(item.screenshot).toBeUndefined();
});

it.each(["gemini","twelvelabs"])("placed-hit-snap uses the ordinary %s verdict to place both edges together",async grader=>{
  const block = new Float32Array(2000).fill(-90);
  block.fill(-10,500,1100);
  const decode=vi.fn(async()=>({startMs:0,blocks:[block.subarray(0,1000),block.subarray(1000)],length:block.length}));
  const f = await fixture(undefined,decode);
  const valid = await f.run({...searchRun,grader,snapSettings:{gapMs:250,windowMs:1000}});
  const {start,endExclusive}=valid.analysis.items[0]!.resolvedEdges!;
  expect([start.status,endExclusive.status]).toEqual(["measured","measured"]);
  expect(decode).toHaveBeenCalled();
  const proposal = valid.analysis.items[0]?.proposal;
  expect(proposal).toMatchObject({id:"hit-1-1",label:"Search hit",start:100,end:325,
    basis:{start:"search-hit",end:"search-hit"},precisionMs:{start:9000,end:9000}});
  expect(proposal?.chain).toEqual([
    expect.objectContaining({edge:"start",pass:1,at:125,basis:"model",precisionMs:1000,by:expect.objectContaining({engine:grader})}),
    expect.objectContaining({edge:"end",pass:2,at:275,basis:"model",precisionMs:1000,by:expect.objectContaining({engine:grader})}),
  ]);
  f.account.placement = {start:120,end:550}; // past the 500-frame recording
  const invalid = await f.run({...searchRun,grader});
  expect(invalid.outcome.candidates.accepted).toBe(0);
  f.account.placement = null;
  const rejected = await f.run({...searchRun,grader});
  expect(rejected.outcome.candidates.rejected).toBe(1);
});

it("expired index and present source remain separately visible without another upload",async()=>{
  const f = await fixture();
  f.account.indexExpiresAt = "2026-01-01T00:00:10.000Z";
  const library = await libraryFor(f);
  const [entry] = await library.add("rushes",[f.video]);
  await f.deps.sleep(11_000);
  f.account.expireIndexes();
  const listing = await library.list(false);
  expect(listing.entries).toContainEqual(expect.objectContaining({
    receiptId:entry!.receiptId,entryState:"expired",sourceState:"present",
  }));
  expect(listing.retention).toBe("stays until you delete it or the provider's index expires");
  expect(listing.entries[0]?.indexExpiresAt).toBe(f.account.indexExpiresAt);
  const before = f.events.length;
  await expect(f.run(searchRun)).rejects.toMatchObject({details:{reason:expect.any(String)}});
  expect(f.events[before]).toContain(listing.retention+" ("+f.account.indexExpiresAt+")");
  expect(f.events.slice(before).join("\n")).toContain("entry expired and source present");
  expect(f.events.slice(before)).not.toContain("wire:gemini");
  expect(f.account.creates).toHaveLength(1);
  expect(f.account.entryCreates).toHaveLength(1);
});

it("tightens only on request, on the existing asset and with Pegasus attribution",async()=>{
  const f=await fixture();
  const ordinary=await f.run(searchRun);
  expect(ordinary.manifest.engineCalls?.some(call=>call.material.includes("tightening"))).toBe(false);
  const before=f.events.length;
  const run=await f.run({...searchRun,tighten:"search-hits"});
  const announce=f.events.slice(before).findIndex(line=>line.includes("tightening") && line.includes("pegasus1.6"));
  expect(announce).toBeGreaterThanOrEqual(0);
  expect(announce).toBeLessThan(f.events.slice(before).findIndex(line=>line.startsWith("wire:")));
  expect(run.manifest.engineCalls).toContainEqual(expect.objectContaining({role:"proposer",model:"pegasus1.6",material:"search hit tightening on existing asset",result:"complete"}));
  expect(run.analysis.items[0]?.proposal?.chain.slice(2)).toMatchObject([
    {edge:"start",at:126,by:{engine:"twelvelabs",model:"pegasus1.6"}},{edge:"end",at:274,by:{engine:"twelvelabs",model:"pegasus1.6"}},
  ]);
  f.account.refinement.start.at=25;
  const invalid=await f.run({...searchRun,tighten:"search-hits"});
  expect(invalid.analysis.items[0]?.proposal?.chain.map(p=>p.at)).toEqual([125,275,274]);
  expect(f.events.join("\n")).toContain("Dropped a tightening claim");
  expect(f.account.creates).toHaveLength(1);
});

it("merges adjacent hits in source order and records each phrase's budget and ranks",async()=>{
  const f=await fixture();
  f.account.searchRows=video_id=>[{video_id,start:8,end:13,rank:2},{video_id,start:4,end:8,rank:1}];
  const run=await f.run({...searchRun,query:["opening","closing"],maxIncidents:2,searchEvidence:["sound"]});
  expect(run.manifest.search?.queries).toEqual([1,2].map(ordinal=>({ordinal,budget:2,evidenceKinds:["sound"],returned:2,kept:2,gradedWindows:1})));
  expect(run.analysis.items[0]?.proposalMembers?.map(m=>m.id)).toEqual(["hit-1-2","hit-1-1"]);
  expect(run.manifest.search?.windows[0]?.members.map(m=>m.rank)).toEqual([1,2]);
});

async function shootFixture() {
  const block = new Float32Array(2000).fill(-90);
  block.fill(-10,500,1100);
  const uploadedBytes:string[]=[];
  const f = await fixture(undefined,async()=>({startMs:0,blocks:[block.subarray(0,1000),block.subarray(1000)],length:block.length}),uploadedBytes);
  const library = await libraryFor(f);
  const paths = await Promise.all(["a","b","c"].map(async (sub,i)=>{
    const dir = join(f.root,"PRIVATE_SHOOT_DIRECTORY",sub);
    await mkdir(dir,{recursive:true});
    const path = join(dir,"PRIVATE_SHOOT_NAME.mp4");
    await writeFile(path,["first recording","second recording","third recording"][i]!);
    return path;
  }));
  const entries = await library.add("rushes",paths);
  const [first,second,third] = entries;
  if (!first || !second || !third) throw new Error("Incomplete fixture library");
  const samples = new Map(entries.map((entry,i)=>[entry.recordingSha256,{
    path:paths[i]!,bytes:["first recording","second recording","third recording"][i]!,
  }]));
  const proposeSample = async (hash:string) => {
    const sample=samples.get(hash);
    if (!sample || await readFile(sample.path,"utf8")!==sample.bytes) throw new Error("Unknown fixture recording");
    return f.run({video:sample.path,proposer:"gemini",grader:"gemini"});
  };
  Object.assign(fetch,{inMemoryShootProposal:proposeSample});
  f.account.searchRows = video_id=>video_id===third.indexedAssetId ? [] : [{video_id,rank:1,start:4,end:13}];
  const reset = () => {
    f.events.length = f.geminiRequests.length = uploadedBytes.length = 0;
    f.account.requests.length = f.account.requestMediaBytes.length = 0;
  };
  reset();
  const shoot = async (overrides:Partial<typeof f.options> & {grader?:string;proposer?:string;maxShootMoments?:number;query?:string[]}={}) => {
    const reply=await new AnalysisOrchestrator(f.deps).analyzeShoot({...f.options,video:undefined,library:"rushes",query:["opening"],
      snapSettings:{gapMs:250,windowMs:1000},...overrides},{progress:{report:event=>{if(event.message) f.events.push(event.message)}}});
    validateCliDocument("analyze",JSON.stringify({schemaVersion:1,...reply}));
    return reply;
  };
  return {...f,paths,library,first,second,third,shoot,reset,proposeSample,uploadedBytes};
}

function withoutRankedPaths<T extends {ranked:{path:string|null}[]}>(reply:T) {
  return {...reply,ranked:reply.ranked.map(({path,...fields})=>fields)};
}

it("whole shoot skips a failed entry and searches the rest",async()=>{
  const f=await shootFixture();
  f.account.entries.get(f.third.indexedAssetId!)!.status="failed";
  const reply=await f.shoot({grader:"twelvelabs"});
  validateCliDocument("analyze",JSON.stringify({schemaVersion:1,...reply}));
  const ready=[f.first,f.second];
  const hashes=ready.map(r=>r.recordingSha256).sort();
  expect(Object.keys(reply.candidatesByFingerprint).sort()).toEqual(hashes);
  expect(reply.results.map(r=>r.recordingSha256).sort()).toEqual(hashes);
  expect(reply.counts).toMatchObject({hitRecordings:2,runs:2,failedEntries:1});
  expect(f.events.filter(line=>/could not be indexed/i.test(line))).toEqual([
    expect.stringMatching(/1 entry could not be indexed.*delet.*add.*again/i),
  ]);
  const posts=f.account.requests.filter(r=>r.method==="POST");
  const searches=posts.filter(r=>r.path==="/search");
  expect(searches).toHaveLength(1);
  const form=new Map<string,string>(JSON.parse(searches[0]!.body));
  expect(JSON.parse(form.get("filter")!).id.sort()).toEqual(ready.map(r=>r.indexedAssetId).sort());
  const grades=posts.filter(r=>r.path==="/analyze/tasks");
  expect(grades.map(r=>JSON.parse(r.body).video.asset_id).sort()).toEqual(ready.map(r=>r.assetId).sort());
  expect(posts).toHaveLength(searches.length+grades.length);
  expect(f.uploadedBytes).toEqual([]);
  expect(f.account.requestMediaBytes.filter(Boolean)).toEqual([]);
  expect((await f.library.list(true)).entries).toContainEqual(expect.objectContaining({
    receiptId:f.third.receiptId,entryState:"failed",reason:"index-failed",
  }));
});

it("reports index-failed when every shoot entry failed and sends no search or media",async()=>{
  const f = await shootFixture();
  f.account.entryStatus = "failed";
  await expect(f.shoot()).rejects.toMatchObject({code:"PROVIDER_REFUSED",details:{reason:"index-failed",phase:"index"},
    message:expect.stringMatching(/nothing to search/i)});
  expect(f.events.filter(line=>/could not be indexed/i.test(line))).toEqual([
    expect.stringMatching(/3 entries could not be indexed.*delet.*add.*again/i),
  ]);
  expect((await f.library.list(true)).entries.filter(r=>r.entryState==="failed" && r.reason==="index-failed")).toHaveLength(3);
  expect(f.account.requests.filter(r=>r.method==="POST")).toEqual([]);
  expect(f.uploadedBytes).toEqual([]);
  expect(f.geminiRequests).toEqual([]);
  expect(f.account.requestMediaBytes.filter(Boolean)).toEqual([]);
});

it("records bytes and a proposal request when its stand-in analyzes one fixture recording",async()=>{
  const f=await shootFixture();
  await f.proposeSample(f.third.recordingSha256);
  expect(f.uploadedBytes).toEqual(["third recording"]);
  expect(f.geminiRequests.some(request=>request.includes("Index fixture."))).toBe(true);
  expect(f.account.requests).toEqual([]);
});

it.each(["file-missing","fingerprint-mismatch"])("whole-shoot-three-recordings %s",async reason=>{
  const f=await shootFixture();
  if (reason==="file-missing") await rm(f.paths[1]!);
  else await writeFile(f.paths[1]!,"replacement bytes");
  const reply=await f.shoot();
  expect(f.uploadedBytes).toEqual(["first recording"]);
  expect(f.account.requestMediaBytes.every(bytes=>bytes===0)).toBe(true);
  validateCliDocument("analyze",JSON.stringify({schemaVersion:1,...reply}));
  expect(reply.counts).toMatchObject({hitRecordings:2,runs:1,unmeasured:1});
  expect(reply.results).toContainEqual({recordingSha256:f.second.recordingSha256,state:"unmeasured",reason});
  expect(reply.ranked.find(row=>row.recordingSha256===f.second.recordingSha256)).toMatchObject({scheduled:false,path:f.paths[1]});
  expect(reply.ranked.filter(row=>row.scheduled)).toHaveLength(reply.counts.scheduled);
  expect(reply.candidatesByFingerprint[f.second.recordingSha256]).toMatchObject({
    recording:f.second.recording,candidates:[{start:100,end:325,precisionMs:{start:9000,end:9000},basis:{start:"search-hit",end:"search-hit"}}]});
  expect(reply.candidatesByFingerprint).not.toHaveProperty(f.third.recordingSha256);
  const analyses=(await filesBelow(f.options.outputRoot)).filter(file=>file.path.endsWith("/analysis.json"));
  expect(analyses).toHaveLength(1);
  const item=JSON.parse(analyses[0]!.body).items[0];
  expect(item.resolvedEdges).toMatchObject({start:{status:"measured"},endExclusive:{status:"measured"}});
  expect(item.proposal.chain).toHaveLength(2);
});

it("shoot-groups-by-fingerprint",async()=>{
  const f=await shootFixture();
  const alias=join(f.root,"also-first.mp4");
  await writeFile(alias,"first recording");
  await f.library.add("rushes",[alias]);
  f.reset();
  const foreign="eeeeeeeeeeeeeeeeeeeeeeee";
  f.account.searchRows=video_id=>video_id===f.first.indexedAssetId ?
    [{video_id:foreign,rank:1,start:0,end:4},{video_id,rank:2,start:4,end:8}] :
    video_id===f.second.indexedAssetId ? [{video_id,rank:3,start:8,end:12}] : [];
  const reply=await f.shoot({maxIncidents:2});
  expect(Object.keys(reply.candidatesByFingerprint).sort()).toEqual([f.first.recordingSha256,f.second.recordingSha256].sort());
  expect(reply.candidatesByFingerprint[f.first.recordingSha256]?.candidates).toMatchObject([{start:100,end:200}]);
  expect(reply.candidatesByFingerprint[f.second.recordingSha256]?.candidates).toMatchObject([{start:200,end:300}]);
  expect(reply.counts).toMatchObject({hitRecordings:2,unmatchedHits:1});
  expect(f.events.filter(line=>/unmatched/i.test(line))).toHaveLength(1);
  const searches=f.account.requests.filter(row=>row.path==="/search");
  expect(searches).toHaveLength(1);
  expect(new Map<string,string>(JSON.parse(searches[0]!.body)).get("filter")).toContain(f.first.indexedAssetId);
  expect(JSON.stringify([reply,f.events,f.account.requests,f.geminiRequests,await filesBelow(f.options.outputRoot)])).not.toContain(foreign);
});

it.each([undefined,"gemini","twelvelabs"])("shoot-search-no-fallback on grader %s",async grader=>{
  const f=await shootFixture();
  for (const [reason,status] of [["index-timeout",0],["network",503],["request-timeout",408],
    ["quota",402],["rate-limit",429],["key-refused",401],["media-limit",413],["invalid-reply",400]] as const) {
    f.reset();
    f.account.indexing=status===0;
    f.account.searchResponse=status ? ()=>Response.json({},{status}) : undefined;
    const error=await f.shoot({grader}).then(()=>undefined,e=>e);
    expect(f.uploadedBytes,reason).toEqual([]);
    expect(f.account.requestMediaBytes.filter(Boolean),reason).toEqual([]);
    expect(f.geminiRequests,reason).toEqual([]);
    expect(error,reason).toMatchObject({details:{reason}});
    expect(error.message).toContain("analyze --video FILE");
  }
  f.reset();
  const search = await import("../src/adapters/twelvelabs-search.js");
  const {ContractError} = await import("../src/domain/contract-error.js");
  f.account.indexing=false;
  const unavailable=vi.spyOn(search,"searchLibrary").mockRejectedValueOnce(
    new ContractError("CAPABILITY_MISSING","Fixture media unavailable.",{reason:"local-media-unavailable"}));
  try {
    await expect(f.shoot({grader})).rejects.toMatchObject({message:expect.stringContaining("analyze --video FILE"),
      details:{reason:"local-media-unavailable",enginePlan:{used:null,reason:"local-media-unavailable"}}});
    expect(f.uploadedBytes).toEqual([]);
    expect(f.geminiRequests).toEqual([]);
    expect(f.account.requestMediaBytes.filter(Boolean)).toEqual([]);
  } finally { unavailable.mockRestore(); }
  await writeFile(join(f.deps.receiptDirectory,"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.json"),"invalid");
  f.reset();
  await expect(f.shoot({grader})).rejects.toMatchObject({message:expect.stringContaining("analyze --video FILE"),
    details:{reason:"receipts-unreadable",sent:false}});
  expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
});

it.each([3,2])("keeps one hit per recording at B=1 and grades the top %i windows across the shoot",async limit=>{
  const f=await shootFixture();
  const ranked=[f.third,f.first,f.second];
  f.account.searchRows=video_id=>{
    const rank=ranked.findIndex(entry=>entry.indexedAssetId===video_id)+1;
    return [{video_id,rank,start:rank*2,end:rank*2+3}];
  };
  f.account.placement=null;
  const reply=await f.shoot({grader:"twelvelabs",maxIncidents:1,maxShootMoments:limit});
  const documents=ranked.map(entry=>reply.candidatesByFingerprint[entry.recordingSha256]);
  expect(documents.map(doc=>doc?.candidates.length)).toEqual([1,1,1]);
  expect(Object.keys(reply.candidatesByFingerprint)).toHaveLength(3);
  for (const [i,doc] of documents.entries()) {
    const start=(i+1)*50;
    expect(doc).toMatchObject({recording:{recordingSha256:ranked[i]!.recordingSha256},
      candidates:[{start,end:start+75}]});
  }
  expect(reply.counts).toMatchObject({hitRecordings:3,returned:3,kept:3,scheduled:limit,omitted:3-limit});
  expect(reply.ranked.map(row=>row.scheduled)).toEqual(ranked.map((_,i)=>i<limit));
  const graded=f.account.requests.filter(r=>r.method==="POST" && r.path==="/analyze/tasks")
    .map(r=>JSON.parse(r.body).video.asset_id).sort();
  expect(graded).toEqual(ranked.slice(0,limit).map(entry=>entry.assetId).sort());
});

it.each([false,true])("shoot-limit-one-run with an unscheduled file removed=%s",async removed=>{
  const f=await shootFixture();
  if (removed) await rm(f.paths[2]!);
  f.account.searchRows=video_id=>[{video_id,rank:video_id===f.first.indexedAssetId ? 1 : 2,start:4,end:13}];
  const reply=await f.shoot({maxShootMoments:1});
  expect(f.geminiRequests).toHaveLength(1);
  expect(await readdir(f.options.outputRoot)).toHaveLength(1);
  expect((await filesBelow(f.options.outputRoot)).filter(file=>file.path.endsWith("/manifest.json"))).toHaveLength(1);
  expect(reply.results).toEqual([{recordingSha256:f.first.recordingSha256,state:"run",runId:expect.any(String)}]);
  expect(reply.counts).toMatchObject({hitRecordings:3,returned:3,kept:3,scheduled:1,omitted:2,runs:1,unmeasured:0});
  expect(reply.ranked.map(row=>row.scheduled)).toEqual([true,false,false]);
});

it("shoot-disclosure-before-request",async()=>{
  const f=await shootFixture();
  // This entry was ready locally. Without a hit its live queue must not delay grading.
  f.account.entries.get(f.third.indexedAssetId!)!.status="indexing";
  f.account.searchRows=video_id=>video_id===f.third.indexedAssetId ? [] :
    [{video_id,rank:video_id===f.first.indexedAssetId ? 1 : 2,start:4,end:13}];
  const reply=await f.shoot({maxShootMoments:1});
  const firstWire=f.events.findIndex(line=>line.startsWith("wire:"));
  const firstGrade=f.events.indexOf("wire:gemini");
  const beforeSearch=f.events.slice(0,firstWire).join("\n");
  expect(beforeSearch).toMatch(/Twelve Labs.*0 recordings.*0 (?:s|seconds).*0 bytes/i);
  expect(beforeSearch).toMatch(/Gemini grades at most 1 recordings, 20 seconds, 16 bytes/);
  expect(f.events.slice(firstWire,firstGrade).join("\n")).toMatch(/Gemini.*15 bytes/i);
  expect(f.account.requestMediaBytes.filter(Boolean)).toEqual([]);
  expect(f.uploadedBytes).toEqual(["first recording"]);
  expect(f.geminiRequests).toHaveLength(1);
  expect(reply.counts.hitRecordings).toBe(2);
  expect(Object.keys(reply.candidatesByFingerprint)).toHaveLength(2);
});

it("shoot-path-private",async()=>{
  const f=await shootFixture();
  await rm(f.paths[1]!);
  const reply=await f.shoot();
  const files=await filesBelow(f.options.outputRoot);
  expect(files.some(row=>row.path.endsWith("/manifest.json"))).toBe(true);
  const surfaces={reply:withoutRankedPaths(reply),files:files.map(row=>row.body),events:f.events,libraryRequests:f.account.requests,graderRequests:f.geminiRequests};
  for (const marker of ["PRIVATE_SHOOT_DIRECTORY","PRIVATE_SHOOT_NAME",f.root])
    expect(Object.keys(surfaces).filter(key=>JSON.stringify(surfaces[key as keyof typeof surfaces]).includes(marker)),marker).toEqual([]);
  expect(JSON.stringify(await filesBelow(f.deps.receiptDirectory))).toContain("PRIVATE_SHOOT_DIRECTORY");
});

it("serves the shoot reply from analyze without a recording or context provider",async()=>{
  const f=await shootFixture();
  f.account.entries.get(f.third.indexedAssetId!)!.status="failed";
  const recipe=join(f.root,"shoot-recipe.json");
  await writeFile(recipe,JSON.stringify(f.options.recipe));
  const {program}=await import("../src/cli-main.js");
  const service=await import("../src/services/analyze.js");
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  vi.spyOn(service,"createDefaultAnalysisOrchestrator").mockImplementation(()=>new AnalysisOrchestrator(f.deps));
  const stdout=vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk));return true;});
  try {
    await program.parseAsync(["analyze","--library","rushes","--query","opening","--route","two-engines","--json",
      "--recipe-file",recipe,"--output",f.options.outputRoot,"--max-shoot-moments","1"],{from:"user"});
    const reply=validateCliDocument("analyze",stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(reply.counts).toMatchObject({hitRecordings:2,runs:1,scheduled:1,omitted:1,failedEntries:1});
    expect(f.events.filter(line=>/could not be indexed/i.test(line))).toEqual([
      expect.stringMatching(/^1 entry could not be indexed\..*deleted and added again\.\n$/),
    ]);
    expect(reply.enginePlan.disclosures[0]).toContain("0 bytes");
    expect(f.uploadedBytes).toHaveLength(1);
    const manifests=(await filesBelow(f.options.outputRoot)).filter(file=>file.path.endsWith("/manifest.json"));
    expect(manifests).toHaveLength(1);
    for (const {body} of manifests) {
      const manifest=JSON.parse(body);
      expect(manifest.enginePlan.disclosures[0]).toBe(reply.enginePlan.disclosures[0]);
    }
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it("shoot-path-private continues after one hit source fails clock verification",async()=>{
  const f=await shootFixture();
  f.deps.extractScreenshot.mockImplementation(captureFixtureStill);
  f.account.placedVerdict=()=>({...verdict,placement:{start:126,end:275},evidence:{timestamp:"00:00:05"}});
  const original=f.deps.withSourceRecording;
  f.deps.withSourceRecording=async (path,...args)=>{
    if (await readFile(path,"utf8")==="first recording") throw new Error("PRIVATE_SHOOT_NAME");
    return original(path,...args);
  };
  const reply=await f.shoot();
  validateCliDocument("analyze",JSON.stringify({schemaVersion:1,...reply}));
  expect(f.uploadedBytes).toEqual(["second recording"]);
  expect(reply.results).toContainEqual({recordingSha256:f.first.recordingSha256,state:"failed",receiptId:f.first.receiptId,reason:"unexpected_failure"});
  expect(reply.results).toContainEqual({recordingSha256:f.second.recordingSha256,state:"run",runId:expect.any(String)});
  const outcome=(await filesBelow(f.options.outputRoot)).find(file=>file.path.endsWith("/analysis-outcome.json"));
  expect(JSON.parse(outcome!.body)).toMatchObject({candidates:{selected:1,failed:1},
    failures:[{reason:"invalid-reply",code:"evidence_out_of_range"}]});
  expect(reply.counts).toMatchObject({runs:1,unmeasured:0,hitRecordings:2});
  expect(JSON.stringify([withoutRankedPaths(reply),f.events,await filesBelow(f.options.outputRoot)])).not.toContain("PRIVATE_SHOOT_NAME");
});

it("continues the shoot when one hit recording cannot acquire snapshot storage",async()=>{
  const f=await shootFixture();
  const scratch=await import("../src/adapters/scratch.js");
  const create=vi.spyOn(scratch,"createScratch").mockRejectedValueOnce(new Error("PRIVATE_SHOOT_DIRECTORY"));
  try {
    const reply=await f.shoot();
    const [failed,graded]=[f.first,f.second].sort((a,b)=>a.recordingSha256.localeCompare(b.recordingSha256));
    expect(reply.results).toEqual([
      {recordingSha256:failed!.recordingSha256,state:"failed",receiptId:failed!.receiptId,reason:"unexpected_failure"},
      {recordingSha256:graded!.recordingSha256,state:"run",runId:expect.any(String)},
    ]);
    expect(reply.counts).toMatchObject({hitRecordings:2,runs:1,unmeasured:0});
    expect(f.uploadedBytes).toEqual([graded===f.first ? "first recording" : "second recording"]);
    expect(JSON.stringify([withoutRankedPaths(reply),f.events])).not.toContain("PRIVATE_SHOOT_DIRECTORY");
  } finally { create.mockRestore(); }
});

it("shoot-groups-by-fingerprint grades adjacent cuts of one recording on their own assets",async()=>{
  const f=await fixture();
  const source=f.deps.withSourceRecording;
  f.deps.withSourceRecording=(path,options,needs,tell,consume)=>source(path,options,needs,tell,async(file,clock,audio,picture)=>{
    if (!options.from && !options.to) return consume(file,clock,audio,picture);
    const cut=join(f.root,"cut-"+clock.from+".mp4");
    await writeFile(cut,"fixture cut "+clock.from+" through "+clock.to);
    return consume(cut,clock,audio,picture);
  });
  const indexed=[];
  const alias=join(f.root,"alias.mp4");
  await writeFile(alias,await readFile(f.video));
  for (const [from,to,video] of [["0","10",f.video],["10","20",alias]]) {
    const run=await f.run({...searchRun,from,to,video});
    indexed.push(run.manifest.library!.find(entry=>entry.operation==="index")!);
  }
  const [left,right]=indexed;
  if (!left || !right) throw new Error("Missing fixture cuts.");
  expect(left.assetId).not.toBe(right.assetId);
  expect(left.recordingSha256).toBe(right.recordingSha256);
  f.account.searchRows=video_id=>video_id===left.indexedAssetId ? [{video_id,rank:1,start:8,end:10}] : [{video_id,rank:1,start:0,end:2}];
  f.account.requests.length=0;
  f.account.placement=null;
  const reply=await new AnalysisOrchestrator(f.deps).analyzeShoot({...f.options,video:undefined,library:"rushes",
    query:["opening"],grader:"twelvelabs",detailConcurrency:2});
  expect(reply.counts).toMatchObject({hitRecordings:1,runs:1,scheduled:2,omitted:0});
  validateCliDocument("analyze",JSON.stringify({schemaVersion:1,...reply}));
  expect(reply.ranked.map(row=>row.path)).toEqual([f.video,alias]);
  expect(reply.candidatesByFingerprint[left.recordingSha256]?.candidates.map(row=>[row.start,row.end])).toEqual([[200,250],[250,300]]);
  const grades=f.account.requests.filter(r=>r.method==="POST" && r.path==="/analyze/tasks").map(r=>JSON.parse(r.body));
  expect(grades).toHaveLength(2);
  expect(grades).toEqual(expect.arrayContaining([
    expect.objectContaining({video:{type:"asset_id",asset_id:left.assetId},start_time:6,end_time:10}),
    expect.objectContaining({video:{type:"asset_id",asset_id:right.assetId},start_time:0,end_time:4}),
  ]));
  const manifests=await filesBelow(f.options.outputRoot);
  const row=reply.results.find(r=>r.state==="run");
  expect(row?.state).toBe("run");
  if (row?.state==="run") {
    const result=manifests.find(file=>file.path.endsWith("/"+row.runId+"/analysis-outcome.json"));
    expect(JSON.parse(result!.body).candidates).toMatchObject({selected:2,failed:0,rejected:2});
  }
});

it("shoot search creates no multipart session and grades a large hit on its indexed asset",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const [entry] = await (await libraryFor(f)).add("rushes",[f.video]);
  expect(account.sessions).toHaveLength(1);
  expect(account.parts.length).toBeGreaterThan(0);
  expect(entry?.storageHost).toBe("storage.invalid");
  const shoot = (forbidTwelvelabsMultipart:boolean)=>new AnalysisOrchestrator(f.deps).analyzeShoot({
    ...f.options,video:undefined,library:"rushes",query:["opening"],grader:"twelvelabs",forbidTwelvelabsMultipart,
  });
  const rows=account.searchRows;
  account.searchRows=()=>[];
  account.wire.length=account.requests.length=account.requestMediaBytes.length=0;
  expect((await shoot(false)).counts).toMatchObject({hitRecordings:0,runs:0});
  expect(account.requests.filter(row=>row.path==="/search")).toHaveLength(1);
  account.searchRows=rows;
  expect((await shoot(true)).results).toEqual([
    {recordingSha256:entry!.recordingSha256,state:"failed",receiptId:entry!.receiptId,reason:"media-limit"},
  ]);
  expect(account.requests.filter(row=>row.path==="/analyze/tasks")).toHaveLength(0);
  expect((await shoot(false)).counts).toMatchObject({hitRecordings:1,runs:1,scheduled:1});
  const grades=account.requests.filter(row=>row.method==="POST" && row.path==="/analyze/tasks");
  expect(grades.map(row=>JSON.parse(row.body).video)).toEqual([{type:"asset_id",asset_id:entry!.assetId}]);
  expect(account.wire.filter(row=>row.url===sessionEndpoint || row.method==="PUT")).toEqual([]);
  expect(account.requestMediaBytes.filter(Boolean)).toEqual([]);
  expect(account.sessions).toHaveLength(1);
},30_000);

async function routeCli(f: Awaited<ReturnType<typeof fixture>>, source: "ambient" | "ambient-only" | "command" | "missing",
  setting?: string, engines?: {proposer?:string;grader?:string}) {
  const {program} = await import("../src/cli-main.js");
  const settings = await import("../src/cli-settings.js");
  const {userSettingsPath} = await import("../src/key-command-settings.js");
  const {writeFixtureRuntime} = await import("./helpers/key-command-runtime.js");
  const settingsPath = userSettingsPath(f.root, process.platform)!;
  await mkdir(dirname(settingsPath),{recursive:true,mode:0o700});
  const environment: NodeJS.ProcessEnv = source === "ambient-only" ? {} : {GEMINI_API_KEY:"synthetic-gemini-key"};
  const data: Record<string,unknown> = {};
  if (setting) data.defaultRoute = setting;
  if (source === "ambient" || source === "ambient-only") environment.TWELVELABS_API_KEY = "synthetic-twelve";
  if (source === "command") {
    data.keyCommands = {twelvelabs:[writeFixtureRuntime(f.root),"-e","process.stdout.write('synthetic-twelve')"]};
  }
  await writeFile(settingsPath,JSON.stringify(data),{mode:0o600});
  const config = settings.createCliSettings({cwd:f.root,accountHome:f.root,mode:"clean",environment});
  vi.spyOn(settings,"cliSettings").mockReturnValue(config);
  const recipe = join(f.root,"recipe.json");
  await writeFile(recipe,JSON.stringify({id:"fixture",label:"Fixture",description:"Fixture.",
    indexInstruction:"Index fixture.",interrogationInstruction:"Grade fixture.",engines}));
  vi.spyOn(await import("../src/services/analyze.js"),"analyzeMeeting")
    .mockImplementation((options,execution)=>new AnalysisOrchestrator(f.deps).analyze(options,execution));
  const receipts = await import("../src/adapters/twelvelabs-receipts.js");
  const readReceipts = receipts.readScratchReceipts;
  vi.spyOn(receipts,"readScratchReceipts").mockImplementation((path,create,all)=>readReceipts(path ?? f.deps.receiptDirectory,create,all));
  const out = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk)); return true;});
  const invoke = async (args:string[]) => {
    out.mockClear();
    await program.parseAsync(args,{from:"user"});
    return out.mock.calls.map(([chunk])=>String(chunk)).join("");
  };
  const analyze = async (...args:string[]) => {
    const reply = JSON.parse(await invoke(["analyze","--json","--source","none","--video",f.video,
      "--recipe-file",recipe,"--output",join(f.root,"cli"),"--no-calibrate","--no-derived-transcript","--no-screenshots",...args]));
    const manifest = JSON.parse(await readFile(join(reply.runFolder,"manifest.json"),"utf8"));
    return {reply,manifest};
  };
  return {analyze,invoke,config};
}

const shootArgs = ["analyze","--json","--library","rushes","--query","opening"];

it.each(["missing","command"] as const)("previews and searches with zero grading windows and a %s grader key",async source=>{
  const f=await shootFixture();
  try {
    const cli=await routeCli(f,"ambient-only");
    if (source==="command") {
      const report=cli.config.keyReport.bind(cli.config);
      vi.spyOn(cli.config,"keyReport").mockImplementation(engine=>engine==="twelvelabs" ? report(engine) :
        {source:"command",present:true,state:"unverified"});
    }
    const key=vi.spyOn(cli.config,"providerKey");
    vi.spyOn(await import("../src/services/analyze.js"),"createDefaultAnalysisOrchestrator")
      .mockImplementation(()=>new AnalysisOrchestrator(f.deps));
    const args=[...shootArgs,"--query","closing","--max-shoot-moments","0","--grader","gemini",
      "--recipe-file",join(f.root,"recipe.json"),"--output",f.options.outputRoot];
    const route={proposer:{engine:"twelvelabs",model:"marengo3.0",source:"flag"},grader:{engine:"none",model:null,source:"flag"}};
    const preview=validateCliDocument("analyze",await cli.invoke([...args,"--dry-run"]));
    expect(preview.keys.gemini.present).toBe(source==="command");
    expect(preview.keys.twelvelabs.present).toBe(true);
    expect(preview.enginePlan).toMatchObject({planned:route,expected:route,used:null,retention:{gemini:null}});
    expect(key).not.toHaveBeenCalled();
    expect(f.account.requests).toEqual([]);
    const io=await import("node:fs/promises");
    const stats=vi.spyOn(io,"stat"),opens=vi.spyOn(io,"open");
    const reply=validateCliDocument("analyze",await cli.invoke(args));
    expect(key.mock.calls).toEqual([["twelvelabs"]]);
    expect([...stats.mock.calls,...opens.mock.calls].some(([path])=>f.paths.includes(String(path)))).toBe(false);
    expect(reply.enginePlan).toMatchObject({planned:route,used:route,expected:null,retention:{gemini:null,twelvelabs:"keep"}});
    expect(reply.enginePlan).not.toHaveProperty("graderToldClaim");
    expect(reply.enginePlan.disclosures.slice(0,2)).toEqual([
      "Twelve Labs receives the search query only. 0 recordings, 0 seconds, 0 bytes of media.",
      "Nothing is graded: the shoot limit is 0. No recording is opened or sent.",
    ]);
    expect(reply.results).toEqual([]);
    expect(reply.counts).toMatchObject({hitRecordings:2,returned:4,kept:4,scheduled:0,omitted:4,unmeasured:0,runs:0});
    const sources=[f.first,f.second].sort((a,b)=>a.recordingSha256.localeCompare(b.recordingSha256));
    const expected=[1,2].flatMap(queryOrdinal=>sources.map(entry=>{
      const recordingSha256=entry.recordingSha256;
      const candidateId=reply.candidatesByFingerprint[recordingSha256].candidates[queryOrdinal-1].id;
      return {recordingSha256,candidateId,queryOrdinal,rank:1,scheduled:false,path:f.paths[entry===f.first ? 0 : 1]};
    }));
    expect(reply.ranked).toEqual(expected);
    const plain=await cli.invoke(args.filter(arg=>arg!=="--json"));
    expect(plain.trimEnd().split("\n")).toEqual([...expected.map(row=>[row.rank,row.queryOrdinal,row.recordingSha256,
      row.candidateId,"unscheduled",row.path].join("\t")),"2 hit recordings, 0 runs, 0 unmeasured."]);
    f.account.searchRows=()=>[];
    const empty=validateCliDocument("analyze",await cli.invoke(args));
    expect(empty).toMatchObject({ranked:[],results:[],counts:{scheduled:0,runs:0,omitted:0}});
    expect(f.geminiRequests).toEqual([]);
    expect(f.uploadedBytes).toEqual([]);
    expect(f.account.requests.filter(r=>r.method==="POST").every(r=>r.path==="/search")).toBe(true);
    await expect(stat(f.options.outputRoot)).rejects.toMatchObject({code:"ENOENT"});
  } finally {vi.restoreAllMocks();}
});

it.each(["ambient-only","ambient"] as const)("names the shoot finder and discloses each recipient before contact (%s)",async source=>{
  const f=await shootFixture();
  try {
    const cli=await routeCli(f,source);
    vi.spyOn(await import("../src/services/analyze.js"),"createDefaultAnalysisOrchestrator")
      .mockImplementation(()=>new AnalysisOrchestrator(f.deps));
    const reply=validateCliDocument("analyze",await cli.invoke([...shootArgs,"--recipe-file",join(f.root,"recipe.json"),
      "--output",f.options.outputRoot,"--no-calibrate","--no-derived-transcript","--no-screenshots"]));
    const searches=f.account.requests.filter(r=>r.method==="POST" && r.path==="/search");
    expect(searches).toHaveLength(1);
    expect(new Map<string,string>(JSON.parse(searches[0]!.body)).get("query_text")).toBe("opening");
    expect(reply.counts.hitRecordings).toBe(2);
    const grader=source==="ambient-only" ? "twelvelabs" : "gemini";
    expect(reply.enginePlan.used).toMatchObject({proposer:{engine:"twelvelabs",source:"flag"},grader:{engine:grader}});
    const first=f.events.findIndex(line=>line.startsWith("wire:"));
    expect(first).toBeGreaterThan(0);
    const disclosures=f.events.slice(0,first).join("\n");
    expect(disclosures).toMatch(/Twelve Labs.*query only.*0 recordings, 0 seconds, 0 bytes/);
    expect(disclosures).toContain(grader==="gemini" ? "Gemini grades at most 3 recordings, 60 seconds, 46 bytes"
      : "Twelve Labs grades at most 3 indexed recordings, 60 seconds, 0 new recording bytes");
  } finally {vi.restoreAllMocks();}
});

async function expectShootRouteConflict(args:string[],setting?:string) {
  const f=await shootFixture();
  try {
    const cli=await routeCli(f,"ambient",setting);
    const service=await import("../src/services/analyze.js");
    const create=vi.spyOn(service,"createDefaultAnalysisOrchestrator")
      .mockImplementation(()=>new AnalysisOrchestrator(f.deps));
    for (const flags of [[],["--dry-run"]]) {
      await expect(cli.invoke([...shootArgs,...args,...flags])).rejects.toMatchObject({
        code:"USAGE",details:{reason:"route-conflict"},
      });
    }
    expect(create).not.toHaveBeenCalled();
    expect(service.analyzeMeeting).not.toHaveBeenCalled();
    expect(f.account.requests).toEqual([]);
    expect(f.geminiRequests).toEqual([]);
    expect(f.uploadedBytes).toEqual([]);
    expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
  } finally {vi.restoreAllMocks();}
}

it.each(["flag","setting"])("refuses a one-engine shoot before either engine receives a request (%s)",async origin=>{
  await expectShootRouteConflict(origin==="flag" ? ["--route","one-engine"] : [],origin==="setting" ? "one-engine" : undefined);
});

it("refuses a shoot with Gemini proposing before either engine receives a request",async()=>{
  await expectShootRouteConflict(["--proposer","gemini"]);
});

it.each([false,true])("ambient-key-no-second-recipient pending=%s",async pending=>{
  const f = await fixture();
  const asset = pending ? JSON.parse(await readFile(await pendingAsset(f),"utf8")).receipt.assetId : undefined;
  f.account.requests.length = f.events.length = 0;
  try {
    const cli = await routeCli(f,"ambient");
    const {reply,manifest} = await cli.analyze();
    const requests = f.account.requests.map(r=>r.method+" "+r.path);
    if (pending) {
      expect(requests).toContain("DELETE /assets/"+asset);
      const allowed = new Set(["DELETE /assets/"+asset,"GET /assets/"+asset,"GET /assets/"+asset+"/entities",
        "GET /assets/"+asset+"/indexed-assets","GET /knowledge-stores"]);
      expect(requests.filter(request=>!allowed.has(request))).toEqual([]);
      expect(f.events.slice(0,f.events.indexOf("wire:twelvelabs")).join(" ")).toMatch(/Retrying deletion.*No material/);
      expect(reply.engineCalls).toContainEqual(expect.objectContaining({role:"cleanup",bytes:0,material:"none"}));
    } else expect(requests).toEqual([]);
    expect(reply.enginePlan).toMatchObject({used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}},reason:"second-key-ambient"});
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
  } finally {vi.restoreAllMocks();}
});

it.each([true,false])("route-one-engine-wins flag=%s",async flag=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"command",flag ? "two-engines" : "one-engine");
    const {reply,manifest} = await cli.analyze(...(flag ? ["--route","one-engine"] : []));
    expect(f.account.requests.map(r=>r.method+" "+r.path)).toEqual([]);
    expect(reply.enginePlan.used).toMatchObject({proposer:{engine:"gemini"},grader:{engine:"gemini"}});
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
  } finally {vi.restoreAllMocks();}
});

it("route-two-engines-key-missing",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"missing");
    const {reply,manifest} = await cli.analyze("--route","two-engines");
    expect(reply.enginePlan).toMatchObject({reason:"second-key-missing",used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
    expect([...new Set(manifest.engineCalls.filter((r:{material:string})=>r.material!=="none").map((r:{engine:string})=>r.engine))]).toEqual(["gemini"]);
    expect(f.events.join(" ")).toContain("second-key-missing");
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it.each(["ambient","command"] as const)("route-provenance-no-key %s",async source=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,source);
    const plain = await cli.invoke(["doctor"]);
    const json = await cli.invoke(["doctor","--json"]);
    expect(f.account.requests).toEqual([]);
    const {reply,manifest} = await cli.analyze();
    for (const output of [plain,json,...f.events,JSON.stringify(reply),JSON.stringify(manifest)]) {
      expect(output).not.toMatch(/synthetic-(?:twelve|gemini)|stdout\.write\('/);
    }
    expect(JSON.parse(json).keys.twelvelabs.onPurpose).toBe(source==="command");
  } finally {vi.restoreAllMocks();}
});

it.each([
  {setting:"one-engine",args:[],refused:true},
  {setting:"one-engine",args:["--route","two-engines"],refused:false},
  {setting:"one-engine",args:["--grader","twelvelabs"],refused:false},
  {setting:"one-engine",args:["--proposer","twelvelabs"],refused:false},
  {setting:"two-engines",args:["--route","one-engine"],refused:true},
])("recipe names Twelve Labs under $setting with $args",async ({setting,args,refused})=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient",setting,{proposer:"twelvelabs"});
    const run = cli.analyze(...args);
    if (refused) {
      await expect(run).rejects.toMatchObject({code:"USAGE",details:{reason:"route-conflict"}});
      expect(f.account.requests).toEqual([]);
    } else {
      const {reply} = await run;
      expect(reply.enginePlan.used.proposer.engine).toBe("twelvelabs");
      expect(f.account.requests.some(r=>r.method==="POST" && r.path==="/assets")).toBe(true);
    }
  } finally {vi.restoreAllMocks();}
});

it("previews an unspecified proposer without acquiring an ambient recipient",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient");
    const doctor = validateCliDocument("doctor",await cli.invoke(["doctor","--json"]));
    expect(doctor.routeHint).toContain("--route two-engines");
    expect(doctor.libraryRouteHint).toMatch(/--library.*Twelve Labs/);
    expect(doctor.routes).toEqual({
      default:{proposer:"gemini",grader:"gemini",reason:"second-key-ambient"},
      "two-engines":{proposer:"twelvelabs",grader:"gemini",reason:"route-flag"},
      "one-engine":{proposer:"gemini",grader:"gemini",reason:"route-flag"},
    });
    const preview = validateCliDocument("analyze",await cli.invoke(["analyze","--dry-run","--json",
      "--source","none","--video",f.video,"--grader","gemini"]));
    expect(preview.keys.twelvelabs).toEqual({present:true,onPurpose:false,source:"environment"});
    expect(preview.enginePlan).toMatchObject({reason:"second-key-ambient",used:null,expected:{proposer:{engine:"gemini"}}});
    const {reply} = await cli.analyze("--grader","gemini");
    expect(reply.enginePlan.used).toMatchObject({proposer:{engine:"gemini"},grader:{engine:"gemini"}});
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it("rejects an unknown account route before sending or echoing its value",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient","private-fixture-route");
    await expect(cli.analyze()).rejects.toMatchObject({code:"USAGE",details:{reason:"invalid-route"},
      message:expect.not.stringContaining("private-fixture-route")});
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it("adds a large recording to a library in pieces and reuses its kept receipt",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  const library = await libraryFor(f);
  await truncate(f.video,200_000_001);
  await expect(library.add("rushes",[f.video],true)).rejects.toMatchObject({details:{reason:"media-limit",phase:"prepare",sent:false}});
  expect(account.wire).toEqual([]);
  account.beforePiece = async()=>{
    expect(f.events).toContain("Twelve Labs storage host for this recording: storage.invalid.");
  };
  const [kept] = await library.add("rushes",[f.video]);
  expect(f.events.slice(0,3).join(" ")).toContain("deletion of pieces is unconfirmed");
  expect(kept).toMatchObject({state:"kept",owned:true,retention:"keep",sourceState:"present",entryState:"ready",
    assetId:account.sessions[0]!.reply.asset_id,storageHost:"storage.invalid"});
  expect((await library.add("rushes",[f.video]))[0]).toMatchObject({receiptId:kept!.receiptId,owned:false});
  expect(account.sessions).toHaveLength(1);
  expect(account.entryCreates).toHaveLength(1);
});

it("counts an abandoned library upload in live and local listings and doctor",async()=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  const library = await libraryFor(f);
  await truncate(f.video,200_000_001);
  account.changeReply = reply=>{reply.upload_urls=[];};
  await expect(library.add("rushes",[f.video])).rejects.toMatchObject({details:{reason:"media-limit",sent:false}});
  const pending = {state:"pending",reason:"multipart-unfinished",expiresAt:account.sessions[0]!.reply.expires_at};
  for (const local of [false,true]) {
    expect(await library.list(local)).toMatchObject({pendingMultipart:1,lastKnown:local,entries:[pending]});
  }
  expect(await library.delete((await library.list(true)).entries[0]!.receiptId)).toMatchObject(pending);
  await expect(library.add("rushes",[f.video])).rejects.toBeDefined();
  expect(account.sessions).toHaveLength(1);
  const receipts = await import("../src/adapters/twelvelabs-receipts.js");
  const scan = await receipts.readScratchReceipts(f.deps.receiptDirectory);
  const {program} = await import("../src/cli-main.js");
  vi.spyOn(receipts,"readScratchReceipts").mockResolvedValue(scan);
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  try {
    await program.parseAsync(["doctor","--json"],{from:"user"});
    expect(JSON.parse(stdout.mock.calls.map(([chunk])=>chunk).join("")).scratchReceipts.pendingMultipart).toBe(1);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it("storage-host-refused announces the default fallback before Gemini receives the recording",async()=>{
  const account = new MultipartAccount();
  account.changeReply = reply=>{for (const address of reply.upload_urls) address.url=address.url.replace("storage.invalid","fixture.internal");};
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  const {program} = await import("../src/cli-main.js");
  const service = await import("../src/services/analyze.js");
  vi.stubEnv("GEMINI_API_KEY","synthetic-gemini-key");
  vi.stubEnv("TWELVELABS_API_KEY","synthetic-twelve");
  const stdout = vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
  vi.spyOn(process.stderr,"write").mockImplementation(chunk=>{f.events.push(String(chunk)); return true;});
  vi.spyOn(service,"analyzeMeeting").mockImplementation((options,execution)=>
    new AnalysisOrchestrator(f.deps).analyze({...options,recipe:f.recipe},execution));
  try {
    await program.parseAsync(["analyze","--json","--route","two-engines","--source","none","--video",f.video,"--output",join(f.root,"cli"),
      "--no-calibrate","--no-derived-transcript","--no-screenshots"],{from:"user"});
    const notice = "Twelve Labs could not propose (storage-host-refused). Using Gemini to propose and grade. No recording bytes were sent to Twelve Labs.";
    const announcement = f.events.findIndex(line=>line.includes(notice));
    expect(announcement).toBeGreaterThanOrEqual(0);
    expect(f.events.indexOf("wire:gemini")).toBeGreaterThan(announcement);
    expect(account.wire.map(request=>request.url)).toEqual([sessionEndpoint]);
    expect(account.parts).toHaveLength(0);
    const reply = validateCliDocument("analyze",stdout.mock.calls.map(([chunk])=>chunk).join(""));
    expect(reply.warnings).toContain(notice);
    expect(reply.enginePlan).toMatchObject({reason:"storage-host-refused",planned:{proposer:{engine:"twelvelabs"},grader:{engine:"gemini"}},
      used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
    for (const role of ["proposer","grader"])
      expect(reply.engineCalls).toContainEqual(expect.objectContaining({role,engine:"gemini",state:"sent"}));
    expect(reply.library).toMatchObject([{state:"pending",reason:"multipart-unfinished",uploadId:account.sessions[0]!.reply.upload_id}]);
    const manifest = JSON.parse(await readFile(join(reply.runFolder,"manifest.json"),"utf8"));
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
    expect(manifest.library).toEqual(reply.library);
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); }
});

it.each([
  {name:"ambient-key-no-multipart-session",source:"ambient",args:[],reason:"second-key-ambient"},
  {name:"one-engine-no-multipart-session",source:"command",args:["--route","one-engine"],reason:null},
] as const)("$name",async ({source,args,reason})=>{
  const account = new MultipartAccount();
  const f = await fixture(account);
  await truncate(f.video,200_000_001);
  try {
    const cli = await routeCli(f,source);
    expect(cli.config.keyReport("twelvelabs")).toMatchObject({present:true,source:source === "ambient" ? "environment" : "command"});
    const {reply,manifest} = await cli.analyze(...args);
    expect(account.sessions).toHaveLength(0);
    expect(account.wire.map(r=>[r.method,r.url])).toEqual([]);
    expect(f.geminiRequests.length).toBeGreaterThan(0);
    expect(reply.enginePlan).toMatchObject({reason,used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
    expect(reply.enginePlan.uploadMode).toBeUndefined();
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
  } finally {vi.restoreAllMocks();}
});

const librarySearchArgs = ["--library","rushes","--query","opening"];

it("library-names-second-engine",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient");
    const run = await cli.analyze(...librarySearchArgs).then(result=>({result}), (error:unknown)=>({error}));
    expect(f.account.requests.filter(r=>r.method==="POST" && r.path==="/search")).toHaveLength(1);
    if ("error" in run) throw run.error;
    const {reply,manifest} = run.result;
    const first = f.events.findIndex(line=>line.startsWith("wire:"));
    expect(first).toBeGreaterThan(0);
    const opening = f.events.slice(0,first).join(" ");
    expect(opening).toMatch(/Twelve Labs.*uploads missing media/);
    expect(opening).toContain("Gemini grades selected video");
    const roles = {proposer:{engine:"twelvelabs",model:"marengo3.0",source:"flag"},grader:{engine:"gemini"}};
    expect(reply.enginePlan.used).toMatchObject(roles);
    expect(manifest.enginePlan).toEqual(reply.enginePlan);
    f.account.requests.length = 0;
    vi.spyOn(await import("../src/services/source-recording.js"),"withSourceRecording").mockImplementation(f.deps.withSourceRecording);
    const preview = JSON.parse(await cli.invoke(["analyze","--json","--dry-run","--source","none","--video",f.video,...librarySearchArgs]));
    expect(preview.enginePlan.expected).toMatchObject(roles);
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it.each(["flag","setting"] as const)("library-route-conflict %s",async origin=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient",origin==="setting" ? "one-engine" : undefined);
    const error = await cli.analyze(...librarySearchArgs,...(origin==="flag" ? ["--route","one-engine"] : []))
      .then(()=>null,(cause:unknown)=>cause);
    expect(f.account.requests.map(r=>r.method+" "+r.path)).toEqual([]);
    expect(error).toMatchObject({code:"USAGE",details:{reason:"route-conflict"}});
  } finally {vi.restoreAllMocks();}
});

it("ambient-key-still-one-engine",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient");
    const named = await cli.analyze(...librarySearchArgs);
    expect(named.reply.enginePlan.used.grader.engine).toBe("gemini");
    f.account.requests.length = 0;
    const ordinary = await cli.analyze();
    expect(f.account.requests.map(r=>r.method+" "+r.path)).toEqual([]);
    expect(ordinary.reply.enginePlan).toMatchObject({reason:"second-key-ambient",
      used:{proposer:{engine:"gemini"},grader:{engine:"gemini"}}});
  } finally {vi.restoreAllMocks();}
});

it.each([["--route","two-engines"],["--proposer","twelvelabs"],["--grader","twelvelabs"]])(
  "allows a named library with a one-engine setting overridden by %s %s",async (flag,value)=>{
    const f = await fixture();
    try {
      const cli = await routeCli(f,"ambient","one-engine");
      const {reply} = await cli.analyze(...librarySearchArgs,flag,value);
      expect(f.account.requests.some(r=>r.path==="/search")).toBe(true);
      expect(reply.enginePlan.used.grader.engine).toBe(flag==="--grader" ? "twelvelabs" : "gemini");
    } finally {vi.restoreAllMocks();}
  });

it.each([
  ["--library","private-example","--proposer","gemini","--grader","gemini"],
  ["--library","private-example","--proposer","gemini"],
  ["--library","private-example","--query","private-example","--proposer","gemini","--grader","twelvelabs"],
  ["--query","private-example","--proposer","gemini"],
])("refuses unusable library or caller query before contact: %j",async (...args)=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient");
    const error = await cli.analyze(...args).then(()=>null,(cause:unknown)=>cause);
    expect(f.events.filter(line=>line.startsWith("wire:"))).toEqual([]);
    expect(error).toMatchObject({code:"USAGE",details:{reason:"route-conflict"},message:expect.not.stringContaining("private-example")});
  } finally {vi.restoreAllMocks();}
});

it.each(["flag","recipe"] as const)("keeps a Gemini proposer selected by %s with a named library",async origin=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"ambient",undefined,origin==="recipe" ? {proposer:"gemini"} : undefined);
    const {manifest} = await cli.analyze("--library","rushes","--grader","twelvelabs",...(origin==="flag" ? ["--proposer","gemini"] : []));
    expect(manifest.enginePlan.used).toMatchObject({proposer:{engine:"gemini",source:origin},grader:{engine:"twelvelabs",source:"flag"}});
    expect(f.account.requests.some(r=>r.method==="POST")).toBe(true);
    expect(f.account.requests.filter(r=>r.path==="/search")).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it("a one-engine run can use a recipe carrying optional search queries",async()=>{
  const f = await fixture();
  try {
    const cli = await routeCli(f,"missing");
    const path = join(f.root,"recipe.json");
    const recipe = JSON.parse(await readFile(path,"utf8"));
    await writeFile(path,JSON.stringify({...recipe,searchQueries:["opening"]}));
    const {reply} = await cli.analyze();
    expect(reply.enginePlan.used).toMatchObject({proposer:{engine:"gemini"},grader:{engine:"gemini"}});
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

it("offers usable Gemini retry arguments after a named library search fails",async()=>{
  const f = await fixture();
  f.account.searchRows = ()=>[{rank:"bad"}];
  try {
    const cli = await routeCli(f,"ambient");
    const error = await cli.analyze("--library=rushes","--query","opening","--query=closing").then(()=>null,e=>e);
    const retry = error.details.retryWith;
    expect(retry).toContain(f.video);
    expect(retry).not.toContain("opening");
    expect(retry.some((arg:string)=>/^--(?:query|library)(?:=|$)/.test(arg))).toBe(false);
    f.account.requests.length = 0;
    const reply = JSON.parse(await cli.invoke(retry));
    expect(reply.enginePlan.used.proposer.engine).toBe("gemini");
    expect(f.account.requests).toEqual([]);
  } finally {vi.restoreAllMocks();}
});

const rotatedKey = "synthetic-rotated";
async function rotatedLibrary() {
  const f = await fixture();
  const original = await libraryFor(f);
  const [row] = await original.add("rushes",[f.video]);
  if (!row?.assetId || !row.indexedAssetId) throw new Error("Expected a kept recording");
  f.account.keys.add(rotatedKey);
  f.account.requests.length = 0;
  const library = await libraryFor(f,rotatedKey);
  const file = join(f.deps.receiptDirectory,row.receiptId+".json");
  return {...f,library,row,file,bytes:()=>readFile(file),log:join(f.root,"library-adoptions.log")};
}

it("foreign-source-not-adopted",async()=>{
  const f = await rotatedLibrary();
  const before = await f.bytes();
  f.account.wrongOwner = true;
  const result = await f.library.delete(f.row.receiptId).catch(error=>error);
  expect(f.account.requests.filter(r=>r.method==="DELETE").map(r=>r.path)).toEqual([]);
  expect(result).toMatchObject({code:"NOT_FOUND"});
  expect(await f.bytes()).toEqual(before);
  await expect(stat(f.log)).rejects.toMatchObject({code:"ENOENT"});
});

it("local-data-never-adopts",async()=>{
  const f = await rotatedLibrary();
  const before = await f.bytes();
  f.account.assets.clear();
  f.account.expireIndexes();
  expect(await f.library.list(false)).toMatchObject({adopted:0,entries:[{ownedByKeyInUse:false}]});
  expect(await f.bytes()).toEqual(before);
  await expect(stat(f.log)).rejects.toMatchObject({code:"ENOENT"});
});

it.each(["add","analyze","shoot","delete"] as const)("no-second-upload on %s", async command=>{
  const f = await rotatedLibrary();
  const before = await f.bytes();
  f.account.sourceReadStatus = 500;
  const options = {...f.options,twelvelabsKey:rotatedKey,...searchRun};
  const run = command==="add" ? f.library.add("rushes",[f.video]) : command==="delete" ? f.library.delete(f.row.receiptId) :
    command==="analyze" ? f.run(options) : new AnalysisOrchestrator(f.deps).analyzeShoot({...options,video:undefined});
  const fault = await run.catch(error=>error);
  expect(f.account.requests.filter(r=>r.method!=="GET").map(r=>r.path)).toEqual([]);
  expect(fault).toMatchObject({code:"PROVIDER_UNREACHABLE",details:{reason:"network"}});
  expect(await f.bytes()).toEqual(before);
  await expect(stat(f.log)).rejects.toMatchObject({code:"ENOENT"});
});

it("adopts once, preserves the released receipt shape, resumes, searches and deletes",async()=>{
  const f = await rotatedLibrary();
  const {accountScope} = await import("../src/adapters/twelvelabs-receipts.js");
  const {copyReceipt} = await import("./helpers/receipt-v0611.js");
  const before = JSON.parse((await f.bytes()).toString());
  delete before.receipt.sourceState;
  delete before.receipt.indexExpiresAt;
  await writeFile(f.file,JSON.stringify(before));
  expect(await f.library.list(true)).toMatchObject({entries:[{ownedByKeyInUse:false}]});
  expect(f.account.requests).toEqual([]);
  expect(await f.library.list(false)).toMatchObject({adopted:1,entries:[{ownedByKeyInUse:true,sourceState:"present"}]});
  const after = JSON.parse((await f.bytes()).toString());
  expect(Object.keys(after.receipt).sort()).toEqual(Object.keys(before.receipt).sort());
  expect(copyReceipt.parse(after.receipt)).toMatchObject({...before.receipt,checkedAt:expect.any(String),accountScope:accountScope(rotatedKey)});
  expect(after.localPath).toBe(before.localPath);
  const lines=(await readFile(f.log,"utf8")).trimEnd().split("\n").map(line=>JSON.parse(line));
  expect(lines).toEqual([{at:expect.any(String),receiptId:f.row.receiptId,from:f.row.accountScope,to:accountScope(rotatedKey)}]);
  if (process.platform!=="win32") expect((await stat(f.log)).mode & 0o777).toBe(0o600);
  expect(f.events.filter(line=>/adopted/i.test(line))).toHaveLength(1);
  expect(await f.library.add("rushes",[f.video])).toMatchObject([{receiptId:f.row.receiptId}]);
  expect(f.account.creates).toHaveLength(1);
  const shoot=await new AnalysisOrchestrator(f.deps).analyzeShoot({...f.options,...searchRun,twelvelabsKey:rotatedKey,video:undefined});
  expect(shoot.counts).toMatchObject({unmatchedHits:0,hitRecordings:1});
  expect(await f.library.delete(f.row.receiptId)).toMatchObject({state:"deleted"});
  expect(f.account.requests.filter(r=>r.method==="DELETE").map(r=>r.path)).toContain("/assets/"+f.row.assetId);
});

it("refused-key-no-receipt",async()=>{
  const f = await fixture();
  const library = await libraryFor(f,"synthetic-refused");
  await expect(library.add("rushes",[f.video])).rejects.toMatchObject({code:"KEY_REFUSED"});
  expect(await readdir(f.deps.receiptDirectory)).toEqual([]);
  expect(f.account.requests.map(r=>[r.method,r.path])).toEqual([["GET","/indexes"]]);
});

it.each(["multipart","wrong-entry","pending-delete","log-unavailable"] as const)("foreign receipt with %s",async scenario=>{
  const f = await rotatedLibrary();
  const stored = JSON.parse((await f.bytes()).toString());
  if (scenario==="multipart") stored.receipt.reason="multipart-unfinished";
  if (scenario==="pending-delete") {
    stored.receipt.step="delete";
    stored.receipt.state="pending";
    f.account.entries.delete(f.row.indexedAssetId!);
  }
  if (scenario==="wrong-entry") f.account.entries.get(f.row.indexedAssetId!)!.asset_id="f".repeat(24);
  if (scenario==="log-unavailable") await mkdir(f.log);
  await writeFile(f.file,JSON.stringify(stored));
  const before=await f.bytes();
  if (scenario==="pending-delete") {
    expect(await f.library.delete(f.row.receiptId)).toMatchObject({state:"deleted"});
    expect(f.account.assets.has(f.row.assetId!)).toBe(false);
  } else {
    expect(await f.library.list(false)).toMatchObject({adopted:0,entries:[{ownedByKeyInUse:false}]});
    expect(await f.bytes()).toEqual(before);
    if (scenario==="multipart") expect(f.account.requests).toEqual([]);
  }
});

it("adopts duplicate uploads individually and names both receipts before another upload",async()=>{
  const f = await rotatedLibrary();
  const first = await f.bytes();
  await rm(f.file);
  const [second] = await (await libraryFor(f)).add("rushes",[f.video]);
  await writeFile(f.file,first,{mode:0o600});
  f.account.requests.length=0;
  const error=await f.library.add("rushes",[f.video]).catch(e=>e);
  expect(error).toMatchObject({code:"PROVIDER_REFUSED",details:{reason:"duplicate-entry"}});
  for (const word of [f.row.receiptId,second!.receiptId,"library delete"]) expect(error.message).toContain(word);
  expect(f.account.requests.every(r=>r.method==="GET")).toBe(true);
  expect((await readFile(f.log,"utf8")).trimEnd().split("\n")).toHaveLength(2);
});

it.each(["old","new"] as const)("holds both scopes during adoption and skips a busy %s scope",async owner=>{
  const f=await rotatedLibrary();
  const {createHash}=await import("node:crypto");
  const {accountScope}=await import("../src/adapters/twelvelabs-receipts.js");
  const {lease}=await import("../src/adapters/job-record.js");
  const locks=[f.row.accountScope,accountScope(rotatedKey)].map(scope=>{
    const digest=createHash("sha256").update(scope).update("\0rushes").digest("hex");
    return join(f.deps.receiptDirectory,"library-"+digest+".lock");
  });
  const before=await f.bytes();
  const held=lease(locks[owner==="old" ? 0 : 1]!,false)!;
  try {
    expect(await f.library.list(false)).toMatchObject({adopted:0});
    await expect(f.library.add("rushes",[f.video])).rejects.toMatchObject({code:"PROVIDER_UNREACHABLE",details:{reason:"network"}});
    expect(f.account.requests).toEqual([]);
    expect(await f.bytes()).toEqual(before);
  } finally { held.close(); }
  const concurrentClaims:boolean[]=[];
  f.account.onRequest=()=>{
    for (const path of locks) {
      const competing=lease(path,false);
      concurrentClaims.push(!!competing);
      competing?.close();
    }
  };
  expect(await f.library.list(false)).toMatchObject({adopted:1});
  expect(concurrentClaims).toEqual(Array(6).fill(false));
});

it.each(["source-only","expired-index","wrong-index","refused-key"] as const)("checks a foreign receipt with %s", async scenario=>{
  const f=await rotatedLibrary();
  const stored=JSON.parse((await f.bytes()).toString());
  if (scenario==="source-only") {
    delete stored.receipt.indexId;
    delete stored.receipt.indexedAssetId;
  }
  if (scenario==="expired-index") f.account.expireIndexes();
  if (scenario==="wrong-index") f.account.indexes.get(f.row.indexId!)!.index_name="different-library";
  if (scenario==="refused-key") f.account.keys.delete(rotatedKey);
  await writeFile(f.file,JSON.stringify(stored));
  const before=await f.bytes();
  if (scenario==="refused-key") await expect(f.library.list(false)).rejects.toMatchObject({code:"KEY_REFUSED"});
  else expect(await f.library.list(false)).toMatchObject({adopted:scenario==="wrong-index" ? 0 : 1});
  if (scenario==="wrong-index" || scenario==="refused-key") {
    expect(await f.bytes()).toEqual(before);
    await expect(stat(f.log)).rejects.toMatchObject({code:"ENOENT"});
  }
  if (scenario==="source-only") expect(f.account.requests.map(r=>r.path)).toEqual(["/assets/"+f.row.assetId]);
});

it("live list keeps a busy library",async()=>{
  const f=await fixture();
  const library=await libraryFor(f);
  const secondFile=join(f.root,"second.mp4");
  await writeFile(secondFile,"second recording");
  const busy=await library.add("rushes",[f.video,secondFile]);
  const [free]=await library.add("selects",[f.video]);
  const bytes=(id:string)=>readFile(join(f.deps.receiptDirectory,id+".json"));
  const before=await Promise.all(busy.map(row=>bytes(row.receiptId)));
  const ids=[...busy,free!].map(row=>row.receiptId).sort();
  const {createHash}=await import("node:crypto");
  const {lease}=await import("../src/adapters/job-record.js");
  const digest=createHash("sha256").update(busy[0]!.accountScope).update("\0rushes").digest("hex");
  const held=lease(join(f.deps.receiptDirectory,"library-"+digest+".lock"),false)!;
  try {
    const cli=await routeCli(f,"ambient");
    const receipts=await import("../src/adapters/twelvelabs-receipts.js");
    const scan=receipts.readScopedListReceipts;
    vi.spyOn(receipts,"readScopedListReceipts").mockImplementation((path,create,all)=>scan(path ?? f.deps.receiptDirectory,create,all));
    f.events.length=0;
    const listing=validateCliDocument("library-list",await cli.invoke(["library","list","--json"]));
    expect(listing.entries.map((row:{receiptId:string})=>row.receiptId).sort()).toEqual(ids);
    for (const row of busy) expect(listing.entries).toContainEqual(expect.objectContaining({receiptId:row.receiptId,checkedInThisRun:false}));
    expect(listing.entries).toContainEqual(expect.objectContaining({receiptId:free!.receiptId,checkedInThisRun:true}));
    expect(f.events.filter(line=>line.includes("was not checked"))).toEqual(["Library rushes was not checked in this run: busy.\n"]);
    const human=(await cli.invoke(["library","list"])).split("\n");
    for (const row of busy) expect(human.find(line=>line.startsWith(row.receiptId))).toContain("not checked in this run");
    expect(await Promise.all(busy.map(row=>bytes(row.receiptId)))).toEqual(before);
    for (const entry of (await library.list(true)).entries) expect(entry).not.toHaveProperty("checkedInThisRun");
  } finally { held.close(); vi.restoreAllMocks(); }

  // Let the first busy-library row finish. The failed second read must retain
  // its own receipt and must not duplicate the successfully inspected row.
  let reads=0;
  let failed:typeof busy[number]|undefined;
  f.account.onRequest=()=>{
    const path=f.account.requests.at(-1)?.path;
    const row=busy.find(candidate=>path==="/assets/"+candidate.assetId);
    f.account.sourceReadStatus=undefined;
    if (row && ++reads===2) {
      failed=row;
      f.account.sourceReadStatus=503;
    }
  };
  f.events.length=0;
  const partial=await library.list(false);
  expect(failed).toBeDefined();
  expect(partial.entries.map(row=>row.receiptId).sort()).toEqual(ids);
  for (const row of partial.entries) expect(row).toHaveProperty("checkedInThisRun",row.receiptId!==failed!.receiptId);
  expect(await bytes(failed!.receiptId)).toEqual(before[busy.indexOf(failed!)]);
  expect(f.events.filter(line=>line.includes("was not checked"))).toEqual(["Library rushes was not checked in this run: network."]);
});
