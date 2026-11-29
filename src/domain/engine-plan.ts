import { z } from "zod";
import { actorSchema } from "./candidates.js";
import { ContractError, UsageError } from "./contract-error.js";

export const recipeRolesSchema = z.strictObject({proposer:z.string().optional(),grader:z.string().optional()});
type Roles = z.infer<typeof recipeRolesSchema>;
type RunRoles = Roles & {library?:string; query?:readonly string[]};
const role = actorSchema.extend({source:z.enum(["flag","recipe","default","file"])});
const route = z.strictObject({proposer:role,grader:role});
export const engineNames = ["gemini","twelvelabs"] as const;
export type EngineName = typeof engineNames[number];
export const engineReason = z.enum(["index-timeout","index-failed","duplicate-entry","quota","media-limit","rate-limit","network","request-timeout",
  "key-refused","invalid-reply","local-media-unavailable","receipts-unreadable","storage-address","storage-host-refused"]);
export type EngineReason = z.infer<typeof engineReason>;
export const libraryPolicy = "stays until you delete it or the provider's index expires";
export const PEGASUS_MODEL = "pegasus1.6";
export const DIRECT_UPLOAD_BYTES = 200_000_000;
export const MULTIPART_UPLOAD_BYTES = 10_737_418_240;
export const multipartDisclosure = "Twelve Labs sends this recording in pieces to a storage host named by the session. An interrupted upload leaves a pending receipt. Even after expiry, deletion of pieces is unconfirmed.";
export const pictureLimitHint = "Twelve Labs requires a verified picture from 360×360 to 5184×2160 with an aspect ratio between 1:2.4 and 2.4:1.";
export const durationLimitHint = "Twelve Labs accepts analysis windows from one second through two hours, in a source of up to four hours.";
export const soundOnlyHint = "Twelve Labs requires a picture. Use Gemini for a sound-only recording.";
export const libraryLimitHint = "Twelve Labs accepts direct uploads up to 200 MB. Library add sends a whole recording. A time range cannot reduce this upload.";
export const directUploadHint = "Twelve Labs accepts direct uploads up to 200 MB. A shorter time range can bring the upload under the limit.";

const planReason = z.union([engineReason,z.enum(["second-key-ambient","second-key-missing"])]);
export type RouteMode = "one-engine" | "two-engines";

function routeMode(value:unknown): RouteMode | undefined {
  if (value === undefined || value === "one-engine" || value === "two-engines") return value;
  throw new UsageError("invalid-route","Choose one-engine or two-engines.");
}

export function routePreference(flag:unknown, setting:unknown,
  flags:RunRoles = {}, recipe:Roles = {}, file = false) {
  const run = routeMode(flag);
  const mode = run ?? routeMode(setting);
  const namesSecond = (roles:Roles) => roles.grader === "twelvelabs" || (!file && roles.proposer === "twelvelabs");
  const library = flags.library !== undefined;
  const chosen = library || namesSecond({grader:flags.grader ?? recipe.grader,proposer:flags.proposer ?? recipe.proposer});
  if (mode === "one-engine" && (library || namesSecond(flags) || namesSecond(recipe)) && (run || !namesSecond(flags))) {
    throw new UsageError("route-conflict","One-engine routing conflicts with the selected Twelve Labs role.");
  }
  return {run,mode,chosen};
}

export function decideRoute({run,mode,chosen}:ReturnType<typeof routePreference>,key:{present:boolean; onPurpose:boolean}) {
  const includeSecond = key.present && (chosen || (mode ? mode === "two-engines" : key.onPurpose));
  const reason = mode === "two-engines" && !key.present ? "second-key-missing" as const
    : !mode && !chosen && key.present && !key.onPurpose ? "second-key-ambient" as const : null;
  const basis = reason ?? (chosen ? "chosen-role" : run ? "route-flag" : mode ? "route-setting"
    : key.present ? "key-command" : "one-engine-default");
  return {includeSecond,reason,basis,secondPresent:key.present};
}

export type RouteDecision = ReturnType<typeof decideRoute>;

export function routeNotice(decision:RouteDecision) {
  if (decision.reason === "second-key-missing") return "Twelve Labs key missing (second-key-missing). Using Gemini alone.";
  if (decision.secondPresent && !decision.includeSecond) return "Twelve Labs key present but excluded from the default route"+
    (decision.reason ? " ("+decision.reason+")" : "")+". Use --route two-engines to include it.";
}

