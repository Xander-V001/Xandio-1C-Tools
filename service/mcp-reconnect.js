import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const defaultNames=['edt','storagebridge'];
const norm=p=>path.win32.normalize(String(p||'')).replace(/[\\/]+$/,'').toLowerCase();
export async function resolveHost(){
 const f=path.join(os.homedir(),'.config','openchamber','settings.json');
 const s=JSON.parse((await fs.readFile(f,'utf8')).replace(/^\uFEFF/,''));
 if(!Number.isInteger(s.desktopLocalPort)||s.desktopLocalPort<1||s.desktopLocalPort>65535)throw Error('Локальный порт OpenChamber не настроен.');
 return 'http://127.0.0.1:'+s.desktopLocalPort;
}
export function createMcpReconnect({getHost=resolveHost,fetchFn=fetch,status,storageReady,names=defaultNames,portReady=async()=>true,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}){
 const active=new Map(),cache=new Map();
 async function request(directory,route,method='GET'){
  const host=new URL(await getHost());
  if(host.protocol!=='http:'||host.hostname!=='127.0.0.1'||host.username||host.password||host.pathname!=='/'||host.search||host.hash)throw Error('Ожидается локальный OpenChamber.');
  const url=new URL(route,host);url.searchParams.set('location[directory]',directory);
  const r=await fetchFn(url,{method,signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!r.ok)throw Error('OpenChamber HTTP '+r.status);
  if(method==='POST'){if(r.status!==204)throw Error('Неожиданный ответ подключения MCP.');return;}
  const j=await r.json();
  if(norm(j.location?.directory)!==norm(directory)||!Array.isArray(j.data))throw Error('OpenCode не подтвердил нужный проект.');
  return j.data;
 }
 async function inspect(p){
  const entries=await request(p.directory,'/api/mcp');
  return names.map(name=>{const a=entries.find(x=>x.name===name);return {name,state:typeof a?.status?.status==='string'?a.status.status:'missing'};});
 }
 async function ensure(id,{manual=false,edtState}={}){
  if(active.has(id))return active.get(id);
  const task=(async()=>{
   try{
    const s=edtState||await status(id);
    if(!s.ready||s.project?.id!==id||!s.project.directory)return {ready:false,servers:[],message:'Сначала дождитесь готовности EDT.'};
    const p=s.project,key=String(s.processes?.[0]?.pid||'')+':'+norm(p.directory);
    const previous=cache.get(id);
    if(!manual&&previous?.key===key&&now()-previous.at<15000)return previous.result;
    let servers=await inspect(p);
    if(servers.some(x=>x.name==='storagebridge'&&x.state!=='connected')){
     try{await storageReady(id);}catch{const result={ready:false,servers,message:'StorageBridge ещё не готов. Повторим проверку.'};cache.set(id,{key,at:now(),result});return result;}
    }
    const attempted=[];
    for(const x of servers){
     if(x.state==='connected'||x.state==='missing'||x.state==='needs_auth'||x.state==='needs_client_registration'||(!manual&&x.state==='disabled'))continue;
     // Only target the two known servers; never disconnect a working connection.
     if(!['failed','disconnected','disabled'].includes(x.state)||!await portReady(p,x.name))continue;
     const current=await status(id);
     if(!current.ready||norm(current.project.directory)!==norm(p.directory)||current.processes?.[0]?.pid!==s.processes?.[0]?.pid)throw Error('Рабочая область EDT изменилась.');
     await request(p.directory,'/api/experimental/mcp/'+x.name+'/connect','POST');attempted.push(x.name);
    }
    if(attempted.length){for(let i=0;i<3;i++){servers=await inspect(p);if(servers.every(x=>x.state==='connected'))break;await sleep(600);}}
    const ready=servers.every(x=>x.state==='connected');
    const result={ready,servers,attempted,message:ready?'MCP проекта подключены в OpenCode.':'Не все MCP подключены в OpenCode: '+servers.filter(x=>x.state!=='connected').map(x=>x.name+' — '+x.state).join(', ')};
    cache.set(id,{key,at:now(),result});return result;
   }catch(e){return {ready:false,servers:[],message:'Проверка MCP OpenCode: '+String(e.message).slice(0,200)};}
  })();
  active.set(id,task);
  try{return await task;}finally{active.delete(id);}
 }
 function invalidate(id){cache.delete(id);}
 return {ensure,invalidate};
}
