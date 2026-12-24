import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {validateDirectory,getPlatforms} from './user-options.js';
import {parse} from './launcher.js';
import {entriesAt,explicitDuplicate,infobaseType,inspectExisting,norm,readApplications,removeExisting,samePlan} from './edt-existing.js';
const w=path.win32;
export function decodeEdtResult(name,r){
 if(r?.structuredContent!==undefined)return {error:r.isError===true,data:r.structuredContent};
 const text=r?.content?.find(c=>c.type==='text')?.text;
 const resource=r?.content?.find(c=>c.type==='resource'&&typeof c.resource?.text==='string'&&c.resource.mimeType==='text/markdown')?.resource?.text;
 if(r?.isError===true)return {error:true,data:{success:false,error:String(text||resource||'EDT MCP сообщил об ошибке.').slice(0,8000)}};
 if(name==='get_job_status'&&typeof resource==='string')return {error:false,data:resource};
 try{return {error:false,data:JSON.parse(text)}}catch{if(name==='get_job_status'&&typeof text==='string')return {error:false,data:text};throw Error('EDT MCP не вернул структурированный результат.');}
}
export async function edtCall(name,args,timeout=10000,port=8768){
 const url='http://127.0.0.1:'+port+'/mcp',headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
 async function send(msg,t=10000){const r=await fetch(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...msg}),signal:AbortSignal.timeout(t)});const sid=r.headers.get('mcp-session-id');if(sid)headers['Mcp-Session-Id']=sid;if(!r.ok)throw Error('EDT MCP HTTP '+r.status);const text=await r.text();if(!text.trim())return null;const raw=text.trim().startsWith('{')?text:text.split(/\r?\n/).find(l=>l.startsWith('data:'))?.slice(5);if(!raw)throw Error('Некорректный ответ EDT MCP.');const response=JSON.parse(raw);if(response.error){const e=Error(String(response.error.message||'EDT MCP отклонил запрос.').slice(0,2000));e.code='EDT_RPC_ERROR';throw e;}return response.result;}
 try{const init=await send({id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'xandio-1c-tools',version:'0.5.0'}}});headers['MCP-Protocol-Version']=init.protocolVersion;await send({method:'notifications/initialized'});const r=await send({id:2,method:'tools/call',params:{name,arguments:args}},timeout);return decodeEdtResult(name,r);}
 finally{if(headers['Mcp-Session-Id'])await fetch(url,{method:'DELETE',headers,signal:AbortSignal.timeout(1000)}).catch(()=>{});}
}
async function backupLauncher(){
 const f=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i');
 const s=await fs.lstat(f);if(!s.isFile()||s.isSymbolicLink())throw Error('Не найден обычный файл списка баз.');
 const original=await fs.readFile(f);
 const backup=f+'.'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8)+'.bak';
 await fs.copyFile(f,backup,constants.COPYFILE_EXCL);
 if(!(await fs.readFile(backup)).equals(original)||!(await fs.readFile(f)).equals(original))throw Error('Список баз изменился при резервном копировании. Регистрация отменена.');
 return backup;
}
function registrationError(value,secret){let s=String(value||'EDT не подтвердил операцию.').slice(0,2000);if(secret)s=s.split(secret).join('[скрыто]');return s;}
function rootsDenied(s){return /outside Allowed roots or cannot be verified/i.test(s);}
function rejectRoots(job,hint){job.state='failed';job.phase='rejected';job.message='EDT MCP отклонил регистрацию: путь '+job.destination+' не входит в Allowed roots либо не может быть проверен. В EDT: Параметры → Сервер MCP → Общие → Allowed roots. '+hint;}
function validateName(s){if(typeof s!=='string'||!s.trim()||s.length>200||/[\r\n[\]\x00-\x1f]/.test(s))throw Error('Укажите корректное название базы.');return s.trim();}
async function launcherRecords(){return parse(await fs.readFile(path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i'))).records;}
export async function confirmRegistration(job,{status,call,readRecords=launcherRecords}){
 const s=await status(job.project);
 if(!s.ready||!s.project?.project||s.project.project!==job.projectName)throw Error('Нужный проект EDT не готов или изменился.');
 const records=(await readRecords()).filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&norm(m[1])===norm(job.destination);});
 if(records.length!==1||records[0].name!==job.name||!records[0].fields.ID)return null;
 const registrationId=records[0].fields.ID;
 // A trusted pair from create_infobase can have distinct handles. Without
 // that pair, keep requiring exact ID equality rather than matching by name.
 if((job.registrationId||job.applicationId||registrationId)!==registrationId)return null;
 const applicationId=job.applicationId||registrationId;
 const r=await call('get_applications',{projectName:job.projectName},20000);
 if(r.error||r.data?.success!==true||r.data.project!==job.projectName||r.data.inheritedFromProject||!Array.isArray(r.data.applications))throw Error('Не удалось подтвердить приложения именно выбранного проекта.');
 const matches=r.data.applications.filter(a=>a.id===applicationId&&a.type===infobaseType&&(job.reusedLauncherEntry||a.name===job.name));
 // Binding is independent of authentication and update readiness.
 if(matches.length!==1)return null;
 return {applicationId,registrationId};
}
export function createEdtRegistrar({status,call=edtCall,backup=backupLauncher,readRecords=launcherRecords,configure=async()=>({}),reuseExisting=false,launcher,checkOtherProjects,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,registrationTimeout=120000,recoveryWait=60000,recoveryInterval=5000}){
 let busy=false;const jobs=new Map(),replacements=new Map();
 async function preflight({project,destination},before=undefined){
  const current=before||await status(project);
  if(!current.ready||!current.project?.project)throw Error('Нужный проект EDT не готов. Сначала запустите и проверьте его.');
  return inspectExisting({destination,current,readRecords,call,checkOtherProjects});
 }
 async function verifyExisting(job){const proof=await confirmRegistration(job,{status,call,readRecords});if(!proof)return false;Object.assign(job,proof,{bindingConfirmed:true});return true;}
 async function finishBound(job,secret){
  job.bindingConfirmed=true;job.phase='access';job.message='Настраиваем и проверяем параметры доступа EDT…';
  try{
   const entry=replacements.get(job.id);
   if(entry){
    await launcher.preserveEntry({destination:job.destination,entry,registrationId:job.registrationId});
    replacements.delete(job.id);
   }
   const r=await configure(job,secret);job.credentialsVerified=r?.credentialsVerified;job.needsPassword=false;
   job.state='succeeded';job.phase='done';job.message='База «'+job.name+'» привязана к EDT. Параметры доступа сохранены. Успешный вход проверяется при обновлении.';return true;
  }catch(e){job.state='unverified';job.message=registrationError(e.message,secret)+backupHint(job);return false;}
 }
 function backupHint(job){return job.backup?' Резервная копия списка запуска: '+job.backup+'.':'';}
 async function restoreAfterRefusal(job,hint){
  try{
   const apps=await readApplications(call,job.projectName);
   if(apps.applications.some(a=>job.applicationId?a.id===job.applicationId:a.type===infobaseType&&a.name===job.name))
    throw Error('EDT всё ещё показывает новое приложение.');
   const entry=replacements.get(job.id);
   await launcher.restoreEntry({destination:job.destination,entry});
   replacements.delete(job.id);
   job.state='failed';job.phase='replacement-failed';job.message=hint+' Исходная запись «'+entry.name+'» восстановлена.'+backupHint(job);
  }catch(e){
   job.state='unverified';job.phase='replacement-blocked';job.message=hint+' Исходную запись не удалось безопасно восстановить: '+e.message+backupHint(job);
  }
 }
 async function recover(job,wait,secret=''){job.phase='verify';job.message='Ответ регистрации не получен. Проверяем привязку без повторной регистрации…';const end=now()+wait;do{let confirmed=false;try{confirmed=await verifyExisting(job);}catch{}if(confirmed)return finishBound(job,secret);if(now()>=end)break;await sleep(Math.min(recoveryInterval,end-now()));}while(now()<=end);job.state='unverified';job.message='EDT пока не подтвердил привязку. Продолжение проверит существующую регистрацию без повторного вызова.'+(job.registrationError?' Исходная ошибка: '+job.registrationError:'')+(replacements.has(job.id)?backupHint(job):'');return false;}
 async function resume(id,password=''){const job=jobs.get(id);if(!job)throw Error('Операция не найдена.');if(job.state==='succeeded')return get(id);if(busy||job.state==='running'||!['register','verify','access'].includes(job.phase)||!job.projectName)throw Error('Регистрация выполняется или не дошла до привязки EDT.');if(typeof password!=='string'||password.length>1024||password.includes('\0'))throw Error('Некорректный пароль.');if(job.needsPassword&&!password)throw Error('Введите пароль пользователя для проверки параметров доступа.');busy=true;try{await recover(job,0,job.access==='OS'?'':password);return get(id);}finally{password='';job.finishedAt=new Date(now()).toISOString();busy=false;}}
 async function start(input,prepared){
  if(busy)throw Error('Регистрация в EDT уже выполняется.');
  const project=input.project,destination=validateDirectory(input.destination);let name=validateName(input.name);
  if(!['awards','salary50','salary55'].includes(project))throw Error('Неизвестный проект.');
  const access=input.access||'INFOBASE';
  if(!['INFOBASE','OS'].includes(access))throw Error('Некорректный тип авторизации.');
  if(input.user!==undefined&&(typeof input.user!=='string'||input.user.length>256||/[\x00-\x1f]/.test(input.user)))throw Error('Некорректное имя пользователя.');
  if(input.password!==undefined&&(typeof input.password!=='string'||input.password.length>1024||input.password.includes('\0')))throw Error('Некорректный пароль.');
  const base=await fs.lstat(w.join(destination,'1Cv8.1CD')).catch(e=>{if(e.code==='ENOENT')throw Error('Файл 1Cv8.1CD не найден.');throw e});
  if(!base.isFile()||base.isSymbolicLink()||!base.size)throw Error('Файл базы отсутствует или пуст.');
  if(busy)throw Error('Регистрация в EDT уже выполняется.');
  busy=true;
  const id=randomUUID(),job={id,project,destination,name,state:'running',phase:'check',message:'Проверяем рабочую область и список приложений EDT…'};
  jobs.set(id,job);
  let secret=access==='INFOBASE'?(input.password||''):'';
  const user=access==='INFOBASE'?(input.user||'').trim():'';
  const setDefault=input.setDefault===true;Object.assign(job,{access,user,needsPassword:secret.length>0});
  void (async()=>{
   try{
    const before=await status(project);
     if(!before.ready||!before.project?.project)throw Error('Нужный проект EDT не готов. Сначала запустите и проверьте его.');
     const projectName=before.project.project;job.projectName=projectName;
     let plan;
     if(prepared){
      plan=await preflight({project,destination},before);
      if(!samePlan(plan,prepared))throw Error('Запись списка запуска изменилась после предварительной проверки. Список не изменён.');
      if(plan.entry){name=job.name=plan.entry.name;job.message='Найдена запись списка запуска «'+name+'».';}
      if(plan.kind==='reuse'){
       job.registrationId=plan.entry.fields.ID;job.applicationId=plan.applicationId;job.reusedLauncherEntry=true;
       await finishBound(job,secret);return;
      }
     }
     const existing=await call('get_applications',{projectName});
    if(existing.error||existing.data?.success!==true||!Array.isArray(existing.data.applications))throw Error('Не удалось получить список баз проекта.');
    const sameName=existing.data.applications.filter(a=>String(a.name).toLowerCase()===name.toLowerCase());
    if(sameName.length){if(!reuseExisting||sameName.length!==1||setDefault)throw Error('В EDT уже есть приложение с таким названием. Существующую базу не изменяем.');job.applicationId=sameName[0].id;if(!await verifyExisting(job))throw Error('Существующее приложение не соответствует точному пути и идентификатору. Не изменяем его.');await finishBound(job,secret);return;}
     if(plan?.kind!=='replace')job.backup=await backup();
    const recheck=await status(project);
     if(!recheck.ready||recheck.project?.project!==projectName)throw Error('Рабочая область EDT изменилась. Регистрация отменена.');
     if(plan?.kind==='replace'){
      job.phase='delete-preview';job.message='Проверяем замену записи «'+name+'» без удаления файлов базы…';
      await removeExisting({entry:plan.entry,destination,projectName,call,readRecords,backup,
       recheck:async()=>{
        const fresh=await status(project);
        if(fresh.project?.project!==projectName||!samePlan(await preflight({project,destination},fresh),plan))
         throw Error('Привязка или запись изменилась после предпросмотра. Удаление отменено.');
       },backupCreated:value=>{job.backup=value;},onConfirm:()=>{job.phase='delete-uncertain';}});
      replacements.set(id,plan.entry);
     }
     job.phase='register';job.message='Регистрация существующей базы через EDT MCP…';
    const args={projectName,mode:'register',applicationKind:'infobase',infobaseFile:destination,infobaseName:name,setDefault,access};
    if(access==='INFOBASE'&&(user||secret)){args.user=user;args.password=secret;}
    let r;
    let uncertain=false;
    try{r=await call('create_infobase',args,registrationTimeout);}
     catch(e){
      job.registrationError=registrationError(e.message,secret);
      if(e.code==='EDT_RPC_ERROR'&&(rootsDenied(job.registrationError)||explicitDuplicate(job.registrationError)))r={error:true,data:{error:job.registrationError}};
      else uncertain=true;
     }
    finally{delete args.password;}
    if(uncertain){await recover(job,recoveryWait,secret);return;}
    const data=r.data||{};
    if(typeof data.registrationId==='string')job.registrationId=data.registrationId;
    if(typeof data.applicationId==='string')job.applicationId=data.applicationId;
     if(r.error||data.boundToProject!==true||!job.applicationId){
      const hint=registrationError(data.error||data.message||data.status,secret);job.registrationError=hint;
      const delayed=/timed.out|timeout|deadline|таймаут|время ожидания/i.test(hint);
      const refusal=r.error||data.success===false;
      const unknown=data.mutationOutcomeUnknown||data.defaultWriteInProgress||data.rollbackCompleted===false||data.defaultRollback==='PENDING'||!!data.jobId||
       /^(?:running|pending|unknown|unverified)$/i.test(data.status||'')||/unverified|(?:outcome|result|state) (?:is )?unknown|исход не определ[её]н/i.test(hint);
      if(replacements.has(id)&&refusal&&!delayed&&!unknown){
       await restoreAfterRefusal(job,hint);return;
      }
      if(refusal&&!job.applicationId&&!job.registrationId&&!replacements.has(id)){
       if(explicitDuplicate(hint)){job.state='failed';job.phase='already-registered';job.message='EDT отказался дублировать запись списка запуска. Продолжите подготовку: запись будет проверена заново.';return;}
       if(rootsDenied(hint)){rejectRoots(job,hint);return;}
      }
      await recover(job,delayed?recoveryWait:0,secret);return;
     }
    job.phase='verify';job.message='Проверяем идентификатор зарегистрированного приложения…';
    const check=await call('get_applications',{projectName});
    if(check.error||check.data?.success!==true||!check.data.applications?.some(a=>a.id===job.applicationId)){await recover(job,0,secret);return;}
    await finishBound(job,secret);
    }catch(e){
     if(job.phase==='register'||job.phase==='verify'){await recover(job,0,secret);}
     else{job.state=job.phase==='delete-uncertain'?'unverified':'failed';job.message=registrationError(e.message,secret)+backupHint(job);}
    }
   finally{secret='';job.finishedAt=new Date().toISOString();busy=false;}
  })();
  return {...job};
 }
 function get(id){const j=jobs.get(id);if(!j)throw Error('Операция не найдена.');return {...j};}
 function registrationIds(project,destination){const norm=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();return [...jobs.values()].filter(j=>j.state==='succeeded'&&j.project===project&&norm(j.destination)===norm(destination)&&j.applicationId).map(j=>j.applicationId);}
 return {preflight,start,resume,get,registrationIds,resetStopped:()=>{for(const [id,j] of jobs)if(j.state!=='running'){jobs.delete(id);replacements.delete(id);}},isBusy:()=>busy};
}
