import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPreferences,getPlatforms} from './user-options.js';
import {confirmRegistration,createEdtRegistrar} from './edt-register.js';

test('EDT read-back verifies distinct application and launcher IDs from create_infobase',async()=>{
 const job={project:'fixture',projectName:'Demo',destination:'X:\\DemoBase',name:'Demo base',applicationId:'edt-app',registrationId:'launcher-entry'};
 let id=job.registrationId;
 const deps={
  status:async()=>({ready:true,project:{project:job.projectName}}),
  readRecords:async()=>[{name:job.name,fields:{Connect:`File="${job.destination}";`,ID:id}}],
  call:async(name,args)=>{
   assert.equal(name,'get_applications');
   assert.equal(args.projectName,job.projectName);
   return {data:{success:true,project:job.projectName,applications:[{id:job.applicationId,name:job.name,type:'com.e1c.g5.dt.applications.type.infobase'}]}};
  }
 };
 assert.deepEqual(await confirmRegistration(job,deps),{applicationId:'edt-app',registrationId:'launcher-entry'});
 assert.equal(await confirmRegistration({...job,registrationId:undefined},deps),null);
 id='wrong-entry';
 assert.equal(await confirmRegistration(job,deps),null);
});
test('installed platform discovery and persisted per-project default',async()=>{const r=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-options-'));try{for(const v of ['8.5.1.1621','8.3.27.2342','8.5.1.1302']){const d=path.join(r,v,'bin');await fs.mkdir(d,{recursive:true});await fs.writeFile(path.join(d,'1cv8.exe'),'fixture');}await fs.mkdir(path.join(r,'8.5.1.9999'));const platforms=()=>getPlatforms([r]);assert.deepEqual((await platforms()).map(p=>p.version),['8.5.1.1621','8.5.1.1302','8.3.27.2342']);const file=path.join(r,'settings.json');const p=createPreferences({file,platforms});await p.save('salary55','8.5.1.1621');await p.save('salary50','8.3.27.2342');assert.equal((await createPreferences({file,platforms}).list('salary55')).defaultPlatform,'8.5.1.1621');assert.equal((await p.list('salary50')).defaultPlatform,'8.3.27.2342');await assert.rejects(p.save('salary55','8.5.1.9999'));assert.equal((await p.list('salary55')).defaultPlatform,'8.5.1.1621');}finally{await fs.rm(r,{recursive:true,force:true,maxRetries:5,retryDelay:100})}});
test('EDT registration defaults off, credentials only passed to tool, backup before write, verify application',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-test-'));try{await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');const order=[];let created=false;const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:'Z55'}}),backup:async()=>{order.push('backup');return 'backup-fixture'},platforms:async()=>[{version:'8.5.1.1621'}],call:async(n,a)=>{order.push(n);if(n==='get_applications')return {data:{success:true,applications:created?[{id:'app-id',name:'Test'}]:[]}};assert.equal(a.mode,'register');assert.equal(a.projectName,'Z55');assert.equal(a.setDefault,false);assert.equal(a.user,'Tester');assert.equal(a.password,'fixture-secret');assert.equal(a.platform,undefined);created=true;return {data:{boundToProject:true,applicationId:'app-id',registrationId:'reg-id'}}}});let j=await reg.start({project:'salary55',destination:root,name:'Test',platform:'8.5.1.1621',access:'INFOBASE',user:'Tester',password:'fixture-secret'});for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,10));j=reg.get(j.id)}assert.equal(j.state,'succeeded',j.message);assert.deepEqual(order,['get_applications','backup','create_infobase','get_applications']);assert.equal(JSON.stringify(j).includes('fixture-secret'),false);assert.equal(j.applicationId,'app-id');}finally{await fs.rm(root,{recursive:true,force:true})}});
test('duplicate application name is not overwritten',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-test-'));try{await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');let n=0;const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:'Z55'}}),backup:async()=>{throw Error('should not write')},call:async(name)=>{n++;assert.equal(name,'get_applications');return {data:{success:true,applications:[{id:'old',name:'Test'}]}}}});let j=await reg.start({project:'salary55',destination:root,name:'Test'});for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,10));j=reg.get(j.id)}assert.equal(j.state,'failed');assert.match(j.message,/уже есть/);assert.equal(n,1);}finally{await fs.rm(root,{recursive:true,force:true})}});

