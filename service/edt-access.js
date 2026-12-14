import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {parse} from './launcher.js';

const w=path.win32;
const norm=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();
const validVersion=v=>/^8\.\d+\.\d+\.\d+$/.test(v);
const encode=s=>Buffer.from(String(s),'utf8').toString('base64url');
const decode=s=>Buffer.from(s||'','base64url').toString('utf8');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function properties(s){return Object.fromEntries(String(s).split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(l=>{const i=l.indexOf('=');if(i<1)throw Error('Некорректный ответ компонента EDT.');return [l.slice(0,i),l.slice(i+1)];}));}
async function smallRead(file){const st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size>8192)throw Error('Некорректный файл ответа EDT.');return properties(await fs.readFile(file,'ascii'));}
export function createNativeAccess({workspace,now=Date.now,pause=sleep,timeout=90000}){
 const dir=path.join(workspace,'.metadata','.plugins','org.xander.xandio.edt.access');
 async function ready(){
  try{const r=await smallRead(path.join(dir,'ready.properties'));const age=now()-Number(r.time);if(r.protocol==='1'&&uuid.test(r.instance||'')&&Number.isFinite(age)&&age>=-5000&&age<35000&&norm(decode(r.workspace))===norm(workspace))return r;}catch{}
  throw Error('Компонент Xandio EDT Access не отвечает. После его установки перезапустите EDT выбранной рабочей области.');
 }
 async function request(op,target,version=''){
  if(!['set','read'].includes(op)||!uuid.test(target.registrationId||'')||!w.isAbsolute(target.destination)||!target.projectName||!target.name||(op==='set'&&!validVersion(version)))throw Error('Некорректная цель настройки платформы EDT.');
  const r=await ready(),id=randomUUID(),end=now()+timeout;
  const req=path.join(dir,'req-'+id+'.properties'),tmp=req+'.tmp',res=path.join(dir,'res-'+id+'.properties');
  const data={id,instance:r.instance,operation:op,expires:String(end),project:encode(target.projectName),registrationId:target.registrationId.toLowerCase(),destination:encode(target.destination),name:encode(target.name),version};
  try{
   await fs.writeFile(tmp,Object.entries(data).map(([k,v])=>k+'='+v).join('\n')+'\n',{flag:'wx',encoding:'ascii'});
   await fs.rename(tmp,req);
   do{
    let result=null;
    try{result=await smallRead(res);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(result){
     if(result.id!==id||result.instance!==r.instance)throw Error('Ответ относится к другой операции EDT.');
     if(result.ok!=='true')throw Error('EDT: '+decode(result.error).slice(0,1000));
     if(result.registrationId!==data.registrationId)throw Error('EDT вернул идентификатор другой базы.');
     return {platform:result.platform||'',launcherVersion:result.launcherVersion||'',backup:decode(result.backup)};
    }
    if(now()>=end)break;await pause(Math.min(500,end-now()));
   }while(now()<=end);
   throw Error('Не получено подтверждение настройки платформы EDT. При продолжении сначала проверяется существующая привязка; повторной регистрации не будет.');
  }finally{await fs.unlink(tmp).catch(()=>{});await fs.unlink(req).catch(()=>{});await fs.unlink(res).catch(()=>{});}
 }
 return {ready,request};
}
async function readLauncher(){
 const f=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i');
 return parse(await fs.readFile(f)).records;
}
export async function confirmLauncherRegistration(target,{readRecords=readLauncher}={}){
 const entries=(await readRecords()).filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&norm(m[1])===norm(target.destination);});
 if(entries.length!==1||entries[0].name!==target.name||entries[0].fields.ID!==target.registrationId)throw Error('Не подтверждена точная запись базы в списке запуска 1С.');
 const v=entries[0].fields.Version||'';
 return {id:target.registrationId,version:v,folder:entries[0].fields.Folder,message:target.platform&&v!==target.platform?'Запись списка запуска найдена; версия списка не совпадает с выбранной (платформа EDT проверяется отдельно).':'Запись базы в списке запуска подтверждена. Группа не изменялась.'};
}
export function createAccessConfigurator({workspace,call,native=createNativeAccess({workspace}),readRecords=readLauncher}){
 async function preflight(project,version){if(version){if(!validVersion(version))throw Error('Некорректная версия платформы.');await native.ready();}}
 async function configure(job,password){
  const target={projectName:job.projectName,registrationId:job.registrationId||job.applicationId,destination:job.destination,name:job.name};
  await confirmLauncherRegistration(target,{readRecords});
  const args={projectName:job.projectName,applicationId:job.applicationId,access:job.access,user:job.access==='OS'?'':job.user||'',password:job.access==='OS'?'':password||''};
  let r;
  try{r=await call('set_infobase_credentials',args,40000);}finally{delete args.password;}
  const a=r.data||{},osAccess=job.access==='OS';
  if(r.error||a.success!==true||a.project!==job.projectName||a.applicationId!==job.applicationId||a.access!==job.access||(!osAccess&&(a.user!==args.user||a.verification!=='verified'||a.passwordMatched!==true))||(osAccess&&!['verified','not_verifiable'].includes(a.verification)))throw Error('EDT не подтвердил сохранение параметров доступа к выбранной базе. Проверьте пользователя и пароль.');
  let platformResult=null;
  if(job.platform){
   const current=await native.request('read',target);
   platformResult=current.platform===job.platform&&current.launcherVersion===job.platform?current:await native.request('set',target,job.platform);
   if(platformResult.platform!==job.platform||platformResult.launcherVersion!==job.platform)throw Error('EDT не подтвердил выбранную версию платформы '+job.platform+'.');
  }
  return {credentialsVerified:a.verification==='verified',platform:platformResult?.platform||'',backup:platformResult?.backup||null};
 }
 async function checkPlatform(target){
  if(!target.platform)return;
  const r=await native.request('read',target);
  if(r.platform!==target.platform)throw Error('Версия платформы доступа EDT изменилась: ожидалась '+target.platform+', получена '+(r.platform||'автоматическая')+'. Обновление не запущено.');
 }
 return {preflight,configure,checkPlatform,confirmLauncher:target=>confirmLauncherRegistration(target,{readRecords})};
}
