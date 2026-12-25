import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createEdtRegistrar} from './edt-register.js';
import {confirmLauncherRegistration} from './edt-access.js';
import {createOtherProjectGuard,infobaseType} from './edt-existing.js';
import {createRegistrar,parse} from './launcher.js';
import {createPreparation} from './preparation.js';

const oldId='11111111-1111-4111-8111-111111111111',newId='22222222-2222-4222-8222-222222222222',appId='app-fixture';
const oldName='Учебная база для отдельной группы',panelName='Имя из панели';
const duplicate='This infobase address is already registered in the EDT launcher list. Use its existing application from get_applications, or bind the existing launcher entry in EDT; no duplicate registration was added.';
const config=(name)=>({name,edtProject:true,natures:'V8ConfigurationNature'});
const app=(id=oldId)=>({id,type:infobaseType,name:oldName});
const serialize=records=>records.map(r=>`[${r.name}]\r\n${Object.entries(r.fields).map(([k,v])=>`${k}=${v}`).join('\r\n')}\r\n\r\n`).join('');
const ok=data=>({data:{success:true,...data}});
async function wait(m,j){
 for(let i=0;i<600&&j.state==='running';i++){await new Promise(r=>setTimeout(r,5));j=m.get(j.id);}
 return j;
}

async function fixture(t,{records='one',bound=false,usedBy,wrongPreview,changedAfterPreview,changedDuringBackup,deleteTimeout,createFailure,duplicateOnce}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-rebind-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
 await fs.writeFile(path.join(root,'1Cv8.1CD'),'fixture');
 const file=path.join(root,'list.v8i'),backup=path.join(root,'initial.bak');
 const old={name:oldName,fields:{Connect:`File="${root.toUpperCase()}";`,ID:oldId,Folder:'/Своя группа',Version:'8.3.22.1000',App:'ThinClient',AdditionalParameters:'/TEST',OrderInTree:'42'}};
 const extra={name:'Другая запись',fields:{Connect:'File="X:\\Fixture\\Other";',ID:'77777777-7777-4777-8777-777777777777'}};
 const write=records=>fs.writeFile(file,serialize(records)),read=async()=>parse(await fs.readFile(file)).records;
 const input={project:'salary55',source:'X:\\Fixture\\Source',destination:root,name:panelName,access:'OS'};
 await write([extra,...(records==='none'?[]:[old]),...(records==='two'?[{...old,name:'Вторая копия записи',fields:{...old.fields,ID:newId}}]:[])]);
 const home={id:input.project,project:'MainFixture',workspace:'X:\\Fixture\\Main'};
 const other={id:'salary50',project:'RemoteFixture',workspace:'X:\\Fixture\\Other'};
 const current={ready:true,project:home,mcp:{workspace:home.workspace,projects:[config(home.project),config('SiblingFixture'),{name:'NotConfig',edtProject:false}]}};
 const trace=[],updateModes=[];let creates=0,created=false;
 const status=async id=>id===home.id?current:{ready:true,project:other,mcp:{workspace:other.workspace}};
 const checkOtherProjects=createOtherProjectGuard({
  projects:[home,other],status,tcpOpen:async()=>true,same:(a,b)=>a===b,
  call:async(p,n,args)=>{
   assert.equal(n,'get_applications');trace.push(`ownership:${args.projectName}`);
   return ok({project:args.projectName,applications:usedBy===args.projectName?[app()]:[]});
  }
 });
 const launcher=createRegistrar({file,isClosed:async()=>true});
 const edtRegistrar=createEdtRegistrar({
  status,checkOtherProjects,readRecords:read,launcher,
  backup:async()=>{
   trace.push('backup');await fs.copyFile(file,backup);
   if(changedDuringBackup)await write([extra,{...old,fields:{...old.fields,Version:'8.3.23.1'}}]);
   return backup;
  },
  configure:async j=>{trace.push(`configured:${j.name}`);return {};},recoveryWait:0,
  call:async(n,args)=>{
   if(n==='get_applications')return ok({project:args.projectName,applications:created?[{...app(appId),name:(await read()).at(-1).name}]:bound?[app()]:[]});
   if(n==='delete_infobase'){
    assert.deepEqual(args,{projectName:home.project,registrationId:oldId,infobaseName:oldName,deleteRegistration:true,deleteDatabaseFiles:false,...(args.confirm?{confirm:true}:{})});
    trace.push(args.confirm?'delete':'preview');
    const data={registrationId:oldId,infobaseName:oldName,deleteRegistration:true,databaseFilesKept:'notRequested'};
    if(!args.confirm){
     if(changedAfterPreview)await write([extra,{...old,fields:{...old.fields,Version:'8.3.23.1'}}]);
     return ok({...data,action:'preview',confirmationRequired:true,...(wrongPreview||{})});
    }
    assert.equal(parse(await fs.readFile(backup)).records.find(r=>r.name===oldName).fields.ID,oldId);
    if(deleteTimeout)throw Error('delete timeout');
    await write([extra]);return ok({...data,action:'deleted',databaseFilesDeleted:false});
   }
   assert.equal(n,'create_infobase');assert.equal(args.mode,'register');
   trace.push(`create:${args.infobaseName}`);creates++;
   if(duplicateOnce&&creates===1){await write([extra,old]);return {error:true,data:{success:false,error:duplicate}};}
   if(createFailure==='timeout')throw Error('timeout');
   if(createFailure){
    await write([extra,{name:'Новая сторонняя запись',fields:{ID:'fixture-other'}}]);
    return {error:true,data:{success:false,error:'EDT refused registration',rollbackCompleted:true}};
   }
   created=true;
   await write([extra,{name:args.infobaseName,fields:{Connect:`File="${root}";`,ID:newId,Folder:'/',App:'Auto'}}]);
   return ok({boundToProject:true,applicationId:appId,registrationId:newId});
  }
 });
 const m=createPreparation({
  status,edtRegistrar,launcher,closeLauncher:async()=>{trace.push('close-launcher');return [];},sleep:async()=>new Promise(r=>setTimeout(r,1)),
  copies:{preview:async()=>{},start:async()=>{trace.push('copy');return {id:'copy',state:'succeeded'};},get:()=>{}},
  confirmLauncher:async x=>{trace.push(`launcher:${x.name}`);return confirmLauncherRegistration(x,{readRecords:read});},
  storage:{inspect:async()=>{},start:async()=>({id:'store',state:'succeeded'}),get:()=>{}},
  updates:{preview:async x=>{updateModes.push(x.fullUpdate);return {id:'up',target:{applicationId:bound?oldId:appId}};},start:async()=>({state:'succeeded',stateAfter:'UPDATED'})}
 });
 return {m,input,trace,updateModes,read,write,old,extra,start:async()=>wait(m,await m.start(input)),resume:async j=>wait(m,await m.resume(j.id))};
}