test('registration timeout recovers by exact launcher path and bound application, never resubmits',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-test-'));try{
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');
 let clock=0,submitted=0,checks=0;
 const name='Fixture',projectName='Z50',id='fixture-id';
 const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:projectName}}),backup:async()=>'backup',now:()=>clock,sleep:async ms=>{clock+=ms},recoveryWait:30000,recoveryInterval:10000,
 readRecords:async()=>[{name,fields:{Connect:'File="'+root+'";',ID:id}}],
 call:async(n,a,t)=>{if(n==='create_infobase'){assert.equal(t,120000);submitted++;throw Error('timeout');}assert.equal(a.projectName,projectName);return {data:{success:true,project:projectName,applications:submitted&&++checks>=2?[{id,name,type:'com.e1c.g5.dt.applications.type.infobase',updateState:'INCREMENTAL_UPDATE_REQUIRED'}]:[]}};}});
 let j=await reg.start({project:'salary50',destination:root,name});
 for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,2));j=reg.get(j.id);}
 assert.equal(j.state,'succeeded',j.message);assert.equal(j.applicationId,id);assert.equal(submitted,1);assert.equal(clock,10000);
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
test('unverified registration can be rechecked, wrong path/ID never accepted',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-test-'));try{
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');let submitted=0,correct=false;
 const name='Fixture',projectName='Z50',id='fixture-id';
 const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:projectName}}),backup:async()=>'backup',recoveryWait:0,
 readRecords:async()=>[{name,fields:{Connect:'File="'+root+'";',ID:correct?id:'wrong-id'}}],
 call:async(n)=>{if(n==='create_infobase'){submitted++;throw Error('timeout');}return {data:{success:true,project:projectName,applications:submitted?[{id,name,type:'com.e1c.g5.dt.applications.type.infobase',updateState:'INCREMENTAL_UPDATE_REQUIRED'}]:[]}};}});
 let j=await reg.start({project:'salary50',destination:root,name});
 for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,2));j=reg.get(j.id);}
 assert.equal(j.state,'unverified');assert.equal((await reg.resume(j.id)).state,'unverified');correct=true;
 assert.equal((await reg.resume(j.id)).state,'succeeded');assert.equal(submitted,1);
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});

test('existing exact EDT app is reconfigured without creating a duplicate and never retains the password',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-test-'));try{
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');
 const id='fixture-id',name='Fixture',projectName='Z50';let configured=0;
 const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:projectName}}),reuseExisting:true,
 backup:async()=>{throw Error('existing app must not be registered again')},
 readRecords:async()=>[{name,fields:{Connect:'File="'+root+'";',ID:id}}],
 call:async(n)=>{assert.equal(n,'get_applications');return {data:{success:true,project:projectName,applications:[{id,name,type:'com.e1c.g5.dt.applications.type.infobase',updateState:'INCREMENTAL_UPDATE_REQUIRED'}]}}},
 configure:async(j,password)=>{assert.equal(j.applicationId,id);assert.equal(password,'fixture-secret');configured++;return {credentialsVerified:true,platform:'8.5.1.1621'}}});
 let j=await reg.start({project:'salary50',destination:root,name,access:'INFOBASE',user:'Fixture',password:'fixture-secret'});
 for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,2));j=reg.get(j.id);}
 assert.equal(j.state,'succeeded',j.message);assert.equal(configured,1);assert.equal(j.credentialsVerified,true);assert(!JSON.stringify(j).includes('fixture-secret'));
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});

test('explicit Allowed roots refusal is not treated as an uncertain registration',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-roots-'));try{
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');
 for(const rpc of [false,true]){
 let submitted=0,checks=0;
 const denial='infobaseFile is outside Allowed roots or cannot be verified. Choose a directory under Allowed roots in MCP preferences (mcpAllowedRoots).';
 const reg=createEdtRegistrar({status:async()=>({ready:true,project:{project:'Z50'}}),backup:async()=>'backup',call:async(n)=>{
 if(n==='get_applications'){checks++;return {data:{success:true,project:'Z50',applications:[]}};}
 submitted++;if(rpc){const e=Error(denial);e.code='EDT_RPC_ERROR';throw e;}return {error:true,data:{error:denial}};}});
 let j=await reg.start({project:'salary50',destination:root,name:'Fixture'});
 for(let i=0;i<100&&j.state==='running';i++){await new Promise(r=>setTimeout(r,5));j=reg.get(j.id);}
 assert.equal(j.state,'failed',j.message);assert.equal(j.phase,'rejected');assert.match(j.message,/Allowed roots/);assert.equal(submitted,1);assert.equal(checks,1);
 }
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
