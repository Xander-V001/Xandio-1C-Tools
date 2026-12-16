import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createUpdateManager,decodeJob,launcherIds} from './database-update.js';
import {decodeEdtResult} from './edt-register.js';
const project='Z55',id='fixture-id',name='Fixture',type='com.e1c.g5.dt.applications.type.infobase';
const final={success:true,action:'updated',project,applicationId:id,applicationName:name,stateAfter:'UPDATED'};
const preview={success:true,action:'preview',confirmationRequired:true,project,applicationId:id,applicationName:name,stateBefore:'INCREMENTAL_UPDATE_REQUIRED',updateType:'INCREMENTAL'};
async function fixture(fn,opts={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-update-test-'));try{
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');
 let calls=[],poll=0;const m=createUpdateManager({status:async()=>({ready:true,project:{project}}),findIds:async()=>opts.badPath?[]:[id],storageLatest:()=>opts.storage,sleep:async()=>{},call:async(n,a)=>{calls.push({n,a});if(n==='get_applications')return {data:{success:true,project,applications:[{id,name,type,updateState:'INCREMENTAL_UPDATE_REQUIRED'}]}};if(n==='update_database'){assert.equal(a.applicationId,id);assert.equal(a.projectName,project);assert.equal(a.terminateRunningClients,false);assert.equal(a.externalInfobaseChanges,'override');assert.equal(a.ignoreBranchBinding,false);if(!a.confirm)return {data:{...preview,updateType:a.fullUpdate?'FULL':'INCREMENTAL'}};if(opts.timeout)throw Error('network timeout');return {data:opts.immediate?{...final,stateAfter:opts.badState?'UNKNOWN':'UPDATED'}:{success:true,jobId:'job-1',status:'running'}};}if(n==='get_job_status'){poll++;assert.equal(a.jobId,'job-1');return {data:poll===1?{jobId:'job-1',owningTool:'update_database',status:'running'}:{jobId:'job-1',owningTool:'update_database',status:opts.failed?'failed':'done',result:final,error:opts.failed?'fixture failure':undefined}};}throw Error(n);}});await fn(m,{project:'salary55',destination:root},calls);
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
async function wait(m,j){for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,5));j=m.get(j.id)}return j;}
test('preview never mutates; update uses exact application and polls job until UPDATED',async()=>fixture(async(m,input,calls)=>{const p=await m.preview(input);assert.equal(calls.filter(x=>x.n==='update_database'&&x.a.confirm).length,0);const j=await wait(m,await m.start(p.id));assert.equal(j.state,'succeeded',j.message);assert.equal(j.stateAfter,'UPDATED');assert.equal(calls.filter(x=>x.n==='update_database'&&x.a.confirm).length,1);assert.equal(calls.filter(x=>x.n==='get_job_status').length,2);}));
test('path must resolve, no guessing by default application',async()=>fixture(async(m,input,calls)=>{await assert.rejects(m.preview(input),/однозначно/);assert.equal(calls.some(x=>x.n==='update_database'),false);},{badPath:true}));
test('storage pending prevents update',async()=>fixture(async(m,input,calls)=>{await assert.rejects(m.preview(input),/получение/);assert.equal(calls.length,0);},{storage:{state:'running'}}));
test('immediate success; full explicit',async()=>fixture(async(m,input)=>{const p=await m.preview({...input,fullUpdate:true});assert.equal(p.updateType,'FULL');assert.equal((await wait(m,await m.start(p.id))).state,'succeeded');},{immediate:true}));
test('unknown outcome is not success; explicit new update is allowed',async()=>fixture(async(m,input,calls)=>{const p=await m.preview(input);const j=await wait(m,await m.start(p.id));assert.equal(j.state,'uncertain');assert.equal(calls.filter(x=>x.n==='update_database'&&x.a.confirm).length,1);const next=await wait(m,await m.start((await m.preview(input)).id));assert.notEqual(next.id,j.id);assert.equal(calls.filter(x=>x.n==='update_database'&&x.a.confirm).length,2);},{timeout:true}));
test('job failure and unverified state not success',async()=>{for(const opts of [{failed:true},{immediate:true,badState:true}])await fixture(async(m,input)=>{const p=await m.preview(input);assert.notEqual((await wait(m,await m.start(p.id))).state,'succeeded');},opts);});
test('EDT Markdown job result parsing',()=>{const raw='# Background job: update_database\n\n| Field | Value |\n| --- | --- |\n| jobId | job-1 |\n| owningTool | update_database |\n| status | done |\n\n## Progress\n\n- step\n\n## Result\n\n'+String.fromCharCode(96,96,96)+'json\n'+JSON.stringify(final)+'\n'+String.fromCharCode(96,96,96);const r=decodeJob(raw);assert.equal(r.status,'done');assert.deepEqual(r.result,final);assert.match(r.progress,/step/);});

test('EDT 2.26.1 embedded Markdown resource is decoded; original platform error survives',()=>{
 const raw="# Background job: update_database\n\n| Field | Value |\n| --- | --- |\n| jobId | job-1 |\n| owningTool | update_database |\n| status | failed |\n\n## Error\n\nНеверное имя команды элемента формы.";
 const envelope={content:[{type:'resource',resource:{uri:'embedded://job.md',mimeType:'text/markdown',text:raw}}]};
 const r=decodeEdtResult('get_job_status',envelope);assert.equal(r.error,false);
 const decoded=decodeJob(r.data);assert.equal(decoded.status,'failed');assert.match(decoded.error,/Неверное имя команды/);
 assert.equal(decodeEdtResult('get_job_status',{content:[{type:'text',text:raw}]}).data,raw);
 const failure=decodeEdtResult('get_job_status',{isError:true,structuredContent:{success:false,error:'Unknown jobId'}});assert.equal(failure.data.error,'Unknown jobId');
});

test('EDT job done with bare JSON error preserves authentication failure',()=>{const failure={success:false,project,applicationId:id,error:'Database update failed: Auth fail. Set credentials.',mutationOutcomeUnknown:true};const raw='# Background job: done\n\n| Field | Value |\n| --- | --- |\n| jobId | job-1 |\n| owningTool | update_database |\n| status | done |\n\n## Progress\n\n- step\n\n## Result\n\n'+JSON.stringify(failure);assert.deepEqual(decodeJob(raw).result,failure);});
