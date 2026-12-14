import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {parse} from './launcher.js';

const w=path.win32;
const norm=p=>w.normalize(p).replace(/[\\]+$/,'').toLowerCase();
async function readLauncher(){
 const f=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'1C','1CEStart','ibases.v8i');
 return parse(await fs.readFile(f)).records;
}
export async function confirmLauncherRegistration(target,{readRecords=readLauncher}={}){
 const entries=(await readRecords()).filter(r=>{const m=/^File="([^"]+)";?$/i.exec(r.fields.Connect||'');return m&&norm(m[1])===norm(target.destination);});
 if(entries.length!==1||entries[0].name!==target.name||entries[0].fields.ID!==target.registrationId)throw Error('Не подтверждена точная запись базы в списке запуска 1С.');
 const v=entries[0].fields.Version||'';
 return {id:target.registrationId,version:v,folder:entries[0].fields.Folder,message:'Запись базы в списке запуска подтверждена. Группа не изменялась.'};
}
export function createAccessConfigurator({call,readRecords=readLauncher}){
 async function configure(job,password){
  const target={projectName:job.projectName,registrationId:job.registrationId||job.applicationId,destination:job.destination,name:job.name};
  await confirmLauncherRegistration(target,{readRecords});
  const args={projectName:job.projectName,applicationId:job.applicationId,access:job.access,user:job.access==='OS'?'':job.user||'',password:job.access==='OS'?'':password||''};
  let r;
  try{r=await call('set_infobase_credentials',args,40000);}finally{delete args.password;}
  const a=r.data||{},osAccess=job.access==='OS';
  if(r.error||a.success!==true||a.project!==job.projectName||a.applicationId!==job.applicationId||a.access!==job.access||(!osAccess&&(a.user!==args.user||a.verification!=='verified'||a.passwordMatched!==true))||(osAccess&&!['verified','not_verifiable'].includes(a.verification)))throw Error('EDT не подтвердил сохранение параметров доступа к выбранной базе. Проверьте пользователя и пароль.');
  return {credentialsVerified:a.verification==='verified'};
 }
 return {configure,confirmLauncher:target=>confirmLauncherRegistration(target,{readRecords})};
}
