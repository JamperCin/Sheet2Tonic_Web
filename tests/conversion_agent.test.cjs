const test = require("node:test");
const assert = require("node:assert/strict");
const planner = require("../assets/conversion-agent.js");
function plan(source, assessment, action) {
  return {
    version:1,source_kind:source.kind,
    input_format:source.format || (source.kind==="musicxml"?"musicxml":"structured_tonic"),
    target:["musicxml","staff_scan"].includes(source.kind)?"tonic":"staff",
    assessment,next_action:action,review_required:true,decision_source:"local_policy",provider_calls:0
  };
}
test("scan plans carry type only and never imply recognition",async()=>{
  const file={name:"private.jpg",size:100,arrayBuffer:()=>{throw Error("scan bytes must not be read");}};
  const source=await planner.staffFileSource(file);
  assert.deepEqual(source,{kind:"staff_scan",format:"jpeg"});
  const value=plan(source,{state:"not_inspected",voices:null,measures:null},"staff_omr_review");
  assert.match(planner.planMessage(source,value),/file contents were not inspected/);
  for(const bad of [{...value,review_required:false},{...value,provider_calls:2},{...value,next_action:"manual_review"},{...value,source_kind:"tonic_scan"},{...value,assessment:{...value.assessment,voices:1}}])
    assert.throws(()=>planner.planMessage(source,bad));
  assert.equal(Boolean(planner.fileSupported({name:"bad.mxl",size:10})),false);
});
test("structured results require matching counts and the primary local route",()=>{
  const source={kind:"tonic_text",notation:{voices:[{name:"soprano",measures:["R:1"]}]}};
  const value=plan(source,{state:"syntax_valid",voices:1,measures:1},"exact_tonic_to_staff");
  assert.match(planner.planMessage(source,value),/Syntax accepted/);
  assert.throws(()=>planner.planMessage(source,{...value,assessment:{...value.assessment,measures:2}}));
  assert.throws(()=>planner.planMessage(source,{...value,decision_source:"openai_agent"}));
  assert.throws(()=>planner.planMessage(source,{...value,notation:"unexpected"}));
  assert.match(planner.planMessage(source,plan(source,{state:"invalid_or_unsupported",voices:null,measures:null},"manual_review")),/correct unsupported/);
});
test("MusicXML mapping review cannot pretend conversion succeeded",async()=>{
  const bytes=new TextEncoder().encode("<score-partwise/>");
  const source=await planner.staffFileSource({name:"private.xml",size:bytes.length,arrayBuffer:async()=>bytes.buffer},{P1:"soprano"});
  assert.deepEqual(source,{kind:"musicxml",notation:{musicxml_text:"<score-partwise/>",part_voices:{P1:"soprano"}}});
  const result=plan(source,{state:"musicxml_review_needed",voices:1,measures:null},"inspect_musicxml_mapping");
  assert.match(planner.planMessage(source,result),/Inspect vocal lines/);
  assert.throws(()=>planner.planMessage(source,{...result,next_action:"exact_staff_to_tonic"}));
});
test("planning uses account access; no authenticated source upload without identity",async()=>{
  const {createClient}=require("../assets/api-access.js");
  const calls=[];
  global.SHEET2TONIC_API_ORIGIN="https://api.example.invalid";
  global.Sheet2TonicAccess=createClient({origin:global.SHEET2TONIC_API_ORIGIN,securePage:true,getAccessToken:async()=>null,
    fetchImpl:async(url)=>{calls.push(new URL(url).pathname);return Response.json({
      version:1,state:"configured",account_required:true,minute_post_limit:10,daily_post_limit:100});}});
  try{
    await assert.rejects(planner.request({kind:"staff_scan",format:"pdf"}),/sign-in/);
    assert.deepEqual(calls,["/api/v1/access-policy"]);
  }finally{
    delete global.SHEET2TONIC_API_ORIGIN;delete global.Sheet2TonicAccess;
  }
});
