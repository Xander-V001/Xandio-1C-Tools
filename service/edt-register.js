import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {validateDirectory,getPlatforms} from './user-options.js';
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
 async function send(msg,t=10000){const r=await fetch(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...msg}),signal:AbortSignal.timeout(t)});const sid=r.headers.get('mcp-session-id');if(sid)headers['Mcp-Session-Id']=sid;if(!r.ok)throw Error('EDT MCP HTTP '+r.status);const text=await r.text();if(!text.trim())return null;const raw=text.trim().startsWith('{')?text:text.split(/\r?\n/).find(l=>l.startsWith('data:'))?.slice(5);if(!raw)throw Error('Некорректный ответ EDT MCP.');const response=JSON.parse(raw);if(response.error)throw Error('EDT MCP отклонил запрос.');return response.result;}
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
function validateName(s){if(typeof s!=='string'||!s.trim()||s.length>200||/[\r\n[\]\x00-\x1f]/.test(s))throw Error('Укажите корректное название базы.');return s.trim();}
export function createEdtRegistrar({status,call=edtCall,backup=backupLauncher,platforms=getPlatforms}){
 let busy=false;const jobs=new Map();
 async function start(input){
  if(busy)throw Error('Регистрация в EDT уже выполняется.');
  const project=input.project,destination=validateDirectory(input.destination),name=validateName(input.name);
  if(!['awards','salary50','salary55'].includes(project))throw Error('Неизвестный проект.');
  const access=input.access||'INFOBASE';
  if(!['INFOBASE','OS'].includes(access))throw Error('Некорректный тип авторизации.');
  if(input.user!==undefined&&(typeof input.user!=='string'||input.user.length>256||/[\x00-\x1f]/.test(input.user)))throw Error('Некорректное имя пользователя.');
  if(input.password!==undefined&&(typeof input.password!=='string'||input.password.length>1024||input.password.includes('\0')))throw Error('Некорректный пароль.');
  if(input.platform&&!(await platforms()).some(p=>p.version===input.platform))throw Error('Выбранная платформа не установлена.');
  const base=await fs.lstat(w.join(destination,'1Cv8.1CD')).catch(e=>{if(e.code==='ENOENT')throw Error('Файл 1Cv8.1CD не найден.');throw e});
  if(!base.isFile()||base.isSymbolicLink()||!base.size)throw Error('Файл базы отсутствует или пуст.');
  if(busy)throw Error('Регистрация в EDT уже выполняется.');
  busy=true;
  const id=randomUUID(),job={id,project,destination,name,state:'running',phase:'check',message:'Проверяем рабочую область и список приложений EDT…'};
  jobs.set(id,job);
  let secret=access==='INFOBASE'?(input.password||''):'';
  const user=access==='INFOBASE'?(input.user||'').trim():'';
  const setDefault=input.setDefault===true;
  void (async()=>{
   try{
    const before=await status(project);
    if(!before.ready||!before.project?.project)throw Error('Нужный проект EDT не готов. Сначала запустите и проверьте его.');
    const projectName=before.project.project;
    const existing=await call('get_applications',{projectName});
    if(existing.error||existing.data?.success!==true||!Array.isArray(existing.data.applications))throw Error('Не удалось получить список баз проекта.');
    if(existing.data.applications.some(a=>String(a.name).toLowerCase()===name.toLowerCase()))throw Error('В EDT уже есть приложение с таким названием. Существующую базу не изменяем.');
    job.backup=await backup();
    const recheck=await status(project);
    if(!recheck.ready||recheck.project?.project!==projectName)throw Error('Рабочая область EDT изменилась. Регистрация отменена.');
    job.phase='register';job.message='Регистрация существующей базы через EDT MCP…';
    const args={projectName,mode:'register',applicationKind:'infobase',infobaseFile:destination,infobaseName:name,setDefault,access};
    if(access==='INFOBASE'&&(user||secret)){args.user=user;args.password=secret;}
    let r;
    try{r=await call('create_infobase',args,155000);}
    catch{throw Error('Ответ регистрации EDT не получен. Не повторяйте автоматически: проверьте список приложений EDT.');}
    finally{delete args.password;secret='';}
    const data=r.data||{};
    if(typeof data.registrationId==='string')job.registrationId=data.registrationId;
    if(typeof data.applicationId==='string')job.applicationId=data.applicationId;
    if(r.error||data.boundToProject!==true||!job.applicationId){job.state='unverified';job.message='EDT не подтвердил привязку. Проверьте список приложений и возможную существующую регистрацию; повторный запуск не выполнялся.';return;}
    job.phase='verify';job.message='Проверяем идентификатор зарегистрированного приложения…';
    const check=await call('get_applications',{projectName});
    if(check.error||check.data?.success!==true||!check.data.applications?.some(a=>a.id===job.applicationId)){job.state='unverified';job.message='EDT вернул идентификатор, но повторная проверка не подтвердила его. Не повторяйте регистрацию вслепую.';return;}
    job.state='succeeded';job.phase='done';job.message='База привязана к проекту EDT. Успешный вход в 1С проверяется отдельно.';
   }catch(e){job.state='failed';job.message=job.phase==='register'||job.phase==='verify'?'Результат регистрации не подтверждён. Проверьте приложения EDT перед повтором.':e.message;}
   finally{secret='';job.finishedAt=new Date().toISOString();busy=false;}
  })();
  return {...job};
 }
 function get(id){const j=jobs.get(id);if(!j)throw Error('Операция не найдена.');return {...j};}
 function registrationIds(project,destination){const norm=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();return [...jobs.values()].filter(j=>j.state==='succeeded'&&j.project===project&&norm(j.destination)===norm(destination)&&j.applicationId).map(j=>j.applicationId);}
 return {start,get,registrationIds,isBusy:()=>busy};
}
