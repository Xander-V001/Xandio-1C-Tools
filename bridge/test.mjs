import test from 'node:test';
import assert from 'node:assert/strict';
import {createController} from '../service/core.js';
import {createBridge,createServer} from './bridge.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
const projects=[{id:'salary55',workspace:'W55',project:'P55'},{id:'salary50',workspace:'W50',project:'P50'}];
function setup(){let ps=[],open=false,mcp=null,count=0,clock=1000;let c=createController({projects,same:(a,b)=>a===b,processes:async()=>ps,tcpOpen:async()=>open,mcpProjects:async()=>mcp,pathsOk:()=>true,startProcess:async()=>{count++;return 101},now:()=>clock});return {c,set:(p,o,m)=>{ps=p;open=o;mcp=m},count:()=>count,advance:n=>clock+=n};}
test('ready when process, workspace and actual MCP project match',async()=>{const t=setup();t.set([{pid:1,workspace:'W55'}],true,{workspace:'W55',projects:[{name:'P55',open:true,state:'ready'}]});assert.equal((await t.c.status('salary55')).state,'ready');assert.equal((await t.c.launch('salary55')).ready,true);assert.equal(t.count(),0)});
test('other workspace on same port blocks launch',async()=>{const t=setup();t.set([{pid:1,workspace:'W55'}],true,{workspace:'W55',projects:[]});assert.equal((await t.c.launch('salary50')).state,'blocked-port');assert.equal(t.count(),0)});
test('occupied MCP port blocks start',async()=>{const t=setup();t.set([],true,{workspace:'W55',projects:[]});assert.equal((await t.c.launch('salary50')).state,'blocked-port');assert.equal(t.count(),0)});
test('two EDT workspaces may run; only matching process is selected',async()=>{const t=setup();t.set([{pid:1,workspace:'W55'},{pid:2,workspace:'W50'}],true,{workspace:'W55',projects:[{name:'P55',open:true,state:'ready'}]});assert.equal((await t.c.status('salary55')).ready,true);assert.equal((await t.c.status('salary55')).processes.length,1);assert.equal((await t.c.status('salary50')).state,'blocked-port');assert.equal(t.count(),0)});
test('start once across concurrent requests, then wait for MCP',async()=>{const t=setup();assert.equal((await t.c.status('salary55')).canLaunch,true);await Promise.all([t.c.launch('salary55'),t.c.launch('salary55')]);assert.equal(t.count(),1);assert.equal((await t.c.launch('salary55')).canLaunch,false);assert.equal(t.count(),1);t.set([{pid:101,workspace:'W55'}],false,null);assert.equal((await t.c.status('salary55')).state,'starting');t.set([{pid:101,workspace:'W55'}],true,{workspace:'W55',projects:[{name:'P55',open:true,state:'ready'}]});assert.equal((await t.c.status('salary55')).ready,true)});
test('MCP wrong workspace never yields ready',async()=>{const t=setup();t.set([{pid:1,workspace:'W55'}],true,{workspace:'W50',projects:[{name:'P55',open:true,state:'ready'}]});assert.equal((await t.c.status('salary55')).ready,false)});
test('bridge serializes body exactly as OpenChamber API expects',async()=>{const b=createBridge({getHost:async()=>'http://127.0.0.1:57123',fetchFn:async(u,o)=>{assert.equal(u.pathname,'/api/guests/xandio-1c-tools/service/request');const data=JSON.parse(o.body);assert.deepEqual(data,{method:'POST',path:'/status',body:'{"id":"salary55"}'});return new Response(JSON.stringify({status:200,body:JSON.stringify({project:{id:'salary55'},ready:true,state:'ready'})}))}});assert.equal((await b.call('edt_status',{project:'salary55'})).ready,true);await assert.rejects(b.call('edt_start',{project:'unknown'}));});
test('MCP wait polls read-only, exits on readiness',async()=>{let n=0,clock=0;const b=createBridge({getHost:async()=>'http://127.0.0.1:57123',now:()=>clock,sleep:async ms=>{clock+=ms},fetchFn:async(u,o)=>{assert.equal(JSON.parse(o.body).path,'/status');n++;return new Response(JSON.stringify({status:200,body:JSON.stringify({project:{id:'salary55'},ready:n===3,state:n===3?'ready':'starting'})}))}});assert.equal((await b.call('edt_wait',{project:'salary55',timeoutSeconds:10})).ready,true);assert.equal(n,3)});
test('official MCP SDK handshake and calls via in-memory transport',async()=>{const server=createServer({getHost:async()=>'http://127.0.0.1:57123',fetchFn:async(u,o)=>new Response(JSON.stringify({status:200,body:JSON.stringify({project:{id:'salary55'},ready:true,state:'ready'})}))});const [c,s]=InMemoryTransport.createLinkedPair();const client=new Client({name:'test',version:'1'});await server.connect(s);await client.connect(c);try{const list=await client.listTools();assert.deepEqual(list.tools.map(t=>t.name),['edt_status','edt_start','edt_wait']);const r=await client.callTool({name:'edt_status',arguments:{project:'salary55'}});assert.equal(r.structuredContent.ready,true);const bad=await client.callTool({name:'edt_status',arguments:{project:'invalid'}});assert.equal(bad.isError,true);}finally{await client.close();await server.close()}});

