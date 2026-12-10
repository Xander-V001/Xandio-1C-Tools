import {randomUUID} from 'node:crypto';
import path from 'node:path';
const w=path.win32;
export const steps=[['edt','Проверка EDT'],['copy','Копирование базы'],['edt-register','Подключение к EDT'],['launcher','Регистрация в списке 1С'],['storage','Получение из хранилища'],['update','Обновление базы']];
export function createPreparation({status,launch,copies,registrar,edtRegistrar,storage,updates,platforms,manualBusy=()=>false,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}){
 const jobs=new Map();let active=null,last=null;
 const get=id=>{const j=jobs.get(id);if(!j)throw Error('Подготовка не найдена.');return structuredClone(j);};
 function event(j,phase,message){if(j.phase===phase&&j.message===message)return;j.phase=phase;j.message=message;j.log.push({at:new Date(now()).toISOString(),phase,message});if(j.log.length>200)j.log.shift();}
 function begin(j,key,message){j.steps.find(s=>s.key===key).state='running';event(j,key,message);}
 function done(j,key,message){j.steps.find(s=>s.key===key).state='succeeded';event(j,key,message);}
 function redact(s,secret){s=String(s||'Неизвестная ошибка');return secret?s.split(secret).join('[скрыто]'):s;}
 async function waitJob(j,key,initial,getter,secret=''){
  let r=initial;j.child={step:key,id:r.id};
  while(r.state==='running'){
   event(j,key,redact(r.message,secret));
   if(key==='copy'&&r.totalBytes)j.copyProgress={done:r.bytesDone,total:r.totalBytes};
   await sleep(1500);r=getter(r.id);
  }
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
  const platform=String(input.platform||'');if(platform&&!/^8\.\d+\.\d+\.\d+$/.test(platform))throw Error('Некорректная версия платформы.');
  const access=input.access||'INFOBASE';if(!['INFOBASE','OS'].includes(access))throw Error('Некорректная авторизация.');
  const user=access==='INFOBASE'?String(input.user||'').trim():'';
  if(user.length>256||/[\x00-\x1f]/.test(user))throw Error('Некорректный пользователь.');
  return {project:input.project,source,destination,name,platform,access,user,setDefault:input.setDefault===true,fullUpdate:input.fullUpdate===true};
 }
 async function start(input){
  if(active||manualBusy())throw Error('Уже выполняется операция. Дождитесь её завершения.');
  const options=snapshot(input);let password=options.access==='INFOBASE'?String(input.password||''):'';
  if(password.length>1024||password.includes('\0'))throw Error('Некорректный пароль.');
  const id=randomUUID(),j={id,projectId:options.project,target:{source:options.source,destination:options.destination,name:options.name},state:'running',phase:'edt',message:'Проверяем параметры подготовки…',steps:steps.map(([key,label])=>({key,label,state:'pending'})),log:[]};
  jobs.set(id,j);active=id;last=id;
  void(async()=>{
   try{
    begin(j,'edt','Проверка параметров, источника и EDT…');
    if(options.platform&&!(await platforms()).some(p=>p.version===options.platform))throw Error('Выбранная платформа не установлена.');
    await copies.preview(options);
    let s=await status(options.project);
    if(!s.ready&&s.canLaunch)s=await launch(options.project);
    const until=now()+180000;
    while(!s.ready&&s.state==='starting'&&now()<until){await sleep(2500);s=await status(options.project);}
    if(!s.ready)throw Error(s.message||'EDT не готов.');
    await storage.inspect(options.project);
    done(j,'edt','EDT и StorageBridge готовы.');
    begin(j,'copy','Копирование исходной папки…');
    await waitJob(j,'copy',await copies.start(options),copies.get);
    done(j,'copy','Копия базы проверена.');
    begin(j,'edt-register','Подключение локальной базы к EDT…');
    // Register in EDT first. Its own launcher entry may then be moved into the chosen group.
    const regInput={...options,password};let reg;
    try{reg=await edtRegistrar.start(regInput);}finally{delete regInput.password;password='';}
    reg=await waitJob(j,'edt-register',reg,edtRegistrar.get);
    j.applicationId=reg.applicationId;j.registrationId=reg.registrationId;
    done(j,'edt-register','Привязка приложения EDT подтверждена.');
    begin(j,'launcher','Проверка записи списка запуска 1С…');
    const entry=await registrar.register({name:options.name,destination:options.destination,platform:options.platform,registrationId:reg.registrationId,applicationId:reg.applicationId,arrange:true});
    j.backup=entry.backup||null;
    done(j,'launcher',entry.message||'База зарегистрирована.');
    begin(j,'storage','Получение из хранилища и локальный коммит при необходимости…');
    const receive=await waitJob(j,'storage',await storage.start(options.project),storage.get);
    j.revision=receive.after?.reviewedRevision;j.commits=receive.commits||[];
    done(j,'storage','Получение подтверждено. Ревизия: '+(j.revision??'—'));
    begin(j,'update','Обновление выбранной информационной базы…');
    const preview=await updates.preview({project:options.project,destination:options.destination,fullUpdate:options.fullUpdate});
    if(preview.target.applicationId!==j.applicationId)throw Error('Обновление не относится к только что зарегистрированному приложению.');
    const result=await waitJob(j,'update',await updates.start(preview.id),updates.get);
    if(result.stateAfter!=='UPDATED')throw Error('EDT не подтвердил готовность базы.');
    done(j,'update','Конфигурация базы обновлена (UPDATED).');
    j.state='succeeded';event(j,'done','База подготовлена. Готовность подтверждена EDT.');
   }catch(e){const current=j.steps.find(s=>s.state==='running');if(current)current.state='failed';j.state='failed';event(j,j.phase,redact(e.message,password));}
   finally{password='';j.finishedAt=new Date(now()).toISOString();active=null;}
  })();
  return get(id);
 }
 return {start,get,latest:()=>last?get(last):null,isBusy:()=>!!active};
}
