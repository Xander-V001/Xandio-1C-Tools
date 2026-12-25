
import http from 'node:http';
import {createMcpReconnect} from './mcp-reconnect.js';
import {createPreparation} from './preparation.js';
import {getPlatforms} from './user-options.js';
import {loadConfig,saveConfig,configuredProjects} from './environment.js';
import {suggestPaths} from './copy.js';
import {edtCall} from './edt-register.js';
import {storageCall} from './storage.js';
const config=loadConfig();
import {createUpdateManager} from './database-update.js';
import {createGitCommitter} from './git-commit.js';
import {createStorageManager} from './storage.js';
import {createPreferences,readUsers} from './user-options.js';
import {createEdtRegistrar} from './edt-register.js';
import {createAccessConfigurator} from './edt-access.js';
const preferences=createPreferences();
import {createRegistrar,registerFromPanel} from './launcher.js';
const registrar=createRegistrar();
import {createCopyManager} from './copy.js';
import {closeLauncher} from './close-1c.js';
const copies=createCopyManager({suggest:input=>suggestPaths(input,config)});
import {createController} from './core.js';
import {confirmedOrphan} from './edt-lifecycle.js';
import {listenerWorkspace,mcpProjects,processes,tcpOpen} from './edt-status.js';
import {createOtherProjectGuard} from './edt-existing.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const projects = configuredProjects(config);
const edt = config.edtExe;
const java = config.javaExe;
const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN;
if (!port || !token) throw new Error('Missing host service configuration');
const norm = s => path.win32.normalize(s || '').replace(/[\\/]+$/, '').toLowerCase();
const same = (a,b) => norm(a) === norm(b);
async function cleanupOrphan(p,proc){
 // Only the specific launcher, after checking fresh evidence. Never kill its children or any 1C client.
 if(!await confirmedOrphan(p,proc,{edtExe:edt,same}))throw Error('Завершение EDT не подтверждено повторно.');
 const psQuote=s=>"'"+String(s).replace(/'/g,"''")+"'";
 const ports=[p.edtPort,p.storagePort,p.codepilotPort];
 if(!Number.isSafeInteger(proc.pid)||!Number.isSafeInteger(proc.createdMs)||!ports.every(Number.isSafeInteger))throw Error('Некорректная цель очистки EDT.');
 const cmd="[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; $id="+proc.pid+"; $all=@(Get-CimInstance Win32_Process); $v=$all|Where-Object ProcessId -eq $id; if(!$v){return}; $w=Get-Process -Id $id -ErrorAction Stop; if($v.Name -ne '1cedt.exe' -or $v.ExecutablePath -ne "+psQuote(proc.executable)+" -or ([DateTimeOffset]::new($v.CreationDate).ToUnixTimeMilliseconds()) -ne "+proc.createdMs+" -or $w.MainWindowHandle.ToInt64() -ne 0 -or @($all|Where-Object ParentProcessId -eq $id).Count -ne 0){throw 'EDT process changed'}; $match=[regex]::Match($v.CommandLine,'(?:^|\\s)-data\\s+(?:\"([^\"]+)\"|(\\S+))',[Text.RegularExpressions.RegexOptions]::IgnoreCase); $ws=if($match.Groups[1].Success){$match.Groups[1].Value}else{$match.Groups[2].Value}; if($ws -ne "+psQuote(proc.workspace)+"){throw 'EDT workspace changed'}; $listeners=@(Get-NetTCPConnection -State Listen); if($listeners|Where-Object LocalPort -in "+ports.join(',')+"){throw 'Project port is active'}; Stop-Process -Id $id -ErrorAction Stop; $w.WaitForExit(3000)|Out-Null";
 await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{encoding:'utf8',timeout:15000,windowsHide:true});
}
const {status,launch}=createController({projects,same,processes,tcpOpen,mcpProjects,listenerWorkspace,isOrphan:(p,proc)=>confirmedOrphan(p,proc,{edtExe:edt,same}),cleanupOrphan,pathsOk:p=>fs.existsSync(edt)&&fs.existsSync(java)&&fs.existsSync(path.join(p.workspace,'.metadata')),startProcess:async p=>{
 const child=spawn(edt,['-data',p.workspace,'-vm',java,'--launcher.appendVmargs','-vmargs','-Djava.library.path=','-Xmx'+config.heapMb+'m'],{detached:true,stdio:'ignore',windowsHide:false,cwd:p.workspace});
 await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',fail);});
 child.unref();return child.pid;
}});
const managers=new Map();
function context(id){const m=managers.get(id);if(!m)throw Error('Проект не настроен.');return m;}
function owner(kind,id){
 for(const m of managers.values()){try{m[kind].get(id);return m[kind];}catch{}}
 throw Error('Операция не найдена.');
}
function previewOwner(id){
 for(const m of managers.values())if(m.updates.hasPreview(id))return m.updates;
 throw Error('Предварительная проверка не найдена.');
}
function serial(){let tail=Promise.resolve();return fn=>{const task=tail.then(fn,fn);tail=task.catch(()=>{});return task;};}
const copyLock=serial(),registrationLock=serial();
const gitClean=createGitCommitter({gitExe:config.gitExe}).clean;
let manualInFlight=false;
const anyPreparation=()=>[...managers.values()].some(m=>m.preparation.isBusy());
const anyJob=()=>copies.isBusy()||registrar.isBusy()||[...managers.values()].some(m=>m.edtRegistrar.isBusy()||m.storage.isBusy()||m.updates.isBusy());
const anyRunning=()=>copies.isBusy()||registrar.isBusy()||[...managers.values()].some(m=>m.edtRegistrar.isBusy()||m.storage.latest(m.projectId)?.state==='running'||m.updates.latest(m.projectId)?.state==='running');
const checkOtherProjects=createOtherProjectGuard({projects,status,tcpOpen,same,call:(p,name,args)=>edtCall(name,args,10000,p.edtPort)});
for(const p of projects){
 const callEdt=(name,args,timeout)=>edtCall(name,args,timeout,p.edtPort);
 const access=createAccessConfigurator({call:callEdt});
 const edtRegistrar=createEdtRegistrar({status,call:callEdt,configure:access.configure,reuseExisting:true,launcher:registrar,checkOtherProjects});
 const storage=createStorageManager({status,call:(name,args,timeout)=>storageCall(name,args,timeout,p.storagePort),gitClean});
 const updates=createUpdateManager({status,call:callEdt,registrationIds:edtRegistrar.registrationIds,storageLatest:storage.latest});
 const preparation=createPreparation({status,launch,copies,launcher:registrar,closeLauncher,edtRegistrar,storage,updates,copyLock,registrationLock,confirmLauncher:access.confirmLauncher,manualBusy:()=>manualInFlight||edtRegistrar.isBusy()||storage.isBusy()||updates.isBusy()});
 managers.set(p.id,{projectId:p.id,callEdt,edtRegistrar,storage,updates,preparation});
}
const reconnect=createMcpReconnect({status,storageReady:id=>context(id).storage.inspect(id),names:['edt','storagebridge','codepilot1c'],portReady:(p,name)=>name!=='codepilot1c'||tcpOpen({edtPort:p.codepilotPort})});
const connections=new Map(),connectionRuns=new Map();
const waiting={ready:false,edtReady:false,pending:false,servers:[],message:'ожидание EDT'};
function connectionState(id){return connections.get(id)||waiting;}
function clearConnection(id){connections.delete(id);reconnect.invalidate(id);}
function queueReconnect(id,manual=false,edtState){
 if(connectionRuns.has(id))return;
 const pending={...connectionState(id),edtReady:true,pending:true,message:'проверка подключения…'};
 connections.set(id,pending);
 const task=reconnect.ensure(id,{manual,edtState}).then(result=>{if(connections.get(id)===pending)connections.set(id,{...result,edtReady:true,pending:false});}).finally(()=>connectionRuns.delete(id));
 connectionRuns.set(id,task);
}
let watching=false;
async function watchEdt(){
 if(watching)return;watching=true;
 try{
  await Promise.all(projects.map(async p=>{try{const s=await status(p.id);if(s.ready)queueReconnect(p.id,false,s);else clearConnection(p.id);}catch{clearConnection(p.id);}}));
 }catch{}finally{watching=false;}
}
const manualBusy=()=>manualInFlight||anyJob();
const destinations=new Map();
function startPreparation(input,resumeId=null){const p=context(input.project).preparation,key=norm(input.destination);for(const [id,entry] of destinations){if(!context(id).preparation.isBusy())destinations.delete(id);else if(id!==input.project&&(entry===key||entry.startsWith(key+'\\')||key.startsWith(entry+'\\')))throw Error('Эта папка уже используется другой подготовкой.');}if(p.isBusy())throw Error('Подготовка этого проекта уже выполняется.');destinations.set(input.project,key);return (resumeId?p.resume(resumeId,input.password||''):p.start(input)).catch(e=>{destinations.delete(input.project);throw e;});}
const mutations=new Set(['/copy/start','/launcher/register','/edt-registration/start','/storage/start','/storage/resume','/database-update/start','/database-update/resume','/configuration']);
async function body(req){let t='';for await(const chunk of req){t+=chunk;if(t.length>32768)throw Error('Request too large')}return JSON.parse(t||'{}')}
const server=http.createServer(async(req,res)=>{
 let manualLock=false;
 const send=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(v))};
 if(req.headers.authorization!=='Bearer '+token)return send(401,{error:'unauthorized'});
 try{
 const url=new URL(req.url,'http://127.0.0.1');
 if(req.method==='POST'&&mutations.has(url.pathname)){
  if(anyPreparation()||manualInFlight)return send(409,{error:'Другая операция уже выполняется.'});
  if(!url.pathname.endsWith('/resume')&&manualBusy())return send(409,{error:'Сначала завершите текущую операцию или проверьте её результат.'});
  manualInFlight=true;manualLock=true;
 }
 if(req.method==='POST'&&url.pathname==='/preparation/start')return send(200,await startPreparation(await body(req)));
 if(req.method==='POST'&&url.pathname==='/preparation/resume'){const b=await body(req),p=owner('preparation',b.id),j=p.get(b.id);return send(200,await startPreparation({project:j.projectId,destination:j.target.destination,password:b.password},b.id));}
 if(req.method==='GET'&&url.pathname==='/preparation/latest')return send(200,{job:context(url.searchParams.get('project')).preparation.latest()});
 if(req.method==='GET'&&url.pathname.startsWith('/preparation/job/'))return send(200,owner('preparation',url.pathname.slice('/preparation/job/'.length)).get(url.pathname.slice('/preparation/job/'.length)));

 if(req.method==='GET'&&url.pathname==='/health')return send(200,{ok:true});
 if(req.method==='GET'&&url.pathname==='/configuration')return send(200,{saved:loadConfig(),active:config});
 if(req.method==='POST'&&url.pathname==='/configuration')return send(200,{saved:await saveConfig(await body(req)),reloadRequired:true});
 if(req.method==='GET'&&url.pathname==='/projects')return send(200,{projects});
 if(req.method==='POST'&&url.pathname==='/status'){const id=(await body(req)).id;const s=await status(id);if(s.ready)queueReconnect(id,false,s);else clearConnection(id);return send(200,{...s,agentMcp:connectionState(id)});}
 if(req.method==='POST'&&url.pathname==='/mcp/state'){const id=(await body(req)).id;if(!projects.some(p=>p.id===id))throw Error('Неизвестный проект.');return send(200,connectionState(id));}
 if(req.method==='POST'&&url.pathname==='/mcp/reconnect'){const id=(await body(req)).id;if(!projects.some(p=>p.id===id))throw Error('Неизвестный проект.');const s=await status(id);if(!s.ready){clearConnection(id);return send(200,connectionState(id));}queueReconnect(id,true,s);return send(200,connectionState(id));}
 if(req.method==='POST'&&url.pathname==='/launch')return send(200,await launch((await body(req)).id));
 if(req.method==='POST'&&url.pathname==='/copy/suggest')return send(200,copies.suggest(await body(req)));
 if(req.method==='POST'&&url.pathname==='/copy/preview')return send(200,await copies.preview(await body(req)));
 if(req.method==='POST'&&url.pathname==='/copy/start')return send(200,await copies.start(await body(req)));
 if(req.method==='GET'&&url.pathname.startsWith('/copy/job/'))return send(200,copies.get(url.pathname.slice(10)));
 if(req.method==='POST'&&url.pathname==='/launcher/register'){const b=await body(req);return send(200,await registerFromPanel(b,{registrar,status,call:context(b.project).callEdt}));}
 if(req.method==='POST'&&url.pathname==='/options/platforms'){const b=await body(req);return send(200,await preferences.list(b.project));}
 if(req.method==='POST'&&url.pathname==='/options/default-platform'){const b=await body(req);return send(200,await preferences.save(b.project,b.version));}
 if(req.method==='POST'&&url.pathname==='/options/users'){const b=await body(req);return send(200,await readUsers(b.destination));}
 if(req.method==='POST'&&url.pathname==='/edt-registration/start'){const b=await body(req);return send(200,await context(b.project).edtRegistrar.start(b));}
 if(req.method==='GET'&&url.pathname.startsWith('/edt-registration/job/'))return send(200,owner('edtRegistrar',url.pathname.slice('/edt-registration/job/'.length)).get(url.pathname.slice('/edt-registration/job/'.length)));
 if(req.method==='POST'&&url.pathname==='/storage/status'){const b=await body(req);return send(200,await context(b.project).storage.inspect(b.project));}
 if(req.method==='POST'&&url.pathname==='/storage/start'){const b=await body(req);return send(200,await context(b.project).storage.start(b.project));}
 if(req.method==='POST'&&url.pathname==='/storage/latest'){const b=await body(req);return send(200,{job:context(b.project).storage.latest(b.project)});}
 if(req.method==='POST'&&url.pathname==='/storage/resume')return send(200,await (async b=>owner('storage',b.id).resume(b.id))(await body(req)));
 if(req.method==='GET'&&url.pathname.startsWith('/storage/job/'))return send(200,owner('storage',url.pathname.slice('/storage/job/'.length)).get(url.pathname.slice('/storage/job/'.length)));
 if(req.method==='POST'&&url.pathname==='/database-update/preview')return send(200,await (async b=>context(b.project).updates.preview(b))(await body(req)));
 if(req.method==='POST'&&url.pathname==='/database-update/start')return send(200,await (async b=>previewOwner(b.id).start(b.id))(await body(req)));
 if(req.method==='POST'&&url.pathname==='/database-update/latest'){const b=await body(req);return send(200,{job:context(b.project).updates.latest(b.project)});}
 if(req.method==='POST'&&url.pathname==='/database-update/resume')return send(200,await (async b=>owner('updates',b.id).resume(b.id))(await body(req)));
 if(req.method==='GET'&&url.pathname.startsWith('/database-update/job/'))return send(200,owner('updates',url.pathname.slice('/database-update/job/'.length)).get(url.pathname.slice('/database-update/job/'.length)));
 return send(404,{error:'not found'});
 }catch(e){send(500,{error:e.message});}finally{if(manualLock)manualInFlight=false;}
});
server.listen(port,'127.0.0.1');
const monitor=setInterval(()=>void watchEdt(),20000);monitor.unref();void watchEdt();
