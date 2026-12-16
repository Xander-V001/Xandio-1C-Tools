import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {edtCall} from './edt-register.js';
import {validateDirectory} from './user-options.js';
import {parse} from './launcher.js';
const w=path.win32,type='com.e1c.g5.dt.applications.type.infobase';
const norm=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();
export async function launcherIds(destination,file=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i')){
 const {records}=parse(await fs.readFile(file));
 return [...new Set(records.filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&norm(m[1])===norm(destination)&&r.fields.ID;}).map(r=>r.fields.ID))];
}
export function decodeJob(raw){
 if(raw&&typeof raw==='object'&&typeof raw.jobId==='string'&&typeof raw.status==='string')return raw;
 if(typeof raw!=='string')throw Error('Неизвестный формат состояния EDT.');
 const fields={};
 for(const l of raw.split(/\r?\n/)){
  const m=/^\|\s*(jobId|owningTool|status|elapsed|startedAt|completedAt)\s*\|\s*([^|]+?)\s*\|\s*$/.exec(l);
  if(m)fields[m[1]]=m[2].trim().replace(/^\x60|\x60$/g,'');
 }
 if(!fields.jobId||!fields.owningTool||!fields.status)throw Error('Не удалось разобрать состояние фоновой задачи EDT.');
 const result=/^## Result\s*\r?\n\s*\x60\x60\x60json\s*\r?\n([\s\S]*?)\r?\n\x60\x60\x60/m.exec(raw);
 if(result)fields.result=JSON.parse(result[1]);
 else {const section=raw.split(/^## Result\s*$/m)[1]?.split(/^## /m)[0]?.trim();if(section?.startsWith('{')){fields.result=JSON.parse(section);}}
 for(const [key,heading] of [['progress','Progress'],['error','Error']]){
  const body=raw.split(new RegExp('^## '+heading+'\\s*$','m'))[1]?.split(/^## /m)[0]?.trim();
  if(body)fields[key]=body.slice(0,8000);
 }
 return fields;
}
export function createUpdateManager({status,call=edtCall,findIds=launcherIds,registrationIds=()=>[],storageLatest=()=>null,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,maxWait=60*60*1000}){
 const jobs=new Map(),previews=new Map();let active=null;
 const valid=['awards','salary50','salary55'];
 function record(j,phase,message){if(j.phase!==phase||j.message!==message){j.phase=phase;j.message=message;j.log.push({at:new Date(now()).toISOString(),phase,message});if(j.log.length>120)j.log.shift();}}
 function get(id){const j=jobs.get(id);if(!j)throw Error('Операция обновления не найдена.');return structuredClone(j);}
 function latest(project){const j=[...jobs.values()].reverse().find(x=>x.projectId===project);return j?get(j.id):null;}
 function finish(j,state,message){j.state=state;record(j,state,message);j.finishedAt=new Date(now()).toISOString();if(state!=='uncertain'&&active===j.id)active=null;}
 async function resolve(input){
  if(!valid.includes(input.project))throw Error('Неизвестный проект.');
  const destination=validateDirectory(input.destination);
  const base=await fs.lstat(w.join(destination,'1Cv8.1CD')).catch(e=>{if(e.code==='ENOENT')throw Error('В выбранной папке нет 1Cv8.1CD.');throw e});
  if(!base.isFile()||base.isSymbolicLink()||!base.size)throw Error('Не найден обычный непустой файл базы.');
  const s=await status(input.project);
  if(!s.ready||!s.project?.project)throw Error('Выбранный проект EDT не готов.');
  const storage=storageLatest(input.project);
  if(storage&&['running','uncertain'].includes(storage.state))throw Error('Сначала завершите получение из хранилища и проверьте его результат.');
  const projectName=s.project.project,r=await call('get_applications',{projectName});
  if(r.error||r.data?.success!==true||r.data.project!==projectName||r.data.inheritedFromProject||!Array.isArray(r.data.applications))throw Error('Не удалось подтвердить приложения именно выбранного проекта.');
  const ids=new Set([...(await findIds(destination)),...registrationIds(input.project,destination)]);
  const found=r.data.applications.filter(a=>a.type===type&&ids.has(a.id));
  if(found.length!==1)throw Error('Не удалось однозначно связать локальную папку с приложением EDT. Сначала зарегистрируйте эту базу в EDT.');
  const a=found[0];return {projectId:input.project,projectName,destination,applicationId:a.id,applicationName:a.name,stateBefore:a.updateState};
 }
 function args(t,fullUpdate,confirm){return {projectName:t.projectName,applicationId:t.applicationId,fullUpdate,confirm,externalInfobaseChanges:'override',terminateRunningClients:false,checkInfobaseSessions:true,ignoreBranchBinding:false,waitSeconds:0};}
 function match(a,t){return a?.project===t.projectName&&a.applicationId===t.applicationId&&a.applicationName===t.applicationName;}
 async function checkPreview(t,fullUpdate){const r=await call('update_database',args(t,fullUpdate,false),15000),a=r.data;if(r.error||a?.success!==true||a.action!=='preview'||a.confirmationRequired!==true||!match(a,t)||a.updateType!==(fullUpdate?'FULL':'INCREMENTAL'))throw Error('EDT не подтвердил предварительную проверку выбранной базы: '+String(a?.error||a?.message||'неизвестный ответ').slice(0,1000));return a;}
 async function preview(input){
  if(active&&jobs.get(active)?.state==='running')throw Error('Уже выполняется обновление.');
  const target=await resolve(input),fullUpdate=input.fullUpdate===true,p=await checkPreview(target,fullUpdate);
  for(const [k,v] of previews)if(now()-v.at>300000)previews.delete(k);
  const id=randomUUID(),value={id,target,fullUpdate,stateBefore:p.stateBefore,updateType:p.updateType,at:now()};previews.set(id,value);return structuredClone(value);
 }
 async function start(id){
  if(active&&jobs.get(active)?.state==='running')throw Error('Уже выполняется обновление.');
  if(active){finish(jobs.get(active),'failed','Предыдущая операция оставлена; запущено новое обновление.');active=null;}
  const p=previews.get(id);if(!p||now()-p.at>300000)throw Error('Предварительная проверка устарела. Проверьте базу заново.');previews.delete(id);
  const j={id:randomUUID(),projectId:p.target.projectId,target:p.target,fullUpdate:p.fullUpdate,state:'running',phase:'',message:'',log:[]};jobs.set(j.id,j);active=j.id;record(j,'check','Повторно проверяем проект, приложение и предварительный результат…');
  void(async()=>{try{
   const t=await resolve({project:j.projectId,destination:j.target.destination});
   if(!match({project:t.projectName,applicationId:t.applicationId,applicationName:t.applicationName},j.target))throw Error('Приложение EDT изменилось. Обновление отменено.');
   const fresh=await checkPreview(t,j.fullUpdate);j.stateBefore=fresh.stateBefore;if(fresh.stateBefore==='BEING_UPDATED')throw Error('База уже обновляется.');
   record(j,'submit','Запуск обновления выбранной информационной базы…');
   let r;try{r=await call('update_database',args(t,j.fullUpdate,true),20000);}catch{finish(j,'uncertain','Не получен ответ запуска обновления. Не повторяйте операцию до проверки EDT.');return;}
   if(typeof r.data?.jobId==='string'&&r.data.jobId){j.edtJobId=r.data.jobId;await monitor(j);return;}
   finishResult(j,r.data,r.error);
  }catch(e){finish(j,j.phase==='submit'?'uncertain':'failed',e.message);}})();
  return get(j.id);
 }
 function finishResult(j,a,error){
  if(!error&&a?.success===true&&a.action==='updated'&&match(a,j.target)&&a.stateAfter==='UPDATED'){j.stateAfter=a.stateAfter;finish(j,'succeeded','Конфигурация базы обновлена. EDT подтвердил состояние UPDATED.');}
  else if(error||a?.success===false)finish(j,'failed','EDT сообщил об ошибке обновления: '+String(a?.error||a?.message||'неизвестная ошибка').slice(0,2000));
  else finish(j,'uncertain','EDT не подтвердил состояние UPDATED для выбранного приложения. Проверьте результат.');
 }
 async function monitor(j){
  const end=now()+maxWait;let errors=0;
  while(now()<end){try{
   const r=await call('get_job_status',{jobId:j.edtJobId,waitSeconds:0},12000);if(r.error)throw Error(String(r.data?.error||r.data?.message||'EDT не вернул статус фоновой задачи.').slice(0,2000));
   const p=decodeJob(r.data);if(p.jobId!==j.edtJobId||p.owningTool!=='update_database')throw Error('Ответ относится к другой задаче.');
   j.edtState=p.status;if(p.progress)j.progress=typeof p.progress==='string'?p.progress:JSON.stringify(p.progress);
   if(p.status==='done'){let result=p.result;if(typeof result==='string'){try{result=JSON.parse(result)}catch{}}finishResult(j,result,false);return;}
   if(p.status==='failed'||p.status==='cancelled'){finish(j,'failed','Обновление '+(p.status==='cancelled'?'отменено':'завершилось ошибкой')+': '+String(p.error||p.result?.error||'см. журнал EDT').slice(0,2000));return;}
   if(p.status!=='running')throw Error('Неизвестное состояние фоновой задачи.');
   errors=0;record(j,'poll','EDT выполняет обновление базы…');
  }catch(e){if(++errors>=3){finish(j,'uncertain','Не удалось получить состояние задачи: '+e.message);return;}record(j,'poll','Временная ошибка чтения статуса; повторяем только проверку.');}
   await sleep(2500);
  }finish(j,'uncertain','Истекло ожидание. Обновление может продолжаться в EDT.');
 }
 async function resume(id){const j=jobs.get(id);if(!j||j.state!=='uncertain'||!j.edtJobId||active!==id)throw Error('Нет подтверждённого идентификатора фоновой задачи.');j.state='running';delete j.finishedAt;void monitor(j);return get(id);}
 return {preview,start,get,latest,resume,resetStopped:()=>{for(const [id,j] of jobs)if(j.state!=='running')jobs.delete(id);if(active&&!jobs.has(active))active=null;previews.clear();},hasPreview:id=>previews.has(id),isBusy:()=>!!active&&jobs.get(active)?.state==='running'};
}