export const enginePlanSchema = z.strictObject({
  disclosures:z.array(z.string()).optional(),
  planned:route.nullable(),used:route.nullable(),expected:route.nullable(),reason:planReason.nullable(),
  uploadMode:z.enum(["direct","multipart"]).optional(), graderToldClaim:z.boolean().optional(), receiptIds:z.array(z.string()).optional(),
  retention:z.strictObject({gemini:z.enum(["provider","run"]).nullable(),twelvelabs:z.enum(["run","keep"]).nullable()}),
});
export type EnginePlan = z.infer<typeof enginePlanSchema>;
const state = z.enum(["cut","snapped","claim","skipped","failed"]);
export const engineItemsSchema = z.array(z.strictObject({candidateId:z.string(), proposedBy:actorSchema,gradedBy:actorSchema.nullable(),
  edges:z.strictObject({start:state,end:state})}));
export type EngineItems = z.infer<typeof engineItemsSchema>;

function checkLibraryRoles(options:RunRoles, proposer?:string, grader?:string) {
  if (!proposer || proposer === "twelvelabs") return;
  const unusedLibrary = options.library !== undefined && grader !== undefined && grader !== "twelvelabs";
  if (unusedLibrary || options.query?.length) {
    throw new UsageError("route-conflict","The selected roles cannot serve the requested library or search.");
  }
}

export function checkRoles(flags: RunRoles, file: boolean, recipe: Roles = {}) {
  if (file && flags.proposer !== undefined) throw new UsageError("conflicting-options", "Conflicting proposer options.");
  const proposer = file ? undefined : flags.proposer ?? recipe.proposer;
  const grader = flags.grader ?? recipe.grader;
  if ([proposer,grader].some(engine => engine !== undefined && engine !== "gemini" && engine !== "twelvelabs")) {
    throw new UsageError("unsupported-engine", "Unsupported engine.");
  }
  checkLibraryRoles(flags,file ? "file" : proposer,grader);
}

export function enginePlan(options: RunRoles & {file:boolean; recipe?:Roles; model:string; retention:"provider"|"run";
  search?:boolean; hitsOnly?:boolean; available:boolean; twelveAvailable?:boolean; routeDecision?:RouteDecision; preview:boolean; withholdGraderClaim?:boolean; preflight?:EngineReason}): EnginePlan {
  checkRoles(options,options.file,options.recipe);
  const keys = {gemini:options.available,twelvelabs:options.routeDecision?.includeSecond ?? Boolean(options.twelveAvailable)};
  for (const name of [options.file ? undefined : options.proposer ?? options.recipe?.proposer,options.hitsOnly ? undefined : options.grader ?? options.recipe?.grader]) {
    if (name && !keys[name as EngineName]) throw new ContractError("KEY_MISSING","Set the selected engine key before analysis.",{engine:name});
  }
  function select(key: keyof Roles): z.infer<typeof role> {
    if (key === "grader" && options.hitsOnly) return {engine:"none",model:null,source:"flag"};
    if (key === "proposer" && options.file) return {engine:"file",model:null,source:"file"};
    const namedByLibrary = key === "proposer" && options.library !== undefined && options.recipe?.proposer === undefined;
    const flag = options[key] ?? (namedByLibrary ? "twelvelabs" : undefined);
    const choice = flag ?? options.recipe?.[key];
    const preferred = key === "proposer" ? "twelvelabs" : "gemini";
    const engine = (choice ?? (keys[preferred] ? preferred : preferred === "gemini" ? "twelvelabs" : "gemini")) as EngineName;
    if (!keys[engine]) throw new ContractError("KEY_MISSING", "Set the selected engine key before analysis.", {engine});
    return {engine,model:engine === "gemini" ? options.model : key==="proposer" && options.search ? "marengo3.0" : PEGASUS_MODEL,
      source:flag !== undefined ? "flag" : choice !== undefined ? "recipe" : "default"};
  }
  const anyChoice = options.grader ?? options.recipe?.grader ?? (!options.file ? options.proposer ?? options.recipe?.proposer : undefined);
  const planned = keys.gemini || keys.twelvelabs || anyChoice || options.library !== undefined ? {proposer:select("proposer"),grader:select("grader")} : null;
  if (planned) checkLibraryRoles(options,planned.proposer.engine,planned.grader.engine);
  const uses = (engine:EngineName) => planned?.proposer.engine === engine || planned?.grader.engine === engine;
  const plan:EnginePlan = {planned,expected:options.preview ? planned : null,used:options.preview ? null : planned,reason:options.routeDecision?.reason ?? null,
    retention:{gemini:uses("gemini") ? options.retention : null,twelvelabs:uses("twelvelabs") ? options.library ? "keep" : "run" : null},
    ...(!options.hitsOnly && {graderToldClaim:!options.withholdGraderClaim})};
  if (options.preflight && defaultDualRoute(plan)) fallbackPlan(plan,options.preflight);
  return plan;
}

