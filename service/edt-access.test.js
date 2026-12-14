import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccessConfigurator,confirmLauncherRegistration} from './edt-access.js';
const appId='11111111-2222-4333-8444-555555555555',other='11c3a970-0403-4329-b6e8-e737a90c0087';
const target={projectName:'Fixture',registrationId:appId,destination:'C:\\Example\\Local',name:'Fixture',platform:'8.5.1.1302'};
const record={name:'Fixture',fields:{Connect:'File="C:\\Example\\Local";',ID:appId,Folder:'/',Version:'8.5.1.1621'}};
const job={...target,project:'salary50',applicationId:appId,access:'INFOBASE',user:'Fixture'};
const verified={success:true,project:'Fixture',applicationId:appId,access:'INFOBASE',user:'Fixture',verification:'verified',passwordMatched:true};
test('launcher root group and different platform are accepted; exact UUID required',async()=>{
 const p=await confirmLauncherRegistration(target,{readRecords:async()=>[record]});
 assert.equal(p.folder,'/');assert.equal(p.version,'8.5.1.1621');
 await assert.rejects(confirmLauncherRegistration({...target,registrationId:other},{readRecords:async()=>[record]}),/точная запись/);
});
test('configure credentials only, ignores an old explicit platform selection',async()=>{
 const operations=[];
 const cfg=createAccessConfigurator({readRecords:async()=>[record],call:async(n,a)=>{
 assert.equal(n,'set_infobase_credentials');assert.equal(a.applicationId,appId);assert.equal(a.password,'');assert(!('platform' in a));operations.push(n);return {data:verified}}});
 assert.deepEqual(await cfg.configure(job,''),{credentialsVerified:true});
 assert.deepEqual(operations,['set_infobase_credentials']);assert.equal(cfg.checkPlatform,undefined);
});
test('unverified credentials still stop preparation',async()=>{
 const cfg=createAccessConfigurator({readRecords:async()=>[record],call:async()=>({data:{...verified,passwordMatched:false}})});
 await assert.rejects(cfg.configure(job,'fixture'),/не подтвердил сохранение/);
});
