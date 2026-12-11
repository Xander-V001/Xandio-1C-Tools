import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
const w=path.win32;
const offsets={salary50:0,salary55:100,awards:200};
const slots=[['awards','Проект наград'],['salary50','Зарплата 5.0'],['salary55','Зарплата 5.5']];
export const configFile=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'Xandio1CTools','environment.json');
export function defaults(){
 return {edtExe:'',javaExe:'',gitExe:path.join(process.env.ProgramFiles||'C:\\Program Files','Git','cmd','git.exe'),edtPort:8768,storagePort:8769,heapMb:8192,projects:slots.map(([id,name])=>({id,name,directory:'',workspace:'',project:'',issueRoot:'',proposalRoot:'',destinationRoot:'',edtPort:8768+offsets[id],storagePort:8769+offsets[id],codepilotPort:8799+offsets[id]}))};
}
function str(v,name,max=1024){if(typeof v!=='string'||v.length>max||/[\x00-\x1f]/.test(v))throw Error('Некорректное поле: '+name);return v.trim();}
function absolute(v,name){v=str(v,name);if(!v)return '';if(!/^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+(?:\\|$))/.test(v)||/^\\\\[?.]\\/.test(v)||/["<>|?*]/.test(v))throw Error('Укажите абсолютный путь Windows: '+name);return w.normalize(v);}
function integer(v,name,min,max){if(!Number.isInteger(v)||v<min||v>max)throw Error('Некорректное число: '+name);return v;}
export function normalizeConfig(input){
 if(!input||typeof input!=='object'||!Array.isArray(input.projects))throw Error('Некорректные настройки окружения.');
 const out={edtExe:absolute(input.edtExe,'EDT'),javaExe:absolute(input.javaExe,'Java'),gitExe:absolute(input.gitExe,'Git'),edtPort:integer(input.edtPort,'Порт EDT MCP',1,65535),storagePort:integer(input.storagePort,'Порт StorageBridge',1,65535),heapMb:integer(input.heapMb,'Память EDT',512,131072),projects:[]};
 if(out.edtPort===out.storagePort)throw Error('Порты MCP должны различаться.');
 if(input.projects.length!==slots.length||new Set(input.projects.map(p=>p.id)).size!==slots.length)throw Error('Некорректный список проектов.');
 for(const [id,defaultName] of slots){const p=input.projects.find(p=>p.id===id);if(!p)throw Error('Неизвестный проект.');
  const q={id,edtPort:integer(p.edtPort??(out.edtPort+offsets[id]),'Порт EDT '+id,1,65535),storagePort:integer(p.storagePort??(out.storagePort+offsets[id]),'Порт StorageBridge '+id,1,65535),codepilotPort:integer(p.codepilotPort??(8799+offsets[id]),'Порт CodePilot1C '+id,1,65535),name:str(p.name,'Название проекта',200)||defaultName,directory:absolute(p.directory,'Каталог проекта Git'),workspace:absolute(p.workspace,'Рабочая область EDT'),project:str(p.project,'Имя проекта EDT',200),issueRoot:absolute(p.issueRoot,'Папка несоответствий'),proposalRoot:absolute(p.proposalRoot,'Папка предложений'),destinationRoot:absolute(p.destinationRoot,'Папка назначения')};
  if([q.directory,q.workspace,q.project].some(Boolean)&&![q.directory,q.workspace,q.project].every(Boolean))throw Error('Заполните каталог Git, рабочую область и имя проекта EDT для '+q.name+'.');
  out.projects.push(q);
 }
 const ports=out.projects.flatMap(p=>[p.edtPort,p.storagePort,p.codepilotPort]);
 if(new Set(ports).size!==ports.length)throw Error('Порты MCP всех проектов должны различаться.');
 const workspaces=out.projects.filter(p=>p.workspace).map(p=>w.normalize(p.workspace).toLowerCase().replace(/\\+$/,''));
 if(new Set(workspaces).size!==workspaces.length)throw Error('Рабочие области EDT должны различаться.');
 return out;
}
export function loadConfig(file=configFile){
 try{return normalizeConfig(JSON.parse(fsSync.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));}
 catch(e){if(e.code==='ENOENT')return defaults();throw e;}
}
export async function saveConfig(input,file=configFile){
 const config=normalizeConfig(input);await fs.mkdir(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(tmp,JSON.stringify(config,null,2),{flag:'wx',encoding:'utf8'});await fs.rename(tmp,file);}finally{await fs.unlink(tmp).catch(()=>{});}
 return config;
}
export function configuredProjects(config){return config.projects.filter(p=>p.directory&&p.workspace&&p.project);}
