import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const prefix='com._1c.g5.v8.dt.platform.services.core/infobaseBinding/';
const valuePrefix='com._1c.g5.v8.dt.platform.services.core.resolvableInstallations.fixed\\:com._1c.g5.v8.dt.platform.services.core.runtimeType.EnterprisePlatform\\=';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const versionPattern=/^8\.\d+\.\d+\.\d+$/;
function keyFor(id){if(!uuid.test(id||''))throw Error('Некорректный UUID базы EDT.');return prefix+id.toLowerCase();}
export function bindingFile(workspace,projectName){
 if(typeof projectName!=='string'||!projectName||projectName==='.'||projectName==='..'||/[\\/:*?"<>|\x00-\x1f]/.test(projectName))throw Error('Некорректное имя проекта EDT.');
 return path.join(workspace,'.metadata','.plugins','org.eclipse.core.resources','.projects',projectName,'com._1c.g5.v8.dt.platform.services.core','.infobase-binding');
}
function inspect(bytes,id){
 const key=keyFor(id),text=bytes.toString('latin1');
 // EDT writes java.util.Properties. Refuse noncanonical keys, duplicates and continuations rather than silently overwrite them.
 if(/(?:^|\r?\n)[^#!\r\n]*\\(?:\r?\n|$)/.test(text))throw Error('Неподдерживаемые многострочные свойства привязки EDT.');
 const lines=text.split(/(\r\n|\n|\r)/),matches=[];
 for(let i=0;i<lines.length;i+=2){const l=lines[i];if(!l.trim()||/^\s*[#!]/.test(l))continue;
  const m=/^([^\s=:]+)=([\s\S]*)$/.exec(l);
  if(!m||m[1].includes('\\'))throw Error('Неизвестный формат ключа .infobase-binding.');
  if(m[1].toLowerCase()===key.toLowerCase())matches.push({i,value:m[2]});
 }
 if(matches.length>1)throw Error('Дублирующая привязка UUID EDT.');
 const hit=matches[0];let platform='',arch='';
 if(hit&&hit.value.startsWith(valuePrefix)){
  const [v,a,...rest]=hit.value.slice(valuePrefix.length).split('\\=');
  if(versionPattern.test(v)&&['x86','x86_64'].includes(a)&&!rest.length){platform=v;arch=a;}
 }
 return {key,text,lines,hit,platform,arch};
}
export function editBinding(bytes,id,version,arch){
 if(!versionPattern.test(version)||!['x86','x86_64'].includes(arch))throw Error('Некорректная версия или архитектура платформы.');
 const p=inspect(bytes,id),line=p.key+'='+valuePrefix+version+'\\='+arch;
 if(p.platform===version&&p.arch===arch)return bytes;
 if(p.hit){p.lines[p.hit.i]=line;return Buffer.from(p.lines.join(''),'latin1');}
 const eol=p.text.match(/\r\n|\n|\r/)?.[0]||'\r\n';
 return Buffer.from((p.text||'#Infobase binding data of the project'+eol)+(p.text&&!/[\r\n]$/.test(p.text)?eol:'')+line+eol,'latin1');
}
async function installedArch(version,roots=[[process.env.ProgramW6432||process.env.ProgramFiles||'C:\\Program Files','x86_64'],[process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','x86']]){
 if(!versionPattern.test(version))throw Error('Некорректная версия платформы.');
 const found=[];
 for(const [root,arch] of roots){
  const f=path.join(root,'1cv8',version,'bin','1cv8.exe');
  if(await fs.stat(f).then(s=>s.isFile(),()=>false))found.push(arch);
 }
 if(!found.length)throw Error('Выбранная платформа не установлена: '+version);
 return found[0];
}
async function readFile(file){
 try{const st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024)throw Error('Некорректный файл привязок EDT.');return await fs.readFile(file);}
 catch(e){if(e.code==='ENOENT')return null;throw e;}
}
const equal=(a,b)=>a===null?b===null:b!==null&&a.equals(b);
export function createBindingAccess({workspace,projectName,resolveArch=installedArch,beforeReplace=async()=>{}}){
 const file=bindingFile(workspace,projectName);
 let queue=Promise.resolve();
 async function preflight(project,version){
  if(!version)return;
  await resolveArch(version);
  const st=await fs.stat(path.dirname(path.dirname(file)));
  if(!st.isDirectory())throw Error('Рабочая область проекта EDT не найдена.');
 }
 function request(op,target,version=''){
  const task=queue.then(async()=>{
   if(target.projectName!==projectName)throw Error('Привязка относится к другому проекту EDT.');
   const id=target.registrationId;keyFor(id);
   const original=await readFile(file),bytes=original||Buffer.alloc(0),old=inspect(bytes,id);
   if(op==='read')return {platform:old.platform,arch:old.arch};
   if(op!=='set')throw Error('Неизвестная операция привязки.');
   const arch=await resolveArch(version),next=editBinding(bytes,id,version,arch);
   if(next.equals(bytes))return {platform:version,arch,backup:null};
   await preflight(projectName,version);
   await fs.mkdir(path.dirname(file),{recursive:true});
   const backup=original?file+'.xandio-'+randomUUID()+'.bak':null;
   if(backup){await fs.writeFile(backup,original,{flag:'wx'});if(!(await fs.readFile(backup)).equals(original))throw Error('Не подтверждена резервная копия привязок EDT.');}
   const tmp=file+'.xandio-'+randomUUID()+'.tmp';
   try{
    const h=await fs.open(tmp,'wx');try{await h.writeFile(next);await h.sync();}finally{await h.close();}
    await beforeReplace();
    if(!equal(original,await readFile(file)))throw Error('EDT изменил файл привязок одновременно. Повторите проверку.');
    await fs.rename(tmp,file);
    const actual=await readFile(file);
    if(!actual?.equals(next))throw Error('Файл привязок изменился после записи.');
    const saved=inspect(actual,id);
    if(saved.platform!==version||saved.arch!==arch)throw Error('Не подтверждена запись платформы EDT.');
    return {platform:saved.platform,arch:saved.arch,backup};
   }finally{await fs.unlink(tmp).catch(()=>{});}
  });queue=task.catch(()=>{});return task;
 }
 return {preflight,request};
}
