import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
const run=promisify(execFile),w=path.win32;
const group='ПРЕДЛОЖЕНИЯ и НЕСООТВЕТСТВИЯ',folder='/'+group;
const bom=Buffer.from([239,187,191]);
const normalize=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();
export function parse(bytes){
 const prefix=bytes.subarray(0,3).equals(bom)?bom:Buffer.alloc(0);
 let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(prefix.length));}catch{throw Error('Неожиданная кодировка ibases.v8i: требуется корректный UTF-8.');}
 if(text.includes('\0')||text.startsWith('\ufeff'))throw Error('Некорректная кодировка ibases.v8i.');
 if(/(?<!\r)\n|\r(?!\n)/.test(text))throw Error('Неожиданный формат строк ibases.v8i.');
 const records=[];
 const sections=text.split(/(?=^\[)/m);
 for(const sec of sections){
  if(!sec.trim())continue;
  const lines=sec.split('\r\n'),h=/^\[([^\]\r\n]+)\]$/.exec(lines.shift());
  if(!h)throw Error('Неизвестный формат секции ibases.v8i.');
  const fields={};for(const l of lines){if(!l.trim())continue;const i=l.indexOf('=');if(i<1)throw Error('Некорректная строка ibases.v8i.');const k=l.slice(0,i);if(Object.hasOwn(fields,k))throw Error('Повторяющийся параметр ibases.v8i.');fields[k]=l.slice(i+1);}
  records.push({name:h[1],fields});
 }
 return {text,records,prefix};
}
function maxOrder(records,key){
 let max=0;for(const {fields} of records){if(fields[key]===undefined)continue;const v=Number(fields[key]);if(!Number.isFinite(v))throw Error('Неизвестный формат '+key);if(v>max)max=v;}return max;
}
export function planRegistration(bytes,{name,destination,platform,arrange=false,registrationId,applicationId}){
 if(typeof name!=='string'||!name.trim()||name.length>200||/[\r\n[\]\x00-\x1f]/.test(name))throw Error('Укажите корректное название базы (до 200 символов).');
 name=name.trim();
 if(platform!==undefined&&platform!==''&&(typeof platform!=='string'||!/^8\.\d+\.\d+\.\d+$/.test(platform)))throw Error('Некорректная версия платформы.');
 if(typeof destination!=='string'||!w.isAbsolute(destination)||/["\r\n\x00]/.test(destination)||/^\\\\[?.]\\/.test(destination))throw Error('Укажите абсолютный путь к локальной базе.');
 destination=w.normalize(destination);
 const {text,records,prefix}=parse(bytes);
 const groups=records.filter(r=>r.name===group&&r.fields.Folder==='/'&&!r.fields.Connect);
 if(groups.length!==1)throw Error('Не найдена единственная существующая группа '+group+'. Список не изменён.');
 const existing=records.filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&normalize(m[1])===normalize(destination)});
 if(existing.length){
  if(arrange){
   if(existing.length!==1||existing[0].name!==name||![registrationId,applicationId].filter(Boolean).includes(existing[0].fields.ID))throw Error('Запись списка запуска не подтверждена идентификатором EDT. Существующую запись не меняем.');
   const old=existing[0],id=old.fields.ID;
   if(old.fields.Folder===folder&&(!platform||old.fields.Version===platform))return {already:true,name,destination,id,folder};
   if(records.some(r=>r!==old&&r.fields.Folder===folder&&r.name.toLowerCase()===name.toLowerCase()))throw Error('В группе уже есть запись с таким названием.');
   const sections=text.split(/(?=^\[)/m),index=records.indexOf(old);
   if(sections.length!==records.length||index<0)throw Error('Не удалось однозначно определить секцию списка.');
   const sec=sections[index],lines=sec.split('\r\n'),trailing=[];
   while(lines.length&&lines.at(-1)==='')trailing.unshift(lines.pop());
   function set(k,v){const n=lines.findIndex(l=>l.startsWith(k+'='));if(n<0)lines.push(k+'='+v);else lines[n]=k+'='+v;}
   set('Folder',folder);
   if(old.fields.Folder!==folder)set('OrderInTree',String(maxOrder(records.filter(r=>r.fields.Folder===folder),'OrderInTree')+256));
   if(platform)set('Version',platform);
   sections[index]=[...lines,...trailing].join('\r\n');
   const next=Buffer.concat([prefix,Buffer.from(sections.join(''),'utf8')]),check=parse(next);
   if(check.records.length!==records.length||check.records[index].fields.ID!==id||check.records[index].fields.Folder!==folder)throw Error('Не удалось проверить перенос записи.');
   return {already:false,name,destination,id,folder,next};
  }
  if(existing.length===1&&existing[0].fields.Folder===folder&&existing[0].name===name)return {already:true,name,destination,id:existing[0].fields.ID,folder};
  throw Error('Этот путь уже зарегистрирован в списке запуска. Существующую запись не меняем.');
 }
 if(records.some(r=>r.fields.Folder===folder&&r.name.toLowerCase()===name.toLowerCase()))throw Error('В группе уже есть запись с таким названием.');
 const candidate=arrange&&typeof registrationId==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(registrationId)?registrationId:null;
 if(candidate&&records.some(r=>r.fields.ID===candidate))throw Error('Идентификатор регистрации EDT уже используется другой записью.');
 const id=candidate||randomUUID(),orderList=maxOrder(records,'OrderInList')+256,orderTree=maxOrder(records.filter(r=>r.fields.Folder===folder),'OrderInTree')+256;
 const lines=['['+name+']','Connect=File="'+destination+'";','ID='+id,'OrderInList='+orderList,'Folder='+folder,'OrderInTree='+orderTree,'External=0','ClientConnectionSpeed=Normal','App=Auto','WA=1',...(platform?['Version='+platform]:[]),''];
 const tail=(text.endsWith('\r\n')?'\r\n':'\r\n\r\n')+lines.join('\r\n');
 const next=Buffer.concat([bytes,Buffer.from(tail,'utf8')]);
 const verified=parse(next);
 if(verified.records.length!==records.length+1||verified.records.at(-1).fields.ID!==id)throw Error('Проверка новой записи не пройдена.');
 return {already:false,name,destination,id,folder,next};
}
async function launcherClosed(){
 const cmd="@(Get-CimInstance Win32_Process -Filter \"Name='1cv8s.exe' OR Name='1cestart.exe' OR Name='1cv8c.exe'\" | Where-Object {$_.Name -ne '1cv8c.exe'}).Count";
 const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{timeout:6000,windowsHide:true});
 if(!/^\d+$/.test(stdout.trim()))throw Error('Не удалось проверить окно запуска 1С.');
 return Number(stdout.trim())===0;
}
export function createRegistrar({file=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i'),isClosed=launcherClosed}={}){
 let busy=false;
 async function register(input){
  if(busy)throw Error('Регистрация уже выполняется.');
  busy=true;
  let temp=null,backup=null;
  try{
   if(typeof input.destination!=='string'||!w.isAbsolute(input.destination))throw Error('Укажите абсолютный путь к базе.');
   const base=await fs.lstat(w.join(input.destination,'1Cv8.1CD')).catch(e=>{if(e.code==='ENOENT')throw Error('Файл 1Cv8.1CD не найден.');throw e});
   if(!base.isFile()||base.isSymbolicLink()||!base.size)throw Error('Файл базы отсутствует или пуст.');
   const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Список баз должен быть обычным файлом.');
   const original=await fs.readFile(file),plan=planRegistration(original,input);
   if(plan.already)return {...plan,message:'База уже зарегистрирована. Список не изменён.'};
   if(!await isClosed())throw Error('Закройте окно запуска 1С (не сами базы и не EDT), затем повторите регистрацию.');
   const stamp=new Date().toISOString().replace(/[:.]/g,'-'),suffix=stamp+'-'+randomUUID().slice(0,8);
   backup=file+'.'+suffix+'.bak';temp=file+'.'+suffix+'.tmp';
   // Every replacement gets its own byte-identical backup; never overwrite a backup.
   await fs.copyFile(file,backup,constants.COPYFILE_EXCL);
   if(!(await fs.readFile(backup)).equals(original))throw Error('Список изменился при создании резервной копии. Замена отменена.');
   const handle=await fs.open(temp,'wx');
   try{await handle.writeFile(plan.next);await handle.sync();}finally{await handle.close()}
   if(!await isClosed())throw Error('Окно запуска 1С снова открыто. Замена отменена.');
   if(!(await fs.readFile(file)).equals(original))throw Error('Список баз изменился во время подготовки. Замена отменена.');
   await fs.rename(temp,file);temp=null;
   if(!(await fs.readFile(file)).equals(plan.next))throw Error('Не удалось подтвердить содержимое после записи; резервная копия сохранена.');
   return {already:false,name:plan.name,destination:plan.destination,id:plan.id,folder:plan.folder,backup,message:'База зарегистрирована. Резервная копия сохранена рядом со списком.'};
  }catch(e){if(backup&&await fs.stat(backup).then(()=>true,()=>false))throw Error(e.message+' Резервная копия: '+backup);throw e;}
  finally{if(temp)await fs.unlink(temp).catch(()=>{});busy=false;}
 }
 return {register,isBusy:()=>busy};
}

// A manual launcher operation can arrange an existing record only after EDT proves
// its exact ID, name and project. Never trust a client-supplied registration ID.
export async function registerFromPanel(input,{registrar,status,call,readList=()=>fs.readFile(path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i'))}){
 const {name,destination,platform,project}=input;
 if(typeof destination!=='string'||!w.isAbsolute(destination))throw Error('Укажите абсолютный путь к локальной базе.');
 const safe={name,destination,platform};
 const {records}=parse(await readList());
 const existing=records.filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&normalize(m[1])===normalize(destination)});
 if(!existing.length)return registrar.register(safe);
 if(existing.length!==1||existing[0].name!==String(name||'').trim())throw Error('Существующая запись не соответствует выбранной базе. Список не изменён.');
 if(existing[0].fields.Folder===folder&&(!platform||existing[0].fields.Version===platform))return registrar.register(safe);
 const s=await status(project);
 if(!s.ready||s.project?.id!==project||!s.project?.project)throw Error('Для переноса существующей записи сначала проверьте нужный проект EDT.');
 const r=await call('get_applications',{projectName:s.project.project});
 const id=existing[0].fields.ID;
 if(r.error||r.data?.success!==true||r.data.project!==s.project.project||r.data.inheritedFromProject||!Array.isArray(r.data.applications)||r.data.applications.filter(a=>a.id===id&&a.name===existing[0].name&&a.type==='com.e1c.g5.dt.applications.type.infobase').length!==1)throw Error('EDT не подтвердил идентификатор существующей записи. Список не изменён.');
 return registrar.register({...safe,arrange:true,applicationId:id});
}
