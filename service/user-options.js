import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const run=promisify(execFile),w=path.win32;
const validVersion=v=>typeof v==='string'&&/^8\.\d+\.\d+\.\d+$/.test(v);
const projectIds=['awards','salary50','salary55'];
export async function getPlatforms(roots=[path.join(process.env.ProgramFiles||'C:\\Program Files','1cv8'),path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','1cv8')]){
 const versions=new Map();
 for(const root of roots){
  const entries=await fs.readdir(root,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  for(const entry of entries){
   if(!entry.isDirectory()||!validVersion(entry.name)||versions.has(entry.name))continue;
   const exe=path.join(root,entry.name,'bin','1cv8.exe');
   if(await fs.stat(exe).then(s=>s.isFile(),()=>false))versions.set(entry.name,{version:entry.name});
  }
 }
 return [...versions.values()].sort((a,b)=>{const x=a.version.split('.').map(Number),y=b.version.split('.').map(Number);for(let i=0;i<4;i++)if(x[i]!==y[i])return y[i]-x[i];return 0});
}
export function createPreferences({file=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'Xandio1CTools','settings.json'),platforms=getPlatforms}={}){
 let queue=Promise.resolve();
 async function read(){let s;try{s=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {platformDefaults:{}};throw e;}if(!s||typeof s!=='object'||Array.isArray(s))throw Error('Некорректный файл настроек.');return s;}
 async function list(project){if(!projectIds.includes(project))throw Error('Неизвестный проект.');const [p,s]=await Promise.all([platforms(),read()]);const saved=s.platformDefaults?.[project]||'';return {platforms:p,defaultPlatform:p.some(x=>x.version===saved)?saved:'',unavailableDefault:saved&&!p.some(x=>x.version===saved)?saved:''};}
 function save(project,version){
  const task=queue.then(async()=>{if(!projectIds.includes(project))throw Error('Неизвестный проект.');if(version!==''&&(!validVersion(version)||!(await platforms()).some(p=>p.version===version)))throw Error('Выбранная платформа не установлена.');const s=await read();s.platformDefaults={...s.platformDefaults,[project]:version};await fs.mkdir(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(tmp,JSON.stringify(s,null,2),{flag:'wx'});await fs.rename(tmp,file);}finally{await fs.unlink(tmp).catch(()=>{})}return {defaultPlatform:version};});queue=task.catch(()=>{});return task;
 }
 return {list,save};
}
export function validateDirectory(value){
 if(typeof value!=='string'||!w.isAbsolute(value)||value.length>1024||/["\r\n\x00]/.test(value)||/^\\\\[?.]\\/.test(value))throw Error('Укажите абсолютный путь к папке базы.');
 return w.normalize(value);
}
export async function readUsers(destination){
 const folder=validateDirectory(destination);
 const reader=fileURLToPath(new URL('../user-reader/Xandio.UserReader.exe',import.meta.url));
 let stdout;
 try{({stdout}=await run(reader,[folder],{encoding:'utf8',timeout:15000,maxBuffer:4*1024*1024,windowsHide:true}));}
 catch(e){stdout=e.stdout;if(!stdout)throw Error('Не удалось прочитать список пользователей. Укажите пользователя вручную.');}
 let data;try{data=JSON.parse(stdout);}catch{throw Error('Не удалось прочитать список пользователей. Укажите пользователя вручную.');}
 if(data.success!==true||!Array.isArray(data.users)||!data.users.every(n=>typeof n==='string'))throw Error((typeof data.error==='string'?data.error:'Не удалось прочитать пользователей.')+' Введите имя вручную.');
 return {users:data.users,source:'V8USERS'};
}
