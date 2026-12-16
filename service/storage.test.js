import test from 'node:test';
import assert from 'node:assert/strict';
import {createStorageManager} from './storage.js';
const project='Z55',snapshot=(r=100,p=0)=>({project,repository:'fixture',branch:'master',observedRevision:r,reviewedRevision:r,pendingCount:p});
const op=(state,extra={})=>({operationId:'op-1',project,action:'receive',state,phase:state,detail:state,completed:state==='completed',...extra});
async function wait(m,j){for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,5));j=m.get(j.id)}return j;}
function fixture({ops=[op('queued'),op('running'),op('completed')],after=snapshot(101),ready=true,submitError=false}={}){
 let calls=[],clock=0,n=0,submitted=false;const m=createStorageManager({status:async()=>({ready,project:{project}}),now:()=>clock,sleep:async ms=>{clock+=ms},call:async(name,args)=>{calls.push(name);if(name==='list_projects')return [project];if(name==='get_storage_status')return submitted?after:snapshot();if(name==='receive_changes'){assert.equal(args.project,project);submitted=true;if(submitError)throw Error('timeout');return ops[n++];}if(name==='get_operation_status'){assert.equal(args.operationId,'op-1');return ops[Math.min(n++,ops.length-1)];}throw Error('Unexpected tool '+name);}});return {m,calls};}
test('real contract: queued, running, completed; verified revision',async()=>{const {m,calls}=fixture();const first=await m.start('salary55');await assert.rejects(m.start('salary55'),/уже выполняется/);const j=await wait(m,first);assert.equal(j.state,'succeeded',j.message);assert.equal(j.after.reviewedRevision,101);assert.equal(calls.filter(n=>n==='receive_changes').length,1);assert.equal(calls.includes('publish_changes'),false);assert.equal(m.latest('salary55').id,j.id);});
test('wrong workspace never calls receive',async()=>{const {m,calls}=fixture({ready:false});assert.equal((await wait(m,await m.start('salary55'))).state,'failed');assert.equal(calls.length,0);});
test('failed operation is not success',async()=>{const {m}=fixture({ops:[op('queued'),op('failed')]});assert.equal((await wait(m,await m.start('salary55'))).state,'failed');});
test('completed but pending objects is uncertain',async()=>{const {m}=fixture({after:snapshot(101,2)});const j=await wait(m,await m.start('salary55'));assert.equal(j.state,'uncertain');const next=await wait(m,await m.start('salary55'));assert.notEqual(next.id,j.id);});
test('uncertain submission is not retried automatically',async()=>{const {m,calls}=fixture({submitError:true});const j=await wait(m,await m.start('salary55'));assert.equal(j.state,'uncertain');assert.equal(calls.filter(x=>x==='receive_changes').length,1);const next=await wait(m,await m.start('salary55'));assert.notEqual(next.id,j.id);assert.equal(calls.filter(x=>x==='receive_changes').length,2);});
test('resume only polls same operation',async()=>{const {m,calls}=fixture({ops:[op('queued'),op('uncertain'),op('completed')]});let j=await wait(m,await m.start('salary55'));assert.equal(j.state,'uncertain');j=await wait(m,await m.resume(j.id));assert.equal(j.state,'succeeded');assert.equal(calls.filter(x=>x==='receive_changes').length,1);});

test('completed receive waits through EDT busy state and pending objects, no repeated receive',async()=>{
 let clock=0,submitted=false,checks=0,receives=0;
 const m=createStorageManager({status:async()=>({ready:true,project:{project}}),now:()=>clock,sleep:async ms=>{clock+=ms},call:async(name)=>{
  if(name==='list_projects')return [project];
  if(name==='get_storage_status'){if(!submitted)return snapshot(100);checks++;if(checks===1)throw Error('Нужный проект EDT не готов.');return checks===2?{...snapshot(100,5),observedRevision:101}:snapshot(101);}
  if(name==='receive_changes'){submitted=true;receives++;return op('completed');}throw Error(name);
 }});
 const j=await wait(m,await m.start('salary55'));assert.equal(j.state,'succeeded',j.message);assert.equal(receives,1);assert.equal(checks,3);assert.equal(clock,5000);
});
