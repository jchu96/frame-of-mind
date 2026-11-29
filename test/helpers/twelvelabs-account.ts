// In-memory account. Ownership is a client receipt property. This service will
// delete another run's asset in the same account and will accept another POST.
export class TwelveLabsAccount {
  readonly keys = new Set(["synthetic-twelve"]);
  sourceReadStatus?: number;
  readonly assets = new Set(["ffffffffffffffffffffffff"]);
  readonly assetOperations = new Map<string,string|undefined>();
  readonly tasks = new Map<string, Record<string, unknown>>();
  readonly requests: {method:string; path:string; url:string; body:string; operation?:string}[] = [];
  readonly creates: string[] = [];
  readonly indexes = new Map<string, { _id:string; index_name:string; expires_at:string|null; models:unknown[] }>();
  readonly entries = new Map<string, { _id:string; asset_id:string; index_id:string; user_metadata:unknown; status?:string }>();
  readonly entryCreates:string[] = [];
  indexing = false;
  entryStatus?:string;
  indexExpiresAt:string|null = null;
  searchRows = (video_id:string):unknown[] => [{video_id,rank:1,start:4,end:13,transcription:"SPOKEN_FIXTURE_MARKER"}];
  searchResponse?:()=>Response;
  readonly requestMediaBytes:number[] = [];
  placement:{start:number;end:number}|null = {start:125,end:275};
  placedVerdict = ():Record<string,unknown> => ({...verdict,placement:this.placement});
  gradeReply = (task:Record<string,unknown>):Record<string,unknown> =>
    JSON.stringify(task.response_format).includes("placement") ? this.placedVerdict() : verdict;
  refinement={start:{at:126,precisionMs:200},end:{at:274,precisionMs:200}};
  expireIndexes() {
    this.indexes.clear();
    this.entries.clear();
  }
  lost = false;
  denyDeletion = false;
  sourceStillVisible = false;
  entityLinked = false;
  storeLinked = false;
  ambiguousPage = false;
  wrongOwner = false;
  readonly tasksCreated: {analysis_mode:string;response_format:{segment_definitions:{fields:unknown[]}[]};prompt?:string;prompt_v2?:{input_text:string}}[] = [];
  unreadableLinks = false;
  linked = false;
  partial = false;
  malformedGroup = false;
  empty = false;
  queued = false;
  quotaAfter = Infinity;
  grades = 0;
  onRequest = () => {};
  segments = [{start_time:1,end_time:5,metadata:{reason:"CLAIM_FIXTURE",label:"LABEL_FIXTURE",surface:"SURFACE_FIXTURE"}}];

  // Dispatch directly to this account, including its request log and refusal rules.
  assetRequest(method:"GET"|"DELETE", id?:string) {
    const path = id === undefined ? "/assets" : "/assets/"+encodeURIComponent(id);
    return this.respond("https://api.twelvelabs.io/v1.3"+path,{method,headers:{"x-api-key":"synthetic-twelve"}});
  }

