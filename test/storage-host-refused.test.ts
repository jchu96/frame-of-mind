import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { prepareMultipart } from "../src/adapters/twelvelabs-multipart.js";
import { ScratchReceipts, readScratchReceipts } from "../src/adapters/twelvelabs-receipts.js";
import { twelveTransport } from "../src/adapters/twelvelabs.js";
import { withMediaTransfer } from "../src/lib/media-transfer.js";
import { MultipartAccount, sessionEndpoint } from "./helpers/twelvelabs-multipart.js";

const directories:string[] = [];
afterEach(async()=>{
  vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map(path=>rm(path,{recursive:true,force:true})));
});

const privateIPv4 = ["127.1.2.3","10.2.3.4","172.16.0.1","172.31.255.255","192.168.1.2",
  "169.254.9.1","0.0.0.0","100.64.0.1","100.127.255.255"];
const refused = ["http://storage.invalid","https://localhost","https://test.localhost","https://storage",
  "https://test.local","https://fixture.internal","https://fixture.internal.",
  ...privateIPv4.map(ip=>"https://"+ip),
  ...["::1","::","fc00::1","fdff::1","fe80::1","febf::1",...privateIPv4.map(ip=>"::ffff:"+ip)].map(ip=>"https://["+ip+"]")];

async function upload(origin:string) {
  const dir = await mkdtemp(join(tmpdir(),"multipart-host-"));
  directories.push(dir);
  const scan = await readScratchReceipts(dir);
  if (!scan.readable) throw new Error("Unreadable fixture folder");
  const account = new MultipartAccount();
  account.changeReply = reply=>{reply.upload_urls[0]!.url=origin+"/fixture";};
  vi.stubGlobal("fetch",vi.fn(account.respond.bind(account)));
  const key = "synthetic-twelve";
  const now = ()=>"2026-01-01T00:00:00Z";
  const receipts = new ScratchReceipts(scan,key,"fixture",now);
  const intent = await receipts.intent({recordingSha256:"a".repeat(64),sentSha256:"a".repeat(64),sentSpan:["0","1"]},"upload");
  const request = twelveTransport(key);
  const lines:string[] = [];
  const error = await withMediaTransfer(async()=>{
    const send = await prepareMultipart(new Blob(["fixture"],{type:"video/mp4"}),"recording.mp4",intent,receipts,
      async(path,init)=>(await request(path,init)).json(),async line=>{lines.push(line);},[key],now);
    await send();
  }).then(()=>undefined,e=>e);
  return {storage:account.wire.filter(call=>new URL(call.url).origin!==new URL(sessionEndpoint).origin),
    error,lines,scan:await readScratchReceipts(dir)};
}

it.each(refused)("storage-host-refused rejects %s before sending a piece",async origin=>{
  const {error,storage,lines,scan}=await upload(origin);
  expect(storage).toHaveLength(0);
  expect(error).toMatchObject({details:{reason:"storage-host-refused",phase:"prepare",sent:false}});
  expect(lines).toEqual([]);
  expect(scan).toMatchObject({records:[{receipt:{reason:"multipart-unfinished",state:"pending",
    uploadId:expect.any(String),expiresAt:"2026-01-01T12:00:00Z"}}]});
});

it("storage-host-refused permits the public stand-in host",async()=>{
  const {error,storage,lines}=await upload("https://storage.invalid");
  expect(error).toBeUndefined();
  expect(lines).toEqual(["Twelve Labs storage host for this recording: storage.invalid."]);
  expect(storage).toHaveLength(1);
});