export function defaultDualRoute(plan: EnginePlan) {
  const r = plan.planned;
  return r?.proposer.engine === "twelvelabs" && r.grader.engine === "gemini"
    && r.proposer.source === "default" && r.grader.source === "default";
}
export function fallbackPlan(plan: EnginePlan, reason: EngineReason) {
  const grader = plan.planned!.grader;
  const fallback = {proposer:{...grader},grader:{...grader}};
  plan.reason = reason;
  if (plan.expected) plan.expected = fallback;
  else plan.used = fallback;
}

export function usesTwelveLabs(plan: EnginePlan) {
  const route = plan.used ?? plan.expected;
  return route?.proposer.engine === "twelvelabs" || route?.grader.engine === "twelvelabs";
}

export function checkGeminiUploadSize(plan:EnginePlan, bytes:number, limit:number) {
  const route = plan.used ?? plan.expected;
  if (bytes > limit && (route?.proposer.engine === "gemini" || route?.grader.engine === "gemini"))
    throw new Error("Recording exceeds the Gemini Files API 2 GB per-file limit.");
}

export function geminiRetry(argv: readonly string[], file: boolean) {
  const retry: string[] = [];
  const replaced = ["--proposer","--grader","--library","--query"];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (replaced.includes(arg)) i++;
    else if (arg !== "--dry-run" && !replaced.includes(arg.split("=",1)[0]!)) retry.push(arg);
  }
  if (!file) retry.push("--proposer", "gemini");
  return [...retry, "--grader", "gemini"];
}

/** Doctor previews unavailable routes as well. An analysis or dry-run supplies its retry arguments. */
export function checkReceiptAccess(plan:EnginePlan, scan:{readable:boolean;path:string|null}, argv?:readonly string[]) {
  if (scan.readable) return;
  const message = scan.path
    ? `Twelve Labs scratch receipts are unreadable or unsafe in ${scan.path}. Check the folder, receipt files and their permissions.`
    : "The private account folder for Twelve Labs scratch receipts could not be located.";
  if (!usesTwelveLabs(plan)) return message;
  if (defaultDualRoute(plan)) {
    fallbackPlan(plan,"receipts-unreadable");
    plan.retention.twelvelabs = null;
  } else if (argv) {
    throw new ContractError("CAPABILITY_MISSING",message,{engine:"twelvelabs",phase:"prepare",sent:false,
      reason:"receipts-unreadable",retryWith:geminiRetry(argv,plan.planned!.proposer.engine === "file")});
  } else {
    plan.expected = null;
    plan.reason = "receipts-unreadable";
  }
  return message;
}

/** Inspect only the local selection. The same planner serves execution and preview. */
export function checkDirectUpload(plan: EnginePlan, bytes: number | undefined, argv: readonly string[],
  selection?: {soundOnly:boolean; duration?:number; picture?:{width?:number;height?:number}}, forbidMultipart = false) {
  if (!usesTwelveLabs(plan)) return;
  const search = plan.planned?.proposer.model === "marengo3.0";
  let message: string | undefined;
  if (bytes === undefined) message = "Twelve Labs requires local recording bytes.";
  else if (bytes > DIRECT_UPLOAD_BYTES && forbidMultipart) message = directUploadHint;
  else if (bytes > MULTIPART_UPLOAD_BYTES) message = "Twelve Labs multipart uploads accept up to 10 GiB. Select a shorter time range.";
  else if (selection?.soundOnly && (!search || plan.planned?.grader.engine==="twelvelabs")) message = soundOnlyHint;
  else if (selection) {
    const {width,height} = selection.picture ?? {};
    if (!selection.soundOnly && (!width || !height || width < 360 || height < 360 || width > 5184 || height > 2160 || Math.max(width,height)*10 > Math.min(width,height)*24))
      message = pictureLimitHint;
    else if (bytes > DIRECT_UPLOAD_BYTES && !Number.isFinite(selection.duration)) message = durationLimitHint;
    else if (selection.duration !== undefined &&
      (selection.duration < (search && !selection.soundOnly ? 4 : 1) || selection.duration > (search ? 14400 : plan.planned!.proposer.engine === "twelvelabs" ? 7200 : 14400)))
      message = durationLimitHint;
  }
  if (!message) {
    if (bytes !== undefined && (bytes > DIRECT_UPLOAD_BYTES || plan.expected))
      plan.uploadMode = bytes > DIRECT_UPLOAD_BYTES ? "multipart" : "direct";
    return;
  }
  const reason = bytes === undefined ? "local-media-unavailable" : "media-limit";
  if (defaultDualRoute(plan)) {
    fallbackPlan(plan, reason);
    plan.retention.twelvelabs = null;
    return message;
  }
  throw new ContractError(bytes === undefined ? "CAPABILITY_MISSING" : "PROVIDER_LIMIT",message,{
    engine:"twelvelabs",phase:"upload",reason,retryWith:geminiRetry(argv,plan.planned!.proposer.engine === "file"),
  });
}

