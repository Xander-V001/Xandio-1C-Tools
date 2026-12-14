import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createNativeAccess,createAccessConfigurator,confirmLauncherRegistration} from './edt-access.js';
const appId='11111111-2222-4333-8444-555555555555',instance='11c3a970-0403-4329-b6e8-e737a90c0087';
const target={projectName:'Fixture',registrationId:appId,destination:'C:\\Example\\Local',name:'Fixture',platform:'8.5.1.1621'};
const record={name:'Fixture',fields:{Connect:'File="C:\\Example\\Local";',ID:appId,Folder:'/',Version:'8.5.1.1621'}};
const job={...target,project:'salary50',applicationId:appId,access:'INFOBASE',user:'Fixture'};
const verified={success:true,project:'Fixture',applicationId:appId,access:'INFOBASE',user:'Fixture',verification:'verified',passwordMatched:true};
test('launcher root group is accepted without writing or moving it',async()=>{
 const p=await confirmLauncherRegistration(target,{readRecords:async()=>[record]});
 assert.equal(p.folder,'/');assert.equal(p.version,target.platform);
 await assert.rejects(confirmLauncherRegistration({...target,registrationId:instance},{readRecords:async()=>[record]}),/точная запись/);
});
test('native access request is workspace-scoped, contains no credentials, checks exact UUID',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-native-'));try{
 const dir=path.join(workspace,'.metadata','.plugins','org.xander.xandio.edt.access');await fs.mkdir(dir,{recursive:true});
 let clock=10000,seen=false;
 await fs.writeFile(path.join(dir,'ready.properties'),'protocol=1\ninstance='+instance+'\ntime='+clock+'\nworkspace='+Buffer.from(workspace).toString('base64url')+'\n');
 const native=createNativeAccess({workspace,now:()=>clock,timeout:1000,pause:async ms=>{
 clock+=ms;const file=(await fs.readdir(dir)).find(f=>/^req-.*\.properties$/.test(f));if(!file)return;
 const q=Object.fromEntries((await fs.readFile(path.join(dir,file),'ascii')).trim().split('\n').map(l=>l.split('=')));
 assert.equal(q.registrationId,appId);assert.equal(q.version,target.platform);assert.equal(q.instance,instance);assert.equal(Buffer.from(q.destination,'base64url').toString(),target.destination);assert(!('password' in q));seen=true;
 await fs.writeFile(path.join(dir,'res-'+q.id+'.properties'),'id='+q.id+'\ninstance='+instance+'\nok=true\nregistrationId='+appId+'\nplatform='+target.platform+'\nlauncherVersion='+target.platform+'\nbackup=\n');
 }});
 const r=await native.request('set',target,target.platform);assert.equal(r.platform,target.platform);assert(seen);
 assert.deepEqual(await fs.readdir(dir),['ready.properties']);
 clock+=60000;await assert.rejects(native.ready(),/не отвечает/);
 }finally{await fs.rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
test('explicit EDT platform is set and independently read back, with verified credentials including blank password',async()=>{
 const operations=[];
 const cfg=createAccessConfigurator({workspace:'C:\\Example',readRecords:async()=>[record],
 call:async(n,a)=>{assert.equal(n,'set_infobase_credentials');assert.equal(a.applicationId,appId);assert.equal(a.password,'');operations.push(n);return {data:verified}},
 native:{ready:async()=>{},request:async(op,t,v)=>{assert.equal(t.registrationId,appId);operations.push(op);if(op==='set'){assert.equal(v,target.platform);return {platform:v,launcherVersion:v,backup:'fixture-backup'}}return {platform:operations.includes('set')?target.platform:'8.5.1.1529',launcherVersion:target.platform}}}});
 await cfg.preflight('salary50',target.platform);const r=await cfg.configure(job,'');assert.equal(r.platform,target.platform);assert.equal(r.credentialsVerified,true);assert.equal(r.backup,'fixture-backup');await cfg.checkPlatform(target);
 assert.deepEqual(operations,['set_infobase_credentials','read','set','read']);
});
test('rejected credentials and changed platform prevent updating another app',async()=>{
 const cfg=createAccessConfigurator({workspace:'C:\\Example',readRecords:async()=>[record],call:async()=>({data:{...verified,passwordMatched:false}}),native:{request:async()=>({platform:'8.5.1.1529'})}});
 await assert.rejects(cfg.configure(job,'fixture'),/не подтвердил сохранение/);await assert.rejects(cfg.checkPlatform(target),/изменилась/);
});
