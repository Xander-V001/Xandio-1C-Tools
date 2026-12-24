import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parse,planRegistration,createRegistrar,registerFromPanel} from './launcher.js';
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

async function replacementFixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-launcher-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'ibases.v8i'),destination=path.join(root,'Моя база');
 await fs.mkdir(destination);
 await fs.writeFile(path.join(destination,'1Cv8.1CD'),'fixture');
 const entry=parse(Buffer.from([
  '[База для замены]',`Connect=file="${destination.toUpperCase()}\\"`,'ID=old-id',
  'Folder=/Моя группа','Version=8.3.22.1709','OrderInList=768','OrderInTree=512',
  'External=0','Параметр=текст=значение','Пусто=','__proto__=обычное поле',''
 ].join('\r\n'))).records[0];
 const current=[
  `[${entry.name}]`,`Connect=File="${destination}";`,'ID=new-id','Folder=/',
  'Version=8.5.1.1','OrderInList=1024','Параметр=новое значение','НовыйПараметр=сохранить',''
 ].join('\r\n');
 const backups=async()=>(await fs.readdir(root)).filter(name=>name.endsWith('.bak'));
 return {file,destination,entry,current,backups};
}

test('restore appends the exact old entry to the current file and is idempotent',async t=>{
 const {file,destination,entry,backups}=await replacementFixture(t);
 const unrelated=Buffer.from('\r\n[Другие изменения]\r\nID=unrelated\r\nFolder=/\r\n');
 const before=Buffer.concat([orig,unrelated]);
 await fs.writeFile(file,before);
 let checks=0;
 const reg=createRegistrar({file,isClosed:async()=>{checks++;return true}});
 const result=await reg.restoreEntry({destination,entry});
 const after=await fs.readFile(file);
 assert.equal(result.id,'old-id');
 assert.deepEqual(after.subarray(0,before.length),before);
 assert.deepEqual(parse(after).records.at(-1),entry);
 assert.equal(parse(after).records.at(-1).fields.__proto__,'обычное поле');
 assert.deepEqual(await fs.readFile(result.backup),before);
 assert.equal((await reg.restoreEntry({destination,entry})).already,true);
 assert.deepEqual(await fs.readFile(file),after);
 assert.equal(checks,2);
 assert.equal((await backups()).length,1);
});

test('restore refuses an occupied path, ID or name in the same group',async t=>{
 const {file,destination,entry,current,backups}=await replacementFixture(t);
 const reg=createRegistrar({file,isClosed:async()=>assert.fail('Unexpected write')});
 for(const [section,error] of [
  [current,/путь уже зарегистрирован/],
  ['[Чужая база]\r\nConnect=File="D:\\Пример\\Другая";\r\nID=OLD-ID\r\n',/идентификатор уже используется/],
  [`[${entry.name.toUpperCase()}]\r\nID=other-id\r\nFolder=/МОЯ ГРУППА\r\n`,/таким названием/]
 ]){
  const before=Buffer.concat([orig,Buffer.from('\r\n'+section)]);
  await fs.writeFile(file,before);
  await assert.rejects(reg.restoreEntry({destination,entry}),error);
  assert.deepEqual(await fs.readFile(file),before);
 }
 const missing=path.join(destination,'Несуществующая');
 await assert.rejects(reg.restoreEntry({
  destination:missing,entry:{...entry,fields:{...entry.fields,Connect:`File="${missing}";`}}
 }),/Файл 1Cv8.1CD не найден/);
 assert.deepEqual(await backups(),[]);
});

test('preserve merges every old field except ID into the confirmed new entry only',async t=>{
 const {file,destination,entry,current,backups}=await replacementFixture(t);
 const prefix=Buffer.concat([orig.subarray(3),Buffer.from('\r\n')]);
 const suffix=Buffer.from('\r\n[Другая запись]\r\nID=other-id\r\nFolder=/\r\n');
 const before=Buffer.concat([prefix,Buffer.from(current),suffix]);
 await fs.writeFile(file,before);
 let checks=0;
 const reg=createRegistrar({file,isClosed:async()=>{checks++;return true}});
 const args={destination,entry,registrationId:'new-id'};
 const result=await reg.preserveEntry(args);
 const after=await fs.readFile(file);
 assert.equal(result.id,'new-id');
 assert.equal(result.folder,'/Моя группа');
 assert.deepEqual(after.subarray(0,prefix.length),prefix);
 assert.deepEqual(after.subarray(-suffix.length),suffix);
 assert.deepEqual(parse(after).records.at(-2),{
  name:entry.name,fields:{...entry.fields,ID:'new-id',НовыйПараметр:'сохранить'}
 });
 assert.deepEqual(await fs.readFile(result.backup),before);
 assert.equal((await reg.preserveEntry(args)).already,true);
 assert.deepEqual(await fs.readFile(file),after);
 assert.equal(checks,2);
 assert.equal((await backups()).length,1);
});

test('preserve refuses missing or ambiguous identity and a group name collision',async t=>{
 const {file,destination,entry,current,backups}=await replacementFixture(t);
 const reg=createRegistrar({file,isClosed:async()=>assert.fail('Unexpected write')});
 for(const [section,id,error] of [
  ['', 'new-id', /не подтверждена/i],
  [current, 'NEW-ID', /не подтверждена/i],
  [current.replace(entry.name,entry.name.toUpperCase()), 'new-id', /не подтверждена/i],
  [current.replace('ID=new-id','ID=old-id'), 'old-id', /не подтверждена/i],
  [current+'\r\n'+current.replace(entry.name,'Дубликат').replace('ID=new-id','ID=other-id'), 'new-id', /не подтверждена/i],
  [current+'\r\n[Другое имя]\r\nID=NEW-ID\r\n', 'new-id', /не подтверждена/i],
  [current+`\r\n[${entry.name}]\r\nID=other-id\r\nFolder=/Моя группа\r\n`, 'new-id', /таким названием/]
 ]){
  const before=Buffer.concat([orig,Buffer.from('\r\n'+section)]);
  await fs.writeFile(file,before);
  await assert.rejects(reg.preserveEntry({destination,entry,registrationId:id}),error);
  assert.deepEqual(await fs.readFile(file),before);
 }
 assert.deepEqual(await backups(),[]);
});

test('replacement operations share the write guard, recheck launcher and keep concurrent edits',async t=>{
 const {file,destination,entry,current,backups}=await replacementFixture(t);
 await fs.writeFile(file,orig);
 let checks=0;
 const restore=createRegistrar({file,isClosed:async()=>++checks===1});
 const attempted=restore.restoreEntry({destination,entry});
 assert.equal(restore.isBusy(),true);
 await assert.rejects(restore.preserveEntry({destination,entry,registrationId:'new-id'}),/уже выполняется/);
 await assert.rejects(attempted,/снова открыто/);
 assert.equal(restore.isBusy(),false);
 assert.deepEqual(await fs.readFile(file),orig);

 const before=Buffer.concat([orig,Buffer.from('\r\n'+current)]);
 const edited=Buffer.concat([before,Buffer.from('\r\n[Внешняя правка]\r\nID=external\r\n')]);
 await fs.writeFile(file,before);
 checks=0;
 const preserve=createRegistrar({file,isClosed:async()=>{
  if(++checks===2)await fs.writeFile(file,edited);
  return true;
 }});
 await assert.rejects(preserve.preserveEntry({destination,entry,registrationId:'new-id'}),/изменился во время/);
 assert.deepEqual(await fs.readFile(file),edited);
 assert.equal((await backups()).length,2);
 assert.equal((await fs.readdir(path.dirname(file))).some(name=>name.endsWith('.tmp')),false);
});
