import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {waitForReadiness} from './readiness.js';
import {confirmLauncherRegistration} from './edt-access.js';
const w=path.win32;
export const steps=[['edt','Проверка EDT'],['copy','Копирование базы'],['edt-register','Подключение к EDT'],['launcher','Проверка записи в списке 1С'],['storage','Получение из хранилища'],['update','Обновление базы']];
export function createPreparation({status,launch,copies,edtRegistrar,storage,updates,launcher,closeLauncher=async()=>[],manualBusy=()=>false,copyLock=fn=>fn(),registrationLock=fn=>fn(),confirmLauncher=confirmLauncherRegistration,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}){
 const jobs=new Map(),optionsById=new Map();let active=null,last=null;
 const get=id=>{const j=jobs.get(id);if(!j)throw Error('Подготовка не найдена.');reconcile(j);return structuredClone(j);};
 function event(j,phase,message){if(j.phase===phase&&j.message===message)return;j.phase=phase;j.message=message;j.log.push({at:new Date(now()).toISOString(),phase,message});if(j.log.length>200)j.log.shift();}
 function begin(j,key,message){const s=j.steps.find(s=>s.key===key);s.state='running';s.startedAt??=new Date(now()).toISOString();delete j.externalJobId;delete j.outcome;event(j,key,message);}
 function done(j,key,message,at){const s=j.steps.find(s=>s.key===key);s.state='succeeded';s.completedAt=at||new Date(now()).toISOString();event(j,key,message);}
 function redact(s,secret){s=String(s||'Неизвестная ошибка');return secret?s.split(secret).join('[скрыто]'):s;}
 async function waitJob(j,key,initial,getter,secret=''){
  let r=initial;j.child={step:key,id:r.id};(j.children??={})[key]=r.id;
  let seen=0;const notes=()=>{for(const m of (r.notes||[]).slice(seen))event(j,key,m);seen=r.notes?.length||0;};
  while(r.state==='running'){
   notes();event(j,key,redact(r.message,secret));
   if(key==='copy'&&r.totalBytes)j.copyProgress={done:r.bytesDone,total:r.totalBytes};
   await sleep(1500);r=getter(r.id);
  }
  notes();
  if(r.state!=='succeeded'){
   if(r.partialPath)j.partialPath=r.partialPath;
   if(r.backup)j.backup=r.backup;
   if(r.operationId||r.edtJobId)j.externalJobId=r.operationId||r.edtJobId;
   j.outcome=r.state;throw Error(redact(r.message,secret));
  }
  return r;
 }
 function snapshot(input){
  if(!['awards','salary50','salary55'].includes(input.project))throw Error('Выберите проект.');
  const source=String(input.source||'').trim(),destination=String(input.destination||'').trim(),name=String(input.name||'').trim();
  if(!w.isAbsolute(source)||!w.isAbsolute(destination))throw Error('Укажите оба полных пути к базе.');
  if(!name||name.length>200||/[\r\n[\]\x00-\x1f]/.test(name))throw Error('Укажите корректное название базы.');
  const access=input.access||'INFOBASE';if(!['INFOBASE','OS'].includes(access))throw Error('Некорректная авторизация.');
  const user=access==='INFOBASE'?String(input.user||'').trim():'';
  if(user.length>256||/[\x00-\x1f]/.test(user))throw Error('Некорректный пользователь.');
  return {project:input.project,source,destination,name,access,user,setDefault:input.setDefault===true,fullUpdate:input.fullUpdate===true};
 }
 function stepDone(j,key){return j.steps.find(s=>s.key===key).state==='succeeded';}
 function successMessage(j){
  const launcher=j.launcherSource==='reuse'?' Использована существующая запись списка запуска.':
   j.launcherSource==='replace'?' При переподключении сохранены имя и параметры найденной записи списка запуска.':'';
  return 'База «'+j.target.name+'» подготовлена. Готовность подтверждена EDT.'+launcher;
 }
 function eligible(j,key,r){
  if(!r||r.state!=='succeeded'||r.projectId!==j.projectId)return false;
  const predecessor=key==='storage'?'launcher':'storage';
  const start=j.steps.find(s=>s.key===key).startedAt||j.steps.find(s=>s.key===predecessor).completedAt;
  // Manual work performed after this step began; never adopt a previous project's result.
  const sameChild=j.children?.[key]===r.id;
  const later=!!(start&&r.log?.[0]?.at&&Date.parse(r.log[0].at)>=Date.parse(start));
  if(!sameChild&&!later)return false;
  if(key==='storage')return Number.isSafeInteger(r.after?.reviewedRevision)&&r.after.reviewedRevision>0&&r.after.observedRevision===r.after.reviewedRevision&&r.after.pendingCount===0;
  return !!j.applicationId&&r.target?.applicationId===j.applicationId&&r.target.projectId===j.projectId&&w.normalize(r.target.destination).toLowerCase()===w.normalize(j.target.destination).toLowerCase()&&r.stateAfter==='UPDATED';
 }
 function reconcile(j){
  if(j.state!=='failed')return;
  let changed=false;
  if(stepDone(j,'launcher')&&!stepDone(j,'storage')){
   const r=storage.latest?.(j.projectId);
   if(eligible(j,'storage',r)){j.revision=r.after.reviewedRevision;j.commits=r.commits||[];done(j,'storage','Результат получения подтверждён: '+j.revision,r.finishedAt);changed=true;}
  }
  if(stepDone(j,'storage')&&!stepDone(j,'update')){
   const r=updates.latest?.(j.projectId);
   if(eligible(j,'update',r)){done(j,'update','Результат обновления подтверждён (UPDATED).',r.finishedAt);changed=true;}
  }
  if(j.steps.every(s=>s.state==='succeeded')){j.state='succeeded';event(j,'done',successMessage(j));}
  else if(changed)event(j,j.phase,'Выполненные операции учтены. Можно продолжить подготовку.');
 }
 async function resumeChild(j,key,manager,start){
  const prior=j.children?.[key]?manager.get(j.children[key]):null;
  if(prior?.state==='succeeded')return prior;
  if(prior?.state==='uncertain'){if(!manager.resume)throw Error('Сначала подтвердите результат предыдущей операции.');return manager.resume(prior.id);}
  if(prior?.state==='running')return prior;
  return start();
 }
 async function start(input){
  if(active||manualBusy())throw Error('Уже выполняется операция. Дождитесь её завершения.');
  const options=snapshot(input);let password=options.access==='INFOBASE'?String(input.password||''):'';
  if(password.length>1024||password.includes('\0'))throw Error('Некорректный пароль.');
  const id=randomUUID(),j={id,projectId:options.project,target:{source:options.source,destination:options.destination,name:options.name},state:'running',phase:'edt',needsPassword:password.length>0,message:'Проверяем параметры подготовки…',steps:steps.map(([key,label])=>({key,label,state:'pending'})),log:[]};
  jobs.clear();optionsById.clear();
  storage.resetStopped?.();updates.resetStopped?.();edtRegistrar.resetStopped?.();
  jobs.set(id,j);optionsById.set(id,options);active=id;last=id;
  run(j,options,password);password='';return get(id);
 }
 async function resume(id,password=''){
  const j=jobs.get(id);if(!j)throw Error('Подготовка не найдена.');reconcile(j);
  if(j.state==='succeeded')return get(id);
  if(active||manualBusy(true)||j.state!=='failed')throw Error('Другая операция уже выполняется или подготовка не остановлена.');
  const options=optionsById.get(id);if(!options)throw Error('Нет параметров предыдущей подготовки.');
  if(typeof password!=='string'||password.length>1024||password.includes('\0'))throw Error('Некорректный пароль.');
  active=id;
  try{
   if(j.children?.['edt-register']&&!stepDone(j,'edt-register')){
    let r=edtRegistrar.get(j.children['edt-register']);
    if(['delete-uncertain','replacement-blocked'].includes(r.phase))throw Error(r.message);
    if(r.state==='unverified'||['register','verify','access'].includes(r.phase)){
     if(!edtRegistrar.resume)throw Error('Предыдущая привязка EDT не подтверждена.');
     r=await registrationLock(()=>edtRegistrar.resume(r.id,password));
     if(r.state!=='succeeded')throw Error(r.message||'Привязка пока не подтверждена.');
    }
    // An explicit no-duplicate refusal is terminal: run the step again with a fresh path check.
    if(r.state==='succeeded')acceptRegistration(j,r);
   }
  if(j.needsPassword&&!stepDone(j,'edt-register')&&!password)throw Error('Введите пароль пользователя для продолжения регистрации EDT.');
  j.state='running';delete j.finishedAt;last=id;run(j,options,password);return get(id);
  }catch(e){active=null;throw e;}
 }
 function acceptRegistration(j,reg){
  j.applicationId=reg.applicationId;j.registrationId=reg.registrationId;j.backup=reg.backup||j.backup||null;
  j.target.name=reg.name||j.target.name;j.needsPassword=false;
  done(j,'edt-register','База «'+j.target.name+'» подключена к EDT.');
 }
 // Перед записью в список баз закрываем окно запуска 1С и убираем лишние записи с тем же путём.
 async function clearLauncher(j,options,current,plan){
  if(!plan||(plan.kind!=='replace'&&!plan.extra))return plan;
  for(const p of await closeLauncher())event(j,'edt-register',(p.closed?'Закрыли окно запуска 1С: ':'Не удалось закрыть окно запуска 1С: ')+p.name+'.');
  plan=await edtRegistrar.preflight(options,current);
  if(!plan.extra)return plan;
  const {backup}=await launcher.removeEntries({destination:options.destination,entries:plan.extra});
  event(j,'edt-register','Из списка баз убраны лишние записи с тем же путём: '+plan.extra.map(r=>'«'+r.name+'»').join(', ')+'. Копия списка: '+backup);
  return edtRegistrar.preflight(options,current);
 }
 function run(j,options,password){
  void(async()=>{
   try{
    if(!stepDone(j,'edt'))begin(j,'edt','Проверка параметров, источника и EDT…');
    const copyInput={...options,replaceExisting:true,discardExisting:true,force:true};
    if(!stepDone(j,'copy'))await copies.preview(copyInput);
     const current=await waitForReadiness({id:options.project,status,launch,inspect:storage.inspect,sleep,now,onProgress:message=>event(j,'edt',message)});
     let plan=!stepDone(j,'edt-register')?await edtRegistrar.preflight?.(options,current):undefined;
     if(plan){
      j.launcherSource=plan.kind;
      j.target.name=plan.entry?.name||options.name;
      if(plan.entry)event(j,stepDone(j,'copy')?'edt-register':'edt','Найдена запись списка запуска «'+plan.entry.name+'». '+(plan.kind==='reuse'?'Используем существующую привязку.':'Сохраним имя и параметры при переподключении.'));
     }
    if(!stepDone(j,'edt'))done(j,'edt','EDT и StorageBridge готовы.');
    if(!stepDone(j,'copy')){
    begin(j,'copy','Копирование исходной папки…');
    await copyLock(async()=>{const result=await waitJob(j,'copy',await copies.start(copyInput),copies.get);if(result.backup){j.copyBackup=result.backup;event(j,'copy','Предыдущая копия сохранена: '+result.backup);}});
    done(j,'copy','Копия базы проверена.');}
    if(!stepDone(j,'launcher'))await registrationLock(async()=>{
    if(!stepDone(j,'edt-register')){
    begin(j,'edt-register','Подключение локальной базы к EDT…');
     plan=await clearLauncher(j,options,current,plan);
     const regInput={...options,password};let reg;
     try{reg=await edtRegistrar.start(regInput,plan);}finally{delete regInput.password;password='';}
     reg=await waitJob(j,'edt-register',reg,edtRegistrar.get);
     acceptRegistration(j,reg);}
    begin(j,'launcher','Проверка записи списка запуска 1С…');
     const entry=await confirmLauncher({name:j.target.name,destination:options.destination,registrationId:j.registrationId||j.applicationId,applicationId:j.applicationId});
    j.backup=entry.backup||j.backup||null;
    done(j,'launcher',entry.message||'База зарегистрирована.');
    });
    if(!stepDone(j,'storage')){
    begin(j,'storage','Получение из хранилища и локальный коммит при необходимости…');
    const receive=await waitJob(j,'storage',await resumeChild(j,'storage',storage,()=>storage.start(options.project)),storage.get);
    j.revision=receive.after?.reviewedRevision;j.commits=receive.commits||[];
    done(j,'storage','Получение подтверждено. Ревизия: '+(j.revision??'—'));}
    if(!stepDone(j,'update')){
    // EDT помнит состав прежней базы. При старой привязке к новой копии «только изменения» падают на её расширениях.
    const fullUpdate=options.fullUpdate||j.launcherSource==='reuse';
    begin(j,'update',fullUpdate?'Полное обновление выбранной информационной базы…':'Обновление выбранной информационной базы…');
    const result=await waitJob(j,'update',await resumeChild(j,'update',updates,async()=>{const preview=await updates.preview({project:options.project,destination:options.destination,fullUpdate});
    if(preview.target.applicationId!==j.applicationId)throw Error('Обновление не относится к только что зарегистрированному приложению.');return updates.start(preview.id);}),updates.get);
    if(result.stateAfter!=='UPDATED')throw Error('EDT не подтвердил готовность базы.');
    done(j,'update','Конфигурация базы обновлена (UPDATED).');}
     j.state='succeeded';event(j,'done',successMessage(j));
   }catch(e){const current=j.steps.find(s=>s.state==='running');if(current)current.state='failed';j.state='failed';event(j,j.phase,redact(e.message,password));}
   finally{password='';j.finishedAt=new Date(now()).toISOString();active=null;}
  })();
 }
 return {start,resume,get,latest:()=>last?get(last):null,isBusy:()=>!!active};
}