test('no launcher entry: regular registration uses the panel name',async t=>{
 const f=await fixture(t,{records:'none'}),j=await f.start();
 assert.equal(j.state,'succeeded',j.message);
 assert.deepEqual(f.trace,['copy','backup',`create:${panelName}`,`configured:${panelName}`,`launcher:${panelName}`]);
});

test('bound entry: reuse exact ID, name and group without changing the launcher',async t=>{
 const f=await fixture(t,{bound:true}),j=await f.start();
 assert.equal(j.state,'succeeded',j.message);
 assert.equal(j.target.name,oldName);assert.equal(j.applicationId,oldId);
 assert.deepEqual(f.trace,['copy',`configured:${oldName}`,`launcher:${oldName}`]);
 assert.deepEqual(await f.read(),[f.extra,f.old]);
 assert.deepEqual(f.updateModes,[true]); // EDT still remembers the replaced base
 assert(j.log.some(e=>e.message.includes(`Найдена запись списка запуска «${oldName}»`)));
});

test('unbound entry: preview, backup, delete only registration and preserve old metadata under the new ID',async t=>{
 const f=await fixture(t),j=await f.start(),trace=f.trace.filter(x=>!x.startsWith('ownership:'));
 assert.equal(j.state,'succeeded',j.message);
 assert.equal(j.target.name,oldName);assert.equal(j.registrationId,newId);
 assert.deepEqual(f.updateModes,[false]); // a new registration has no old state
 assert.deepEqual(trace,['copy','close-launcher','preview','backup','delete',`create:${oldName}`,`configured:${oldName}`,`launcher:${oldName}`]);
 assert(f.trace.indexOf('ownership:SiblingFixture')<f.trace.indexOf('copy'));
 assert(f.trace.indexOf('ownership:RemoteFixture')<f.trace.indexOf('copy'));
 assert.deepEqual(await f.read(),[f.extra,{name:oldName,fields:{...f.old.fields,ID:newId}}]);
});

