import assert from 'node:assert/strict';
import test from 'node:test';
import {createController} from './core.js';
import {listenerWorkspace,mcpProjects} from './edt-status.js';

const p={id:'fixture',project:'Demo',workspace:'X:\\Область теста',edtPort:28468};
const listed={name:p.project,open:true,state:'ready'};
function fixture({workspacePath,owner,state='ready',isError=false}={}){
 let lookups=0;
 const data={success:true,workspace:'Область теста~1234abcd',workspacePath,projects:[{...listed,state}]};
 const request=async(_url,{body})=>{
  const {method,params}=JSON.parse(body);
  if(method==='initialize')return Response.json({result:{protocolVersion:'2025-03-26'}});
  if(method==='notifications/initialized')return new Response(null,{status:202});
  assert.deepEqual(params,{name:'list_projects',arguments:{format:'json'}});
  return Response.json({result:isError?{isError:true,structuredContent:{success:false,error:'Workspace is loading'}}:{structuredContent:data}});
 };
 const {status}=createController({
  projects:[p],same:(a,b)=>a.toLowerCase()===b.toLowerCase(),
  processes:async()=>[{workspace:p.workspace}],tcpOpen:async()=>true,pathsOk:()=>true,
  mcpProjects:project=>mcpProjects(project,request),
  listenerWorkspace:async project=>{assert.equal(project.edtPort,p.edtPort);lookups++;return owner;}
 });
 return {status:()=>status(p.id),lookups:()=>lookups};
}

test('old list_projects uses workspacePath without looking up the listener',async()=>{
 const f=fixture({workspacePath:p.workspace,owner:'X:\\Чужая область'});
 assert.equal((await f.status()).state,'ready');
 assert.equal(f.lookups(),0);
});

test('new list_projects is ready when the listener belongs to the project workspace',async()=>{
 const f=fixture({owner:p.workspace});
 const s=await f.status();
 assert.equal(s.state,'ready');
 assert.equal(s.mcp.workspace,p.workspace);
 assert.equal(f.lookups(),1);
});

test('new list_projects blocks a listener from a different workspace even with a matching project name',async()=>{
 const s=await fixture({owner:'Y:\\Область теста'}).status();
 assert.equal(s.state,'blocked-port');
 assert.equal(s.canLaunch,false);
});

test('new list_projects never guesses the workspace from its label when the listener is unknown',async()=>{
 const s=await fixture().status();
 assert.equal(s.state,'starting');
 assert.equal(s.ready,false);
 assert.match(s.message,/Не удалось определить рабочую область EDT по владельцу порта 28468/);
});

test('a project still initializing stays starting even with a verified workspace',async()=>{
 const s=await fixture({owner:p.workspace,state:'loading'}).status();
 assert.equal(s.state,'starting');
 assert.equal(s.ready,false);
});

test('an MCP error is visible without stopping the startup wait',async()=>{
 const f=fixture({isError:true});
 const s=await f.status();
 assert.equal(s.state,'starting');
 assert.equal(s.mcpError,'Workspace is loading');
 assert.match(s.message,/Workspace is loading/);
 assert.equal(f.lookups(),0);
});

test('listener lookup validates port and parses only a full -data path',async()=>{
 const read=cmdLine=>async(exe,args,opts)=>{
  assert.equal(exe,'powershell.exe');
  assert.match(args.at(-1),/Get-NetTCPConnection -State Listen -LocalPort 28468/);
  assert.equal(opts.encoding,'utf8');
  assert(opts.timeout>0);
  return {stdout:'\uFEFF'+JSON.stringify({CommandLine:cmdLine})};
 };
 assert.equal(await listenerWorkspace(p,read(`"X:\\Tools\\1cedt.exe" -data "${p.workspace}" -vmargs`)),p.workspace);
 assert.equal(await listenerWorkspace(p,read('1cedt.exe -data relative')),null);
 await assert.rejects(listenerWorkspace({edtPort:28468.5},()=>assert.fail('PowerShell must not run')),/порт/);
});
