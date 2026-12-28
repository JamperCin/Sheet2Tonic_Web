const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createClient, parsePolicy, AccessError} = require("../assets/api-access.js");
const LOCAL = {version:1, state:"local_only", account_required:false};
const REQUIRED = {version:1, state:"configured", account_required:true,
  minute_post_limit:12, daily_post_limit:120};
const ORIGIN = "https://api.example.invalid";
const JOB = "/api/v1/jobs/"+"a".repeat(32);
const TOKEN = "header.payload.signature";
const JOB_TOKEN = "b".repeat(43);
const policyPath = "/api/v1/access-policy";
function fixture(policy, options={}) {
  const calls=[];
  let reads=0;
  const client=createClient({origin:ORIGIN, securePage:true, getAccessToken:async()=>{reads++;return TOKEN;},
    fetchImpl:async(url, init)=>{
      calls.push({url,init});
      if (new URL(url).pathname===policyPath) return new Response(JSON.stringify(policy),{status:200});
      return new Response("{}", {status:200});
    }, ...options});
  return {client,calls,reads:()=>reads};
}

test("strict versioned policy schema",()=>{
  assert.equal(parsePolicy(LOCAL),"local");
  assert.equal(parsePolicy(REQUIRED),"required");
  for (const bad of [null, [], {}, {...LOCAL, version:2}, {...LOCAL, account_required:true},
      {...REQUIRED, minute_post_limit:0}, {...REQUIRED, daily_post_limit:1.5},
      {...REQUIRED, token:"unexpected"}, {version:1,state:"invalid_configuration"}])
    assert.throws(()=>parsePolicy(bad),AccessError);
});

test("public status has neither account token nor policy preflight", async()=>{
  const f=fixture(REQUIRED);
  await f.client.request("/api/v1/features");
  assert.equal(f.calls.length,1);
  assert.equal(f.reads(),0);
  assert.equal(f.calls[0].init.headers.has("Authorization"),false);
  assert.equal(f.calls[0].init.credentials,"omit");
});

test("only local loopback builds may use local-only policy",async()=>{
  const blocked=fixture(LOCAL);
  await assert.rejects(blocked.client.request("/api/v1/jobs/convert",{method:"POST",body:"score"}),/local development/);
  assert.equal(blocked.calls.length,1);
  assert.equal(blocked.reads(),0);
  const f=fixture(LOCAL,{origin:"http://127.0.0.1:8001",localBuild:true,securePage:false});
  await f.client.request("/api/v1/jobs/convert",{method:"POST",body:"score"});
  assert.equal(f.calls.length,2);
  assert.equal(f.calls[1].init.headers.has("Authorization"),false);
});

test("required policy applies to job create, poll/delete, reverse, exports and correction",async()=>{
  const f=fixture(REQUIRED);
  for (const [path,method] of [["/api/v1/jobs/convert","POST"],[JOB,"GET"],[JOB,"DELETE"],
    ["/api/v1/tonic-to-sheet/render","POST"],["/api/v1/sheet-to-tonic/inspect","POST"],
    ["/api/v1/export-pdf","POST"],["/api/v1/tonic-to-sheet/validate-correction","POST"]]) {
    const headers=path===JOB?{"X-Job-Token":JOB_TOKEN}:{};
    await f.client.request(path,{method,headers,body:method==="POST"?"score":undefined,
      redirect:"follow",credentials:"include"});
    const [metadata,content]=f.calls.slice(-2);
    assert.equal(metadata.url,ORIGIN+policyPath);
    assert.equal(metadata.init.headers,undefined);
    assert.equal(metadata.init.body,undefined);
    assert.equal(content.init.headers.get("Authorization"),"Bearer "+TOKEN);
    assert.equal(content.init.headers.get("X-Job-Token"),path===JOB?JOB_TOKEN:null);
    assert.equal(content.init.credentials,"omit");
    assert.equal(content.init.redirect,"error");
    assert.equal(content.init.cache,"no-store");
  }
  assert.equal(f.reads(),7);
});

test("no identity, invalid identity, inaccessible policy or HTTP build means no content upload",async()=>{
  for (const options of [
    {getAccessToken:async()=>null},
    {getAccessToken:async()=>"not-an-access-token"},
    {getAccessToken:async()=>{throw Error("secret error content")}},
    {securePage:false},
    {origin:"http://127.0.0.1:8001",localBuild:true},
  ]) {
    const f=fixture(REQUIRED,options);
    await assert.rejects(f.client.request("/api/v1/tonic-to-sheet/recognize-image",
      {method:"POST",body:"image"}),AccessError);
    assert.equal(f.calls.length,1);
  }
  const f=fixture({version:2,state:"configured"});
  await assert.rejects(f.client.request("/api/v1/convert",{method:"POST",body:"score"}),AccessError);
  assert.equal(f.calls.length,1);
  assert.equal(f.reads(),0);
});

test("reject cross-origin, URL credentials, extra query and caller bearer before any request",async()=>{
  const f=fixture(REQUIRED);
  for (const target of ["https://other.example.invalid/api/v1/jobs/convert",
                         "https://someone@api.example.invalid/api/v1/jobs/convert",
                         "/not-api", "/api/v1/jobs/convert?token=secret"]) {
    await assert.rejects(f.client.request(target,{method:"POST"}),AccessError);
  }
  await assert.rejects(f.client.request(JOB,{headers:{Authorization:"Bearer raw"}}),AccessError);
  await assert.rejects(f.client.request("/api/v1/features",{headers:{"x-job-token":JOB_TOKEN}}),AccessError);
  assert.equal(f.calls.length,0);
});

test("expired/denied response is surfaced; no automatic content replay",async()=>{
  let requests=0;
  const f=fixture(REQUIRED,{fetchImpl:async(url)=>{
    if (new URL(url).pathname===policyPath) return Response.json(REQUIRED);
    requests++;
    return new Response("private error",{status:401});
  }});
  await assert.rejects(f.client.request("/api/v1/jobs/convert",{method:"POST",body:"score"}),/sign-in/);
  assert.equal(requests,1);
});

test("cancelled during policy lookup does not send content",async()=>{
  const controller=new AbortController();
  let count=0;
  const f=fixture(REQUIRED,{fetchImpl:async()=>{
    count++;controller.abort();return Response.json(REQUIRED);
  }});
  await assert.rejects(f.client.request("/api/v1/jobs/convert",{method:"POST",body:"score",
    signal:controller.signal}),{name:"AbortError"});
  assert.equal(count,1);
  assert.equal(f.reads(),0);
});
