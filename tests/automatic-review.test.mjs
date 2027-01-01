import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source=readFileSync(new URL('../assets/automatic-review.js',import.meta.url),'utf8');
async function exercise(consent, reply, changed=false) {
  const calls=[];
  const note={querySelector:s=>s==='pitch'?{}:null,insertBefore(){}};
  const measure={querySelectorAll:()=>[note],getAttribute:()=>'1'};
  const xml={
    querySelector:()=>({textContent:JSON.stringify([{bar:0,note:0,words:['test']}])}),
    querySelectorAll:()=>[measure],createElement:()=>({setAttribute(){},append(){}})
  };
  const local={musicxml_text:'xml',key_signature:'C major',score_checks:{timing_passed:1},
    measure_layout:[{number:'1',lyrics:'',alto:'a'}]};
  const run=runInNewContext(source+'\nautomaticReview',{
    DOMParser:class{parseFromString(){return xml}},
    XMLSerializer:class{serializeToString(){return 'patched'}},
    API_BASE:'',FormData,Blob,
    Sheet2TonicAccess: { async request(url,options){
      calls.push(url);
      if(url==='/lyrics/preview')return {ok:true,json:async()=>({image:'png',slots:[{note:0,x:20}]})};
      if(url==='/lyrics/suggest'){
        assert.deepEqual(JSON.parse(options.body),{consent:true,image:'png',positions:[20]});
        return {ok:!!reply,status:429,json:async()=>({syllables:[reply]})};
      }
      return {ok:true,json:async()=>({...local,measure_layout:[{number:'1',lyrics:'test',alto:changed?'b':'a'}]})};
    } }
  });
  const out=await run(new BlobFile(),local,consent,undefined,()=>{});
  return {calls,updated:out.result!==local};
}
class BlobFile extends Blob {name='input.pdf'}
test('no consent skips all requests',async()=>assert.deepEqual((await exercise(false)).calls,[]));
test('service failure and conflicting words keep local draft',async()=>{
  for(const word of [null,'other'])assert.deepEqual(await exercise(true,word),
    {calls:['/lyrics/preview','/lyrics/suggest'],updated:false});
});
test('confirmed addition requires unchanged parts',async()=>{
  assert.equal((await exercise(true,'test')).updated,true);
  assert.equal((await exercise(true,'test',true)).updated,false);
});
