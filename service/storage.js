import {randomUUID} from 'node:crypto';
const ids=['awards','salary50','salary55'];
export async function storageCall(name,args={},timeout=15000,port=8769){
 const url='http://127.0.0.1:'+port+'/mcp',headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
 async function send(msg,t=10000){const r=await fetch(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...msg}),signal:AbortSignal.timeout(t)});const sid=r.headers.get('mcp-session-id');if(sid)headers['Mcp-Session-Id']=sid;if(!r.ok)throw Error('StorageBridge HTTP '+r.status);const text=await r.text();if(!text.trim())return null;const raw=text.trim().startsWith('{')?text:text.split(/\r?\n/).find(l=>l.startsWith('data:'))?.slice(5);if(!raw)throw Error('Неизвестный ответ StorageBridge.');const o=JSON.parse(raw);if(o.error)throw Error('StorageBridge отклонил запрос.');return o.result;}
 try{const init=await send({id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'xandio-1c-tools',version:'0.6.0'}}});headers['MCP-Protocol-Version']=init.protocolVersion;await send({method:'notifications/initialized'});const r=await send({id:2,method:'tools/call',params:{name,arguments:args}},timeout);if(r?.isError)throw Error('StorageBridge: '+String(r.content?.find(c=>c.type==='text')?.text||'ошибка').slice(0,2000));if(r?.structuredContent!==undefined)return r.structuredContent;return JSON.parse(r.content.find(c=>c.type==='text').text);}
 finally{if(headers['Mcp-Session-Id'])await fetch(url,{method:'DELETE',headers,signal:AbortSignal.timeout(1000)}).catch(()=>{});}
}
function summary(s,project){
 if(!s||s.project!==project||typeof s.branch!=='string')throw Error('StorageBridge не подтвердил выбранный проект.');
 if(!s.repository)throw Object.assign(Error('Хранилище для проекта не настроено.'),{code:'STORAGE_CONFIGURATION'});
 return {project,branch:s.branch,observedRevision:s.observedRevision??null,reviewedRevision:s.reviewedRevision??null,pendingCount:s.pendingCount??null};
}
export function createStorageManager({status,call=storageCall,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,maxWait=30*60*1000,verifyWait=5*60*1000,gitClean}){
 const jobs=new Map();let active=null;
 async function context(id){
  if(!ids.includes(id))throw Error('Неизвестный проект.');
  const s=await status(id);
  if(!s.ready||!s.project?.project)throw Error('Нужный проект EDT не готов.');
  const names=await call('list_projects');
  if(!Array.isArray(names)||!names.includes(s.project.project))throw Error('StorageBridge не видит нужный проект.');
  return s.project.project;
 }
 async function inspect(id){const project=await context(id);return summary(await call('get_storage_status',{project}),project);}
 function record(j,phase,message){if(j.phase!==phase||j.message!==message){j.phase=phase;j.message=message;j.log.push({at:new Date(now()).toISOString(),phase,message});if(j.log.length>150)j.log.shift();}}
 function get(id){const j=jobs.get(id);if(!j)throw Error('Операция не найдена.');return structuredClone(j);}
 function latest(project){return [...jobs.values()].reverse().find(j=>j.projectId===project)?get([...jobs.values()].reverse().find(j=>j.projectId===project).id):null;}
 function finish(j,state,phase,message){j.state=state;record(j,phase,message);j.finishedAt=new Date(now()).toISOString();if(state!=='uncertain'&&active===j.id)active=null;}
 async function commitIfDirty(j){
  if(!gitClean)return false;
  const s=await status(j.projectId);
  if(!s.ready||s.project?.project!==j.before.project||!s.project.directory)throw Error('Рабочая область EDT изменилась перед коммитом.');
  const fresh=await inspect(j.projectId);
  if(fresh.branch!==j.before.branch)throw Error('Ветка изменилась перед коммитом.');
  record(j,'git','Проверяем Git и сохраняем незакоммиченные изменения…');
  const g=await gitClean(s.project.directory,j.before.branch);
  if(g.committed){(j.commits??=[]).push(g);record(j,'git','Создан локальный коммит '+g.head+'; файлов: '+g.files+'.');}
  else record(j,'git','Рабочее дерево Git чистое.');
  return g.committed;
 }
 async function submit(j){
  record(j,'submit','Запуск штатного получения из хранилища…');
  let op;
  try{op=await call('receive_changes',{project:j.before.project},25000);}
  catch(e){finish(j,'uncertain','submit','Запуск не подтверждён: '+e.message+' Не повторяйте получение до проверки EDT.');return null;}
  if(!op||typeof op.operationId!=='string'||!op.operationId||op.project!==j.before.project||op.action!=='receive'){finish(j,'uncertain','submit','StorageBridge не подтвердил идентификатор операции. Не повторяйте получение вслепую.');return null;}
  j.operationId=op.operationId;
  return op;
 }

 async function start(projectId){
  if(!ids.includes(projectId))throw Error('Неизвестный проект.');
  if(active&&jobs.get(active)?.state==='running')throw Error('Операция получения уже выполняется.');
  if(active){finish(jobs.get(active),'failed','superseded','Предыдущая операция оставлена; запущено новое получение.');active=null;}
  const j={id:randomUUID(),projectId,state:'running',phase:'',message:'',log:[]};jobs.set(j.id,j);active=j.id;
  record(j,'check','Проверяем EDT и состояние хранилища…');
  void (async()=>{
   try{
    const before=await inspect(projectId);j.before=before;
    if(await context(projectId)!==before.project)throw Error('Рабочая область изменилась.');
    await commitIfDirty(j);
    const op=await submit(j);
    if(op)await monitor(j,op);

   }catch(e){finish(j,'failed','check',e.message);}
  })();
  return get(j.id);
 }
 async function monitor(j,op){
  const end=now()+maxWait;let errors=0;
  while(true){
   if(op.operationId!==j.operationId||op.project!==j.before.project||op.action!=='receive'){finish(j,'uncertain','poll','Получен ответ другой операции.');return;}
   j.bridgeState=op.state;
   record(j,String(op.phase||op.state),String(op.detail||op.state));
   if(op.state==='failed'){
    if(gitClean&&!j.retried&&op.requiresManualRecovery!==true&&String(op.detail||'').includes('В проекте EDT есть незакоммиченные изменения Git. Сначала выполните коммит всех изменений')){
     j.retried=true; (j.previousOperationIds??=[]).push(j.operationId);
     try{if(await commitIfDirty(j)){const next=await submit(j);if(!next)return;op=next;continue;}}
     catch(e){finish(j,'failed','git',e.message);return;}
    }
    finish(j,'failed','failed',String(op.detail||'Получение завершилось ошибкой.'));return;
   }

   if(op.state==='uncertain'||op.requiresManualRecovery===true){finish(j,'uncertain','uncertain',String(op.detail||'StorageBridge требует ручной проверки.'));return;}
   if(op.state==='completed'){
    if(op.completed!==true){finish(j,'uncertain','verify','Состояние completed не подтверждено флагом завершения.');return;}
    j.receiveCompleted=true;
    await verifyCompleted(j);
    return;
   }
   if(!['queued','running'].includes(op.state)){finish(j,'uncertain','poll','Неизвестное состояние StorageBridge.');return;}
   if(now()>=end){finish(j,'uncertain','poll','Истекло ожидание. Операция может продолжаться в EDT.');return;}
   await sleep(2500);
   try{op=await call('get_operation_status',{operationId:j.operationId});errors=0;}
   catch(e){if(e.message.includes('Неизвестный идентификатор операции')){finish(j,'failed','poll',e.message);return;}if(++errors>=3){finish(j,'uncertain','poll','Не удалось получить состояние операции три раза: '+e.message);return;}record(j,'poll','Временная ошибка проверки. Повторяем только чтение статуса.');}
  }
 }
 async function verifyCompleted(j){
  const end=now()+verifyWait;let last='EDT ещё обрабатывает полученные изменения.';
  do{
   try{
    const after=await inspect(j.projectId);j.after=after;
    if(after.project!==j.before.project||after.branch!==j.before.branch||(Number.isSafeInteger(j.before.reviewedRevision)&&Number.isSafeInteger(after.reviewedRevision)&&after.reviewedRevision<j.before.reviewedRevision)){
     finish(j,'uncertain','verify','Получение завершилось, но проект, ветка или ревизия изменились.');return;
    }
    if(Number.isSafeInteger(after.observedRevision)&&after.observedRevision>0&&after.observedRevision===after.reviewedRevision&&after.pendingCount===0){
     finish(j,'succeeded','done','Получение подтверждено. Обработанная ревизия: '+after.reviewedRevision+'. Необработанных объектов: 0.');return;
    }
    last='Ожидаем обработку полученной ревизии EDT: '+(after.reviewedRevision??'—')+' / '+(after.observedRevision??'—')+', необработанных: '+(after.pendingCount??'—')+'.';
   }catch(e){if(e.code==='STORAGE_CONFIGURATION'||e.code==='WRONG_PROJECT'){finish(j,'uncertain','verify',e.message);return;}last='Ожидаем готовность EDT после получения: '+e.message;}
   record(j,'verify',last);
   if(now()>=end)break;
   await sleep(Math.min(2500,end-now()));
  }while(now()<=end);
  finish(j,'uncertain','verify','Получение завершено, но итоговая проверка ещё не подтверждена: '+last);
 }
 async function resume(id){
  const j=jobs.get(id);if(!j||j.state!=='uncertain'||!j.operationId||active!==id)throw Error('Нет подтверждённого идентификатора операции для повторной проверки.');
  j.state='running';delete j.finishedAt;
  void(async()=>{try{if(j.receiveCompleted)await verifyCompleted(j);else await monitor(j,await call('get_operation_status',{operationId:j.operationId}));}catch(e){finish(j,e.message.includes('Неизвестный идентификатор операции')?'failed':'uncertain','poll',e.message);}})();
  return get(id);
 }
 return {inspect,start,get,latest,resume,resetStopped:()=>{for(const [id,j] of jobs)if(j.state!=='running')jobs.delete(id);if(active&&!jobs.has(active))active=null;},isBusy:()=>!!active&&jobs.get(active)?.state==='running'};
}