for(const bound of [true,false])test(`extra entries with the same path are removed after copying, one is kept (bound: ${bound})`,async t=>{
 const f=await fixture(t,{records:'two',bound}),j=await f.start();
 assert.equal(j.state,'succeeded',j.message);assert.equal(j.target.name,oldName);
 assert(f.trace.indexOf('copy')<f.trace.indexOf('close-launcher'));
 assert.deepEqual(await f.read(),[f.extra,{name:oldName,fields:{...f.old.fields,ID:bound?oldId:newId}}]);
 const line=j.log.find(e=>/лишние записи.*Вторая копия записи/.test(e.message)).message;
 assert.equal(parse(await fs.readFile(line.split('Копия списка: ')[1])).records.length,3);
});

for(const usedBy of ['SiblingFixture','RemoteFixture'])test(`entry used by ${usedBy} stops before copying`,async t=>{
 const f=await fixture(t,{usedBy}),j=await f.start();
 assert.equal(j.state,'failed');assert(j.message.includes(usedBy));
 assert(!f.trace.includes('copy')&&!f.trace.includes('preview'));
});

for(const wrongPreview of [{registrationId:newId},{infobaseName:'Unrelated'},{databaseFilesKept:undefined},{databaseFilesDeleted:true}])
 test(`mismatching preview ${Object.keys(wrongPreview)[0]} never confirms removal`,async t=>{
  const f=await fixture(t,{wrongPreview}),j=await f.start();
  assert.equal(j.state,'failed');assert.match(j.message,/Предпросмотр/);
  assert(f.trace.includes('preview')&&!f.trace.includes('delete'));
  assert.deepEqual(await f.read(),[f.extra,f.old]);
 });

test('changed launcher record after preview aborts before confirmation',async t=>{
 const f=await fixture(t,{changedAfterPreview:true}),j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/изменилась после предпросмотра/);
 assert(!f.trace.includes('delete'));
});

test('launcher identity and fields are checked again after the backup, before confirmation',async t=>{
 const f=await fixture(t,{changedDuringBackup:true}),j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/Удаление отменено/);
 assert(f.trace.includes('backup')&&!f.trace.includes('delete'));
});

test('unknown outcome of confirmed removal cannot start registration or repeat removal on resume',async t=>{
 const f=await fixture(t,{deleteTimeout:true}),j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/delete timeout.*initial\.bak/);
 await assert.rejects(f.m.resume(j.id),/delete timeout/);
 assert.equal(f.trace.filter(x=>x==='delete').length,1);
 assert(!f.trace.some(x=>x.startsWith('create:')));
});

test('definite registration refusal restores original record without rolling back concurrent launcher changes',async t=>{
 const f=await fixture(t,{createFailure:'refusal'}),j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/восстановлена.*initial\.bak/);
 assert.deepEqual(await f.read(),[f.extra,{name:'Новая сторонняя запись',fields:{ID:'fixture-other'}},f.old]);
 assert.equal(await fs.readFile(path.join(f.input.destination,'1Cv8.1CD'),'utf8'),'fixture');
});

for(const manuallyRemoved of [false,true])test(`explicit duplicate can resume without recopying (user removed entry: ${manuallyRemoved})`,async t=>{
 const f=await fixture(t,{records:'none',duplicateOnce:true});let j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/отказался дублировать/);
 if(manuallyRemoved)await f.write([f.extra]);
 j=await f.resume(j);assert.equal(j.state,'succeeded',j.message);
 assert.equal(j.target.name,manuallyRemoved?panelName:oldName);
 assert.equal(f.trace.filter(x=>x==='copy').length,1);
 assert.equal(f.trace.filter(x=>x==='delete').length,manuallyRemoved?0:1);
});

test('registration timeout after removal only permits read-back on resume, without registering or restoring blindly',async t=>{
 const f=await fixture(t,{createFailure:'timeout'}),j=await f.start();
 assert.equal(j.state,'failed');assert.match(j.message,/без повторного вызова/);
 await assert.rejects(f.m.resume(j.id),/без повторного вызова/);
 assert.equal(f.trace.filter(x=>x.startsWith('create:')).length,1);
 assert.equal(f.trace.filter(x=>x==='copy').length,1);
 assert.deepEqual(await f.read(),[f.extra]);
});