test('distinct project ports permit independent launches and simultaneous ready workspaces',async()=>{
 let ps=[],opens=new Map(),mcps=new Map(),starts=[];
 const c=createController({projects,same:(a,b)=>a===b,processes:async()=>ps,tcpOpen:async p=>!!opens.get(p.id),mcpProjects:async p=>mcps.get(p.id),pathsOk:()=>true,startProcess:async p=>{starts.push(p.id);return starts.length}});
 await Promise.all([c.launch('salary55'),c.launch('salary50'),c.launch('salary55')]);assert.equal(starts.length,2);
 for(const p of projects){ps.push({pid:starts.indexOf(p.id)+1,workspace:p.workspace});opens.set(p.id,true);mcps.set(p.id,{workspace:p.workspace,projects:[{name:p.project,open:true,state:'ready'}]});}
 const result=await Promise.all(projects.map(p=>c.status(p.id)));assert(result.every(s=>s.ready&&s.processes.length===1));assert.notEqual(result[0].processes[0].pid,result[1].processes[0].pid);
});

test('confirmed orphan is cleaned only on requested launch; other workspaces stay intact',async()=>{
 const orphan={pid:44,workspace:'W55'},live={pid:55,workspace:'W50'};let ps=[orphan,live],cleaned=[],starts=0;
 const c=createController({projects,same:(a,b)=>a===b,processes:async()=>ps,tcpOpen:async()=>false,mcpProjects:async()=>null,pathsOk:()=>true,isOrphan:async(p,x)=>p.id==='salary55'&&x===orphan,cleanupOrphan:async(p,x)=>{cleaned.push(x.pid);ps=ps.filter(y=>y!==x)},startProcess:async()=>++starts});
 assert.equal((await c.status('salary55')).state,'orphan');assert.deepEqual(cleaned,[]);
 assert.equal((await c.status('salary50')).state,'starting');
 await Promise.all([c.launch('salary55'),c.launch('salary55')]);assert.deepEqual(cleaned,[44]);assert.equal(starts,1);assert.deepEqual(ps,[live]);
});
test('unproven launcher is never terminated or duplicated',async()=>{
 let cleaned=0,starts=0;
 const c=createController({projects,same:(a,b)=>a===b,processes:async()=>[{pid:44,workspace:'W55'}],tcpOpen:async()=>false,mcpProjects:async()=>null,pathsOk:()=>true,isOrphan:async()=>false,cleanupOrphan:async()=>{cleaned++},startProcess:async()=>++starts});
 assert.equal((await c.launch('salary55')).state,'starting');assert.equal(cleaned,0);assert.equal(starts,0);
});
