import test from 'node:test'
import assert from 'node:assert/strict'
import {settings, endpoint, validate} from '../settings.js'
import {createRelay} from '../relay.js'
const model = {provider:'b',model:'second'}
function fixture() {
  let record
  return {llm:{listProviders:()=>[{id:'b'},{id:'offline'}], listModels:id=>{if(id==='offline') throw Error('offline'); return [{id:'second'}]}},
    credentials:{readRecord:()=>record,modifyRecord:async(k,fn)=>{record=await fn(record)}}}
}
test('off on first load, allowlisted catalog, persistence, stale save rejected',async()=>{
  const ctx=fixture(), s=await settings(ctx)
  const {config,catalog}=await s.manage({action:'list'})
  assert.equal(config.enabled,false); assert.deepEqual(catalog,[model])
  const cmd={action:'save',config:{...config,enabled:true,models:[model]}}
  await s.manage(cmd)
  assert.deepEqual((await settings(ctx)).getConfig(),{...cmd.config,revision:1})
  await assert.rejects(s.manage(cmd),/刷新/)
  assert.throws(()=>validate({...cmd.config,models:[model,model]}))
  await assert.rejects(s.manage({action:'save',config:{...cmd.config,models:[{...model,provider:'other'}]}}))
})
test('reject cross-site writes and invalid HTTP requests',async()=>{
  const api=endpoint((await settings(fixture())).manage)
  const post=site=>new Request('http://localhost/api/model-relay',{method:'POST',body:JSON.stringify({action:'list'}),headers:{'sec-fetch-site':site,'content-type':'application/json','x-model-relay':'1'}})
  assert.equal((await api(post('cross-site'))).status,403)
  assert.equal((await api(post('same-origin'))).status,200)
})
test('compaction opt-in; frozen inputs; reentry, effort, replay and history isolation',async()=>{
  let called=0, cfg={enabled:true,compaction:false,models:[model],scope:'schedule'}
  const fail=()=>[{type:'finish',reason:{kind:'error',failure:{code:'RATE_LIMIT'}}}]
  const req=Object.freeze({purpose:'compaction',provider:'a',model:'first',messages:[],reasoningEffort:'high'})
  const llm={prepareCall:async target=>({config:target,stream:r=>{
    assert.equal(r.reasoningEffort,undefined);assert.equal(r.messages,req.messages);called++
    return relay(r,()=>[{type:'finish',reason:{kind:'stop'},replayState:{data:1}}])
  }})}
  const relay=createRelay({isLoop:()=>false,llm,getConfig:()=>cfg})
  assert.deepEqual(await Array.fromAsync(relay(req,fail)),fail())
  cfg={...cfg,compaction:true}
  assert.deepEqual(await Array.fromAsync(relay(req,fail)),[{type:'finish',reason:{kind:'stop'}}])
  assert.equal(called,1);assert.equal(req.reasoningEffort,'high')
})
