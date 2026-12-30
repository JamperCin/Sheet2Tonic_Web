/* Dependency-free contract checks against the actual workspace functions. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");
const source = fs.readFileSync(path.join(__dirname,"../assets/tonic-workspace.js"),"utf8");
const start=source.indexOf("  const staffKinds=");
const end=source.indexOf('  $("lyric-staff-detect").addEventListener',start);
assert.ok(start>=0&&end>start);
const validate=vm.runInNewContext(source.slice(start,end)+"\nvalidateStaffDurationPacket");
const hash="a".repeat(64);
const prepared={score_sha256:hash,crop_sha256:hash,voice:"soprano",measure:1,stanza:1,width:680,
  events:[{event:1,notation:"d:7/4",reason:null},{event:2,notation:"r:1/16",reason:null}]};
const candidate=(i,x,rhythm,mark,dot,duration)=>({candidate:i,x,y:64,left:x-10,right:x+11,top:58,bottom:71,
  kind:"filled_head",stem_direction:"up",rhythm_evidence:rhythm,mark_count:mark,dot_count:dot,duration_quarters:duration});
function packet(){
  const candidates=[candidate(1,105,"isolated_stem",0,2,"7/4"),candidate(2,225,"flag_candidate",4,0,"1/16")];
  return {...prepared,version:6,basis:"unreviewed_staff_extended_rest_candidates",staff_sha256:hash,
    height:160,staff_lines:[48,64,80,96,112],skew_degrees:0,detector_state:"candidates_found",
    proposal_state:"review_ordered_candidates",candidates,proposals:candidates.map(c=>({event:c.candidate,
      candidate:c.candidate,x:c.x,kind:c.kind,rhythm_evidence:c.rhythm_evidence,duration_quarters:c.duration_quarters})),
    duration_check:{written_total:"29/16",observed_total:"29/16",state:"total_match"}};
}
test("v6 double dot and sixty-fourth note accepted",()=>assert.equal(validate(packet(),prepared,hash,false).proposals.length,2));
test("mixed beam counts accepted when each event matches",()=>{
  const p=structuredClone(prepared);p.events=[{event:1,notation:"d:1/4",reason:null},{event:2,notation:"r:1/2",reason:null}];
  const d=packet();
  d.candidates=[candidate(1,105,"beam_candidate",2,0,"1/4"),candidate(2,225,"beam_candidate",1,0,"1/2")];
  d.proposals=d.candidates.map(c=>({event:c.candidate,candidate:c.candidate,x:c.x,kind:c.kind,rhythm_evidence:c.rhythm_evidence,duration_quarters:c.duration_quarters}));
  d.duration_check={written_total:"3/4",observed_total:"3/4",state:"total_match"};
  assert.equal(validate(d,p,hash,false).proposals.length,2);
  // Retain the total while changing which event owns each duration.
  [d.candidates[0],d.candidates[1]]=[candidate(1,105,"beam_candidate",1,0,"1/2"),candidate(2,225,"beam_candidate",2,0,"1/4")];
  d.proposals=d.candidates.map(c=>({event:c.candidate,candidate:c.candidate,x:c.x,kind:c.kind,rhythm_evidence:c.rhythm_evidence,duration_quarters:c.duration_quarters}));
  assert.throws(()=>validate(d,p,hash,false),/Invalid staff/);
});
test("reject contradictory counts, invalid rational strings and old versions",()=>{
  for(const edit of [
    d=>d.candidates[0].dot_count=3,
    d=>d.candidates[1].mark_count=5,
    d=>d.candidates[1].duration_quarters="2/32",
    d=>d.duration_check.observed_total="58/32",
    d=>d.candidates[0].dot_count=1,
    d=>d.version=5,
    d=>d.staff_sha256="b".repeat(64),
    d=>d.proposals[0].x=104
  ]){const d=packet();edit(d);assert.throws(()=>validate(d,prepared,hash,false),/Invalid staff/);}
  assert.throws(()=>validate(packet(),prepared,hash,true),/Invalid staff/);
});
test("unresolved evidence is valid only with no proposed anchors",()=>{
  const d=packet();
  d.candidates[1].mark_count=null;d.candidates[1].duration_quarters=null;
  d.duration_check={written_total:"29/16",observed_total:null,state:"incomplete_evidence"};
  d.proposal_state="duration_evidence_mismatch";d.proposals=[];
  assert.equal(validate(d,prepared,hash,false).proposals.length,0);
  d.proposals=packet().proposals;
  assert.throws(()=>validate(d,prepared,hash,false),/Invalid staff/);
});

function restCandidate(i,x,kind,dot,duration){
  return {...candidate(i,x,"rest_shape",null,dot,duration),kind,stem_direction:"none"};
}
function restPacket(){
  const p={...prepared,events:[
    {event:1,notation:"d:1",reason:null},{event:2,notation:"R:1/4",reason:"rest"},
    {event:3,notation:"R:3/8",reason:"rest"},{event:4,notation:"R:7/64",reason:"rest"}]};
  const d={...packet(),candidates:[
    candidate(1,65,"isolated_stem",0,0,"1"),
    restCandidate(2,170,"sixteenth_rest",0,"1/4"),
    restCandidate(3,280,"sixteenth_rest",1,"3/8"),
    restCandidate(4,420,"sixty_fourth_rest",2,"7/64")],
    duration_check:{written_total:"111/64",observed_total:"111/64",state:"total_match"}};
  d.proposals=d.candidates.map(c=>({event:c.candidate,candidate:c.candidate,x:c.x,kind:c.kind,rhythm_evidence:c.rhythm_evidence,duration_quarters:c.duration_quarters}));
  return [d,p];
}
test("short and dotted rests accepted only with null marks and no stem",()=>{
  const [d,p]=restPacket();
  assert.equal(validate(d,p,hash,false).proposals.length,4);
  for(const edit of [
    q=>q.candidates[1].mark_count=0,
    q=>q.candidates[2].stem_direction="up",
    q=>q.candidates[3].dot_count=3,
    q=>q.candidates[3].duration_quarters="14/128",
    q=>q.candidates[3].kind="thirty_second_rest",
    q=>q.candidates[3].kind="one_hundred_twenty_eighth_rest"
  ]){const q=structuredClone(d);edit(q);assert.throws(()=>validate(q,p,hash,false),/Invalid staff/);}
});
test("equal-total same-kind rest duration swaps fail",()=>{
  const [d,p]=restPacket();
  for(const key of ["dot_count","duration_quarters"])
    [d.candidates[1][key],d.candidates[2][key]]=[d.candidates[2][key],d.candidates[1][key]];
  [d.proposals[1].duration_quarters,d.proposals[2].duration_quarters]=[d.proposals[2].duration_quarters,d.proposals[1].duration_quarters];
  assert.throws(()=>validate(d,p,hash,false),/Invalid staff/);
});
test("unresolved rest dots never permit an anchor proposal",()=>{
  const [d,p]=restPacket();
  d.candidates[2].dot_count=null;d.candidates[2].duration_quarters=null;
  d.duration_check={written_total:"111/64",observed_total:null,state:"incomplete_evidence"};
  d.proposal_state="duration_evidence_mismatch";d.proposals=[];
  assert.equal(validate(d,p,hash,false).proposals.length,0);
  d.proposals=restPacket()[0].proposals;
  assert.throws(()=>validate(d,p,hash,false),/Invalid staff/);
});
