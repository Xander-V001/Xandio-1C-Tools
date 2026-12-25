import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';

export const infobaseType='com.e1c.g5.dt.applications.type.infobase';
export const norm=p=>path.win32.normalize(p).replace(/[\\]+$/,'').toLowerCase();
export const entriesAt=(records,destination)=>records.filter(({fields})=>{
 const m=/^File="([^"]+)";?$/i.exec(fields.Connect||'');
 return m&&norm(m[1])===norm(destination);
});
const sameId=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const usesEntry=(app,id)=>sameId(app.id,id)||sameId(app.registrationId,id);

export async function readApplications(call,projectName){
 const r=await call('get_applications',{projectName});
 if(r.error||r.data?.success!==true||r.data.project!==projectName||!Array.isArray(r.data.applications))
  throw Error('Не удалось проверить приложения проекта «'+projectName+'».');
 return r.data;
}

export function createOtherProjectGuard({projects,status,tcpOpen,same,call}){
 async function check(project,projectName,entry){
  let apps;
  try{apps=await readApplications((name,args)=>call(project,name,args),projectName);}
  catch{throw Error('Не удалось проверить, использует ли проект «'+projectName+'» запись «'+entry.name+'». Список запуска не изменён.');}
  if(apps.applications.some(a=>usesEntry(a,entry.fields.ID)))
   throw Error('Запись «'+entry.name+'» используется проектом «'+(apps.inheritedFromProject||projectName)+'». Список запуска не изменён.');
 }
 return async (current,entry)=>{
  if(!Array.isArray(current.mcp?.projects))throw Error('Не удалось проверить состав рабочей области EDT. Список запуска не изменён.');
  for(const p of current.mcp.projects){
   if(p.name===current.project.project||p.edtProject===false||(p.natures&&!p.natures.includes('V8ConfigurationNature')))continue;
   await check(current.project,p.name,entry);
  }
  for(const p of projects){
   if(p.id===current.project.id||!await tcpOpen(p))continue;
   const s=await status(p.id);
   if(!s.mcp?.workspace||!same(s.mcp.workspace,p.workspace))
    continue; // Этот EDT ещё не готов отвечать; как и закрытый, подготовку не останавливает.
   await check(p,p.project,entry);
  }
 };
}

export async function inspectExisting({destination,current,readRecords,call,checkOtherProjects}){
 const records=await readRecords(),matches=entriesAt(records,destination);
 if(!matches.length)return {kind:'new'};
 const apps=await readApplications(call,current.project.project);
 // Из нескольких записей с одним путём оставляем привязанную к проекту, иначе лежащую в группе.
 const linked=matches.filter(r=>apps.applications.some(a=>usesEntry(a,r.fields.ID)));
 if(linked.length>1)throw Error('К проекту привязано несколько записей с одним путём: '+linked.map(r=>'«'+r.name+'»').join(', ')+'. Список запуска не изменён.');
 const entry=linked[0]||matches.find(r=>(r.fields.Folder||'/')!=='/')||matches[0],id=entry.fields.ID;
 const extra=matches.filter(r=>r!==entry);
 for(const r of extra)await checkOtherProjects(current,r);
 const more=extra.length?{extra}:{};
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id||'')||records.filter(r=>sameId(r.fields.ID,id)).length!==1)
  throw Error('Не удалось однозначно определить ID записи «'+entry.name+'». Список запуска не изменён.');
 const bound=apps.applications.filter(a=>usesEntry(a,id));
 if(bound.length>1)throw Error('Несколько приложений EDT используют запись «'+entry.name+'». Список запуска не изменён.');
 if(bound.length===1){
  if(apps.inheritedFromProject)throw Error('Запись «'+entry.name+'» используется проектом «'+apps.inheritedFromProject+'». Список запуска не изменён.');
  if(bound[0].type!==infobaseType)throw Error('Запись «'+entry.name+'» используется приложением EDT другого типа. Список запуска не изменён.');
  if(typeof bound[0].id!=='string'||!bound[0].id)throw Error('EDT не подтвердил идентификатор приложения для «'+entry.name+'».');
  return {kind:'reuse',entry,applicationId:bound[0].id,...more};
 }
 await checkOtherProjects(current,entry);
 return {kind:'replace',entry,...more};
}

export const samePlan=isDeepStrictEqual;
export const explicitDuplicate=s=>/This infobase address is already registered in the EDT launcher list\b/i.test(s);

export async function removeExisting({entry,destination,projectName,call,readRecords,backup,backupCreated,recheck,onConfirm}){
 const args={projectName,registrationId:entry.fields.ID,infobaseName:entry.name,deleteRegistration:true,deleteDatabaseFiles:false};
 const matches=r=>!r.error&&r.data?.success===true&&r.data.registrationId===args.registrationId&&r.data.infobaseName===entry.name&&
  (r.data.project===undefined||r.data.project===projectName)&&r.data.deleteRegistration===true&&r.data.databaseFilesKept==='notRequested'&&
  (r.data.databaseFilesDeleted===undefined||r.data.databaseFilesDeleted===false);
 const preview=await call('delete_infobase',{...args});
 if(!matches(preview)||preview.data.action!=='preview'||preview.data.confirmationRequired!==true)
  throw Error('Предпросмотр EDT не подтвердил удаление только записи «'+entry.name+'» без удаления файлов. Список запуска не изменён.');
 await recheck();
 backupCreated(await backup());
 const records=await readRecords(),fresh=entriesAt(records,destination);
 if(fresh.length!==1||!isDeepStrictEqual(fresh[0],entry)||records.filter(r=>sameId(r.fields.ID,entry.fields.ID)).length!==1)
  throw Error('Запись «'+entry.name+'» изменилась после предпросмотра. Удаление отменено.');
 onConfirm();
 const deleted=await call('delete_infobase',{...args,confirm:true},130000);
 if(!matches(deleted)||deleted.data.action!=='deleted'||deleted.data.databaseFilesDeleted!==false)
  throw Error('EDT не подтвердил удаление записи «'+entry.name+'» без удаления файлов.');
 if(entriesAt(await readRecords(),destination).length)throw Error('После удаления путь всё ещё присутствует в списке запуска. Новая регистрация не выполнялась.');
}
