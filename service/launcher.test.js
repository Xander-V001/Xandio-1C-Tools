import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planRegistration,createRegistrar,registerFromPanel} from './launcher.js';
const orig=Buffer.from('\ufeff[ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ]\r\nID=folder\r\nOrderInList=-1\r\nFolder=/\r\nOrderInTree=128\r\nExternal=0\r\n\r\n[Старая база]\r\nConnect=File="D:\\old";\r\nID=old\r\nOrderInList=256\r\nFolder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ\r\nOrderInTree=256\r\nExternal=0\r\n');
test('preserves original bytes, exact group, order, and unique UUID',()=>{let p=planRegistration(orig,{name:'НС 123 - 5.5',destination:'C:\\Example\\Local\\123'});assert(p.next.subarray(0,orig.length).equals(orig));assert(p.next.toString().includes('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ'));assert(p.next.toString().includes('OrderInTree=512'));assert.match(p.id,/^[0-9a-f-]{36}$/);assert.equal(planRegistration(p.next,{name:p.name,destination:p.destination}).already,true);assert.throws(()=>planRegistration(p.next,{name:'Another',destination:p.destination}),/уже зарегистрирован/);assert.throws(()=>planRegistration(p.next,{name:p.name,destination:'D:\\other'}),/названием/);assert.throws(()=>planRegistration(orig,{name:'bad]\r\n[bad',destination:'D:\\other'}));assert.throws(()=>planRegistration(Buffer.from([0xff,0xfe,0x41,0x00]),{name:'ok',destination:'D:\\other'}),/кодировка/)});
test('real file replacement only after backup; idempotency; refuses open launcher',async()=>{const r=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-launcher-test-'));try{const file=path.join(r,'ibases.v8i'),dest=path.join(r,'base');await fs.mkdir(dest);await fs.writeFile(path.join(dest,'1Cv8.1CD'),'fixture');await fs.writeFile(file,orig);let closed=false;const reg=createRegistrar({file,isClosed:async()=>closed});const input={name:'НС 123 - 5.5',destination:dest};await assert.rejects(reg.register(input),/Закройте окно/);assert((await fs.readFile(file)).equals(orig));closed=true;const x=await reg.register(input);assert((await fs.readFile(x.backup)).equals(orig));assert((await fs.readFile(file)).subarray(0,orig.length).equals(orig));assert.equal((await reg.register(input)).already,true);assert.equal((await fs.readdir(r)).filter(n=>n.endsWith('.bak')).length,1);const other=path.join(r,'base2');await fs.mkdir(other);await fs.writeFile(path.join(other,'1Cv8.1CD'),'fixture2');const prev=await fs.readFile(file);const y=await reg.register({name:'ПР 124 - 5.5',destination:other});assert.notEqual(x.backup,y.backup);assert((await fs.readFile(y.backup)).equals(prev));}finally{await fs.rm(r,{recursive:true,force:true})}});
test('rejects concurrent external change without replacing it',async()=>{const r=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-launcher-test-'));try{const file=path.join(r,'ibases.v8i'),dest=path.join(r,'base');await fs.mkdir(dest);await fs.writeFile(path.join(dest,'1Cv8.1CD'),'fixture');await fs.writeFile(file,orig);let n=0;const changed=Buffer.concat([orig,Buffer.from('\r\n')]);const reg=createRegistrar({file,isClosed:async()=>{if(++n===2)await fs.writeFile(file,changed);return true}});await assert.rejects(reg.register({name:'Test',destination:dest}),/изменился во время/);assert((await fs.readFile(file)).equals(changed));assert.equal((await fs.readdir(r)).filter(n=>n.endsWith('.bak')).length,1)}finally{await fs.rm(r,{recursive:true,force:true})}});

test('moves the exact EDT-created launcher record into group without duplicating ID',()=>{
 const source=Buffer.from(orig.toString().replace('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ\r\nOrderInTree=256','Folder=/\r\nOrderInTree=256'),'utf8');
 const p=planRegistration(source,{name:'Старая база',destination:'D:\\old',registrationId:'old',arrange:true,platform:'8.5.1.1'});
 assert.equal(p.id,'old');assert.equal(p.next.toString().match(/\[Старая база\]/g).length,1);assert(p.next.toString().includes('Version=8.5.1.1'));assert(p.next.toString().includes('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ'));assert.throws(()=>planRegistration(source,{name:'Старая база',destination:'D:\\old',registrationId:'different',arrange:true}),/не подтверждена/);
});

test('BOM-less UTF-8 preserves original bytes on append and retains no BOM when arranging EDT record',()=>{
 const source=orig.subarray(3);
 const appended=planRegistration(source,{name:'New',destination:'D:\\new'});
 assert(appended.next.subarray(0,source.length).equals(source));
 const outside=Buffer.from(source.toString().replace('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ\r\nOrderInTree=256','Folder=/\r\nOrderInTree=256'));
 const p=planRegistration(outside,{name:'Старая база',destination:'D:\\old',registrationId:'old',arrange:true,platform:'8.5.1.1'});
 assert.equal(p.next[0],91);assert.equal(p.id,'old');assert.equal(p.next.toString().match(/\[Старая база\]/g).length,1);assert(p.next.toString().includes('Version=8.5.1.1'));assert(p.next.toString().includes('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ'));
});

test('manual registration arranges only exact EDT app, ignores client-supplied ID',async()=>{
 const outside=Buffer.from(orig.subarray(3).toString().replace('Folder=/ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ\r\nOrderInTree=256','Folder=/\r\nOrderInTree=256'));
 const input={project:'salary50',name:'Старая база',destination:'D:\\old',platform:'8.5.1.1',applicationId:'injected'};
 let writes=0,matching=true;
 const deps={readList:async()=>outside,status:async()=>({ready:true,project:{id:'salary50',project:'Z50'}}),call:async()=>({data:{success:true,project:'Z50',applications:[{id:matching?'old':'other',name:input.name,type:'com.e1c.g5.dt.applications.type.infobase'}]}}),registrar:{register:async x=>{writes++;assert.equal(x.applicationId,'old');return planRegistration(outside,x)}}};
 assert.equal((await registerFromPanel(input,deps)).id,'old');
 matching=false;await assert.rejects(registerFromPanel(input,deps),/не подтвердил/);assert.equal(writes,1);
});
