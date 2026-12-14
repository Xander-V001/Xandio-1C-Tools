import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAccessConfigurator,confirmLauncherRegistration} from './edt-access.js';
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
test('explicit EDT platform is set and independently read back, with verified credentials including blank password',async()=>{
 const operations=[];
 const cfg=createAccessConfigurator({workspace:'C:\\Example',readRecords:async()=>[record],
 call:async(n,a)=>{assert.equal(n,'set_infobase_credentials');assert.equal(a.applicationId,appId);assert.equal(a.password,'');operations.push(n);return {data:verified}},
 binding:{preflight:async()=>{},request:async(op,t,v)=>{assert.equal(t.registrationId,appId);operations.push(op);if(op==='set'){assert.equal(v,target.platform);return {platform:v,launcherVersion:v,backup:'fixture-backup'}}return {platform:operations.includes('set')?target.platform:'8.5.1.1529',launcherVersion:target.platform}}}});
 await cfg.preflight('salary50',target.platform);const r=await cfg.configure(job,'');assert.equal(r.platform,target.platform);assert.equal(r.credentialsVerified,true);assert.equal(r.backup,'fixture-backup');await cfg.checkPlatform(target);
 assert.deepEqual(operations,['set_infobase_credentials','set','read','read']);
});
test('rejected credentials and changed platform prevent updating another app',async()=>{
 const cfg=createAccessConfigurator({workspace:'C:\\Example',readRecords:async()=>[record],call:async()=>({data:{...verified,passwordMatched:false}}),binding:{request:async()=>({platform:'8.5.1.1529'})}});
 await assert.rejects(cfg.configure(job,'fixture'),/не подтвердил сохранение/);await assert.rejects(cfg.checkPlatform(target),/изменилась/);
});
