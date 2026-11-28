import { TwelveLabsAccount } from "./twelvelabs-account.js";

export const sessionEndpoint = "https://api.twelvelabs.io/v1.3/assets/multipart-uploads";
const apiOrigin = new URL(sessionEndpoint).origin;

type SessionReply = {
  upload_id:string;
  asset_id:string;
  chunk_size:number;
  total_chunks:number;
  expires_at:string;
  upload_urls:{chunk_index:number; url:string; expires_at:string}[];
};

export class MultipartAccount extends TwelveLabsAccount {
  readonly wire: {method:string; url:string; headers:Headers}[] = [];
  readonly sessions: {metadata:Record<string,unknown>; reply:SessionReply}[] = [];
  beforeCreate = async () => {};
  beforePiece = async () => {};
  redirect = false;
  failPiece = false;
  readonly parts: {url:string; bytes:number; credentials:string[]}[] = [];
  private readonly reports = new Map<string,Set<number>>();
  changeReply = (_reply:SessionReply) => {};

  override async respond(input:RequestInfo | URL, init?:RequestInit):Promise<Response> {
    const request = new Request(input,init);
    this.wire.push({method:request.method,url:request.url,headers:new Headers(request.headers)});
    if (new URL(request.url).origin !== apiOrigin) {
      await this.beforePiece();
      const secrets = ["synthetic-twelve","synthetic-gemini-key"];
      const bytes = Buffer.from(await request.arrayBuffer());
      const fields = [request.url,...Array.from(request.headers).flat()];
      this.parts.push({url:request.url,bytes:bytes.length,
        credentials:secrets.filter(key=>fields.some(value=>value.includes(key)) || bytes.includes(key))});
      if (this.redirect && new URL(request.url).host === "storage.invalid") {
        if (request.redirect === "error") throw new TypeError("redirect refused");
        const destination = "https://other.invalid/redirect";
        if (request.redirect === "manual") return new Response(null,{status:307,headers:{location:destination}});
        return this.respond(destination,{method:"PUT",body:bytes});
      }
      if (this.failPiece || !this.sessions.some(s=>s.reply.upload_urls.some(u=>u.url === request.url)))
        return new Response(null,{status:403});
      return new Response(null,{headers:{etag:'"fixture-etag"'}});
    }
    if (request.headers.get("x-api-key") !== "synthetic-twelve") return new Response(null,{status:401});
    if (request.url === sessionEndpoint && request.method === "POST") {
      await this.beforeCreate();
      const metadata = await request.json();
      if (typeof metadata.filename !== "string" || !["audio","video"].includes(metadata.type) ||
          !Number.isSafeInteger(metadata.total_size) || metadata.total_size < 1 || metadata.total_size > 10_737_418_240)
        return new Response(null,{status:400});
      const serial = this.sessions.length + 1;
      const uploadId = serial.toString(16).padStart(24,"a");
      const assetId = serial.toString(16).padStart(24,"b");
      const chunkSize = 5 * 1024 * 1024;
      const count = Math.ceil(metadata.total_size / chunkSize);
      const reply:SessionReply = {
        upload_id:uploadId,asset_id:assetId,chunk_size:chunkSize,total_chunks:count,
        expires_at:"2026-01-01T12:00:00Z",
        upload_urls:Array.from({length:Math.min(count,50)},(_,i)=>({
          chunk_index:i+1,url:`https://storage.invalid/${uploadId}/${i+1}?signature=fixture`,
          expires_at:"2026-01-01T01:00:00Z",
        })),
      };
      this.changeReply(reply);
      this.sessions.push({metadata,reply});
      this.reports.set(uploadId,new Set());
      if (this.lost) throw new TypeError("session create reply lost");
      return Response.json(reply,{status:201});
    }
    const session = this.sessions.find(({reply})=>request.url === sessionEndpoint+"/"+reply.upload_id);
    if (session) {
      const {reply,metadata} = session;
      const completed = this.reports.get(reply.upload_id)!;
      if (request.method === "POST") {
        const {completed_chunks} = await request.json();
        for (const part of completed_chunks) {
          const issued = reply.upload_urls.find(u=>u.chunk_index === part.chunk_index);
          const received = this.parts.find(p=>p.url === issued?.url);
          if (!received || part.proof !== "fixture-etag" || part.chunk_size !== received.bytes)
            return new Response(null,{status:400});
          completed.add(part.chunk_index);
        }
        if (completed.size === reply.total_chunks) {
          this.assets.add(reply.asset_id);
          this.assetOperations.set(reply.asset_id,(metadata.user_metadata as {operationId?:string})?.operationId);
        }
        return Response.json({asset_id:reply.asset_id,total_completed:completed.size,processed_chunks:completed_chunks.length});
      }
      if (request.method === "GET") return Response.json({upload_id:reply.upload_id,
        status:completed.size === reply.total_chunks ? "completed" : "active"});
    }
    const renewal = this.sessions.find(s=>request.url === sessionEndpoint+"/"+s.reply.upload_id+"/presigned-urls");
    if (renewal && request.method === "POST") {
      const {start,count} = await request.json();
      const urls = renewal.reply.upload_urls.slice(start-1,start-1+count).map(part=>({...part,url:part.url+"&renewed=1"}));
      renewal.reply.upload_urls.splice(start-1,urls.length,...urls);
      return Response.json({upload_id:renewal.reply.upload_id,upload_urls:urls});
    }
    return super.respond(request);
  }
}