export function fallbackMessage(reason: NonNullable<EnginePlan["reason"]>) {
  return `Twelve Labs could not propose (${reason}). Using Gemini to propose and grade.`;
}
export function disclosure(plan: EnginePlan, segments?: import("./segment-definitions.js").SegmentDefinitions, expiries:readonly string[]=[], tighten=false): string[] {
  const route = plan.planned;
  if (!route) return ["No engine key is configured."];
  const lines:string[] = [];
  if (plan.retention.twelvelabs==="keep") lines.push("What this run adds to the named library "+libraryPolicy+(expiries.length ? " ("+expiries.join(", ")+")" : "")+". Twelve Labs checks the index and stored assets, uploads missing media and polls indexing.");
  if (plan.retention.twelvelabs==="keep" && route.proposer.engine==="gemini") lines.push("When enabled, Gemini may also receive calibration media and selected audio for transcription.");
  if (route.proposer.model==="marengo3.0") lines.push("Marengo receives the operator’s search phrases and searches the selected recording.");
  if (tighten && route.proposer.model==="marengo3.0") lines.push("Optional search-hit tightening calls Twelve Labs "+PEGASUS_MODEL+" on the existing asset.");
  if (route.grader.engine === "gemini" && route.proposer.engine !== "twelvelabs") {
    lines.push(route.proposer.engine === "file" ? "Gemini grades selected video, windows, stills and scoped context. Candidates come from the file."
      : "Gemini proposes on selected video and grades windows, stills and scoped context.");
    lines.push("retention: "+plan.retention.gemini);
    if (!plan.graderToldClaim) lines.push("The proposal claim is withheld from the grader.");
    return lines;
  }
  if (route.proposer.engine === "file") lines.push("Candidates come from the file.");
  for (const [engine,name] of [["gemini","Gemini"],["twelvelabs","Twelve Labs"]] as const) {
    const purposes:string[] = [];
    if (route.proposer.engine === engine && route.proposer.model==="marengo3.0") purposes.push("returns matching index blocks");
    else if (route.proposer.engine === engine) purposes.push("proposes on selected video with the operator’s proposal instruction, focus and segment definitions");
    if (route.grader.engine === engine) purposes.push("grades selected video, windows, stills and scoped context");
    if (engine === "gemini" && defaultDualRoute(plan)) purposes.push("may propose on the selection if Twelve Labs cannot");
    if (!purposes.length) continue;
    lines.push(name+" "+purposes.join(" and ")+". "+(plan.retention[engine] === "provider" ?
      name+" retains its upload until provider expiry." : plan.retention[engine]==="keep" ? "Library media is kept." : name+" deletes its scratch copies at run end."));
  }
  if (route.proposer.engine === "twelvelabs" && route.proposer.model!== "marengo3.0" && segments) {
    for (const def of segments) {
      const images = def.media_sources?.map(image=>image.name).join(", ");
      lines.push("Twelve Labs receives recipe definition "+def.id+(images ? " with reference images "+images : "")+".");
    }
  }
  if (route.proposer.engine === route.grader.engine || route.proposer.engine === "file")
    lines.push("Runs use "+(route.grader.engine === "gemini" ? "Gemini" : "Twelve Labs")+" alone.");
  if (!plan.graderToldClaim) lines.push("The proposal claim is withheld from the grader.");
  return lines;
}
