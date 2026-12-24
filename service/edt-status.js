import net from 'node:net';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {decodeEdtResult} from './edt-register.js';

const run=promisify(execFile);
const psOptions={encoding:'utf8',timeout:12000,windowsHide:true};
const utf8='[Console]::OutputEncoding=[Text.Encoding]::UTF8; ';
const parseJson=stdout=>JSON.parse(stdout.trim().replace(/^\uFEFF/,''));
const workspaceFromCommandLine=commandLine=>{
 const m=String(commandLine||'').match(/(?:^|\s)-data\s+(?:"([^"]+)"|(\S+))/i);
 return m?.[1]||m?.[2]||null;
};

export async function processes(){
 const cmd = utf8+"$all=@(Get-CimInstance Win32_Process -ErrorAction Stop); $p=@($all|Where-Object Name -eq '1cedt.exe'|ForEach-Object {$v=$_; $w=Get-Process -Id $v.ProcessId -ErrorAction SilentlyContinue; if($w){[pscustomobject]@{ProcessId=$v.ProcessId;CommandLine=$v.CommandLine;ExecutablePath=$v.ExecutablePath;CreatedMs=[DateTimeOffset]::new($v.CreationDate).ToUnixTimeMilliseconds();Children=@($all|Where-Object ParentProcessId -eq $v.ProcessId).Count;Window=$w.MainWindowHandle.ToInt64()}}}); ConvertTo-Json -InputObject $p -Compress";
 const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],psOptions);
 return parseJson(stdout).map(p=>({pid:p.ProcessId,workspace:workspaceFromCommandLine(p.CommandLine),executable:p.ExecutablePath,createdMs:p.CreatedMs,children:p.Children,window:p.Window}));
}

export async function listenerWorkspace(p,exec=run){
 const port=p.edtPort;
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Некорректный номер порта EDT MCP.');
 // A wildcard IPv4 listener also covers loopback. Missing or ambiguous ownership is not proof.
 const cmd=utf8+`$owners=@(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0') } | Select-Object -ExpandProperty OwningProcess -Unique)
 $line=$null
 if($owners.Count -eq 1){
  $listener=Get-CimInstance Win32_Process -Filter ('ProcessId='+$owners[0]) -ErrorAction Stop
  if($listener){
   $edt=$listener
   if($listener.Name -ne '1cedt.exe' -and $listener.ParentProcessId){
    $edt=Get-CimInstance Win32_Process -Filter ('ProcessId='+$listener.ParentProcessId) -ErrorAction Stop
   }
   if($edt.Name -eq '1cedt.exe' -and $edt.CreationDate -le $listener.CreationDate){ $line=$edt.CommandLine }
  }
 }
 ConvertTo-Json -InputObject @{CommandLine=$line} -Compress`;
 let commandLine;
 try{commandLine=parseJson((await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],psOptions)).stdout).CommandLine;}
 catch{throw Error('Не удалось прочитать сведения о процессе в Windows.');}
 const workspace=workspaceFromCommandLine(commandLine);
 return workspace&&path.win32.isAbsolute(workspace)&&path.win32.parse(workspace).root.length>1?workspace:null;
}

export async function tcpOpen(p){return new Promise(resolve=>{const s=net.createConnection({host:'127.0.0.1',port:p.edtPort});const end=v=>{s.destroy();resolve(v)};s.setTimeout(800);s.once('connect',()=>end(true));s.once('error',()=>end(false));s.once('timeout',()=>end(false));});}

export async function mcpProjects(p,request=fetch){
 const url='http://127.0.0.1:'+p.edtPort+'/mcp';
 const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
 async function call(msg){const r=await request(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...msg}),signal:AbortSignal.timeout(8000)});const sid=r.headers.get('mcp-session-id');if(sid)headers['Mcp-Session-Id']=sid;if(!r.ok)throw Error('MCP HTTP '+r.status);const t=await r.text();if(!t.trim())return null;const raw=t.trim().startsWith('{')?t:t.split(/\r?\n/).find(l=>l.startsWith('data:'))?.slice(5);if(!raw)throw Error('MCP: неизвестный ответ');const o=JSON.parse(raw);if(o.error)throw Error(o.error.message);return o.result;}
 try {
  const init=await call({id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'xandio-1c-tools',version:'0.2.0'}}});
  headers['MCP-Protocol-Version']=init.protocolVersion;
  await call({method:'notifications/initialized'});
  const result=await call({id:2,method:'tools/call',params:{name:'list_projects',arguments:{format:'json'}}});
  const {data,error}=decodeEdtResult('list_projects',result);
  if(error||!data?.success||!Array.isArray(data.projects))throw Error(String(data?.error||data?.message||'MCP не вернул список проектов').slice(0,1000));
  return {workspace:data.workspacePath,projects:data.projects.map(p=>({name:p.name,state:p.state,open:p.open,edtProject:p.edtProject,natures:p.natures})),server:init.serverInfo?.name,version:init.serverInfo?.version};
 } finally { if(headers['Mcp-Session-Id'])request(url,{method:'DELETE',headers,signal:AbortSignal.timeout(1000)}).catch(()=>{}); }
}