  async respond(input: RequestInfo | URL, init?: RequestInit) {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== "https://api.twelvelabs.io") throw new Error("unexpected recipient");
    const path = new URL(request.url).pathname.replace(/^\/v1\.3/, "");
    const method = request.method;
    const form = request.headers.get("content-type")?.startsWith("multipart/") ? await request.formData() : undefined;
    const body = form ? JSON.stringify([...form].map(([name,value])=>[name,typeof value === "string" ? value : value.name])) : await request.text();
    const metadata = form?.get("user_metadata");
    this.requestMediaBytes.push(form ? [...form.values()].reduce((bytes,value)=>bytes+(typeof value==="string" ? 0 : value.size),0) : 0);
    const operation = typeof metadata === "string" ? JSON.parse(metadata).operationId : request.headers.get("Idempotency-Key") ?? undefined;
    this.requests.push({method,path,url:request.url,body,operation});
    this.onRequest();
    if (!this.keys.has(request.headers.get("x-api-key") ?? "")) return Response.json({}, {status:401});
    if (method === "POST" && path === "/assets") {
      if (form?.get("method") !== "direct" || !(form.get("file") instanceof Blob)) return Response.json({}, {status:400});
      const id = (this.creates.length + 1).toString(16).padStart(24,"0");
      this.assets.add(id);
      this.assetOperations.set(id,operation);
      this.creates.push(id);
      if (this.lost) throw new TypeError("connection closed after create");
      return Response.json({_id:id,status:"processing"}, {status:201});
    }
    const page = (data:unknown[]) => Response.json({data,page_info:{page:1,total_page:this.ambiguousPage ? 2 : 1,total_results:data.length}});
    if (path === "/indexes") {
      if (method === "GET") {
        const name = new URL(request.url).searchParams.get("index_name");
        return page([...this.indexes.values()].filter(index=>!name || index.index_name === name));
      }
      if (method === "POST") {
        const {index_name,models} = JSON.parse(body);
        const _id = (1000+this.indexes.size).toString(16).padStart(24,"0");
        this.indexes.set(_id,{_id,index_name,models,expires_at:this.indexExpiresAt});
        return Response.json({_id},{status:201});
      }
    }
    const [,group,indexId,collection,entryId] = path.split("/");
    if (group === "indexes" && indexId) {
      const index = this.indexes.get(indexId);
      if (!index) return Response.json({code:"index_not_exists"},{status:404});
      if (!collection && method === "GET") return Response.json(index);
      if (collection === "indexed-assets") {
        if (!entryId && method === "POST") {
          const params = JSON.parse(body);
          if (!this.assets.has(params.asset_id)) return Response.json({}, {status:404});
          const _id = (2000+this.entryCreates.length).toString(16).padStart(24,"0");
          this.entryCreates.push(_id);
          this.entries.set(_id,{_id,index_id:indexId,asset_id:params.asset_id,user_metadata:params.user_metadata});
          return Response.json({_id,asset_id:params.asset_id},{status:202});
        }
        if (!entryId && method === "GET") return page([...this.entries.values()].filter(entry=>entry.index_id===indexId));
        const entry = this.entries.get(entryId!);
        if (!entry || entry.index_id !== indexId) return Response.json({}, {status:404});
        if (method === "GET") return Response.json({...entry,status:entry.status ?? this.entryStatus ?? (this.indexing ? "indexing" : "ready")});
        if (method === "DELETE") {
          if (this.denyDeletion) return Response.json({}, {status:403});
          this.entries.delete(entry._id);
          return new Response(null,{status:200});
        }
      }
    }
    if (method === "POST" && path === "/search") {
      if (this.searchResponse) return this.searchResponse();
      const index = String(form?.get("index_id"));
      if (!this.indexes.has(index)) return Response.json({}, {status:404});
      const ids = JSON.parse(String(form?.get("filter") ?? "{}")).id as string[]|undefined;
      const rows = [...this.entries.values()].filter(entry=>entry.index_id===index && (!ids || ids.includes(entry._id))).flatMap(entry=>this.searchRows(entry._id));
      return Response.json({data:rows,page_info:{total_results:rows.length}});
    }
    if (method === "GET" && path === "/assets") return page(Array.from(this.assets,_id=>({_id})));
    if (method === "GET" && path === "/knowledge-stores") {
      const source = new URL(request.url).searchParams.get("asset_id");
      if (!source || !this.assets.has(source)) return Response.json({}, {status:400});
      return page(this.storeLinked ? [{_id:"foreign-store"}] : []);
    }
    const [,resource,id,links] = path.split("/");
    if (resource === "assets" && id) {
      if (method==="GET" && !links && this.sourceReadStatus) return Response.json({}, {status:this.sourceReadStatus});
      if (!this.assets.has(id)) return Response.json({}, {status:404});
      if (method === "GET" && links) {
        if (this.unreadableLinks) return Response.json({}, {status:403});
        if (!["entities","indexed-assets"].includes(links)) return Response.json({}, {status:404});
        if (links === "indexed-assets") return page([...this.entries.values()].filter(e=>e.asset_id===id).map(e=>({_id:e._id,index:{_id:e.index_id,name:this.indexes.get(e.index_id)?.index_name}})));
        return page(links === "entities" && this.entityLinked ? [{_id:"foreign-entity"}] : []);
      }
      if (method === "GET") return Response.json({_id:id,user_metadata:{operationId:this.wrongOwner && request.headers.get("x-api-key")!=="synthetic-rotated" ? "unrelated" : this.assetOperations.get(id)},status:this.queued ? "processing" : "ready"});
      if (method === "DELETE") {
        if (this.denyDeletion) return Response.json({}, {status:403});
        if ((this.linked || [...this.entries.values()].some(entry=>entry.asset_id===id)) && new URL(request.url).searchParams.get("force") !== "true")
          return Response.json({code:"asset_has_linked_resources"}, {status:409});
        if (!this.sourceStillVisible) this.assets.delete(id);
        return new Response(null, {status:200});
      }
    }
    if (path === "/analyze/tasks" && method === "POST") {
      const params = JSON.parse(body);
      if (params.video?.asset_id && !this.assets.has(params.video.asset_id)) return Response.json({}, {status:404});
      const taskId = (this.tasks.size + 100).toString(16).padStart(24,"0");
      if (params.analysis_mode !== "time_based_metadata" && ++this.grades > this.quotaAfter)
        return Response.json({code:"usage_limit_exceeded"}, {status:422});
      this.tasks.set(taskId, params);
      this.tasksCreated.push(params);
      return Response.json({task_id:taskId,status:"queued"}, {status:202});
    }
    if (path.startsWith("/analyze/tasks/")) {
      const taskId = path.slice("/analyze/tasks/".length);
      const task = this.tasks.get(taskId);
      if (!task) return Response.json({}, {status:404});
      if (method === "DELETE") {
        if (this.queued) return Response.json({}, {status:409});
        this.tasks.delete(taskId);
        return new Response(null,{status:200});
      }
      const def = (task.response_format as {segment_definitions?:{id:string;fields:{type:string;name:string}[]}[]})?.segment_definitions?.[0];
      const segments = def?.fields.some(f=>f.type==="time_array") ? [{start_time:1,end_time:5,metadata:{
        lines:[{start_time:1,end_time:2,line:"First."},{start_time:3,end_time:5,line:"Next."}]}}] : this.segments;
      return Response.json({task_id:taskId,custom_id:task.custom_id,status:this.queued ? "processing" : "ready",
        result:{data:JSON.stringify(def ? {[def.id]:this.empty ? [] : segments,...(this.malformedGroup && {incomplete:null})} : JSON.stringify(task.response_format).includes("precisionMs") ? this.refinement : this.gradeReply(task))},
        ...(this.partial && def && {error:{message:"The result may be incomplete."}})});
    }
    if (path === "/analyze" && method === "POST") {
      if (++this.grades > this.quotaAfter) return Response.json({code:"usage_limit_exceeded"}, {status:422});
      return Response.json({data:JSON.stringify(verdict)});
    }
    throw new Error("unexpected request: " + method + " " + path);
  }
}
export const verdict = {accepted:true,title:"Fixture",kind:"fixture",summary:"Checked.",importance:"high"};
