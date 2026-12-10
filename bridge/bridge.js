// MCP adapter for the installed OpenChamber extension; does not launch a second controller.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const ids=['awards','salary50','salary55'];
const projectSchema={type:'string',enum:ids,description:'awards = AwardsEDT, salary50 = Зарплата 5.0, salary55 = Зарплата 5.5'};
const tools=[
 {name:'edt_status',description:'Read the actual EDT workspace and verify the selected project is ready via EDT MCP. Never starts or stops EDT.',inputSchema:{type:'object',properties:{project:projectSchema},required:['project'],additionalProperties:false},annotations:{readOnlyHint:true,idempotentHint:true}},
 {name:'edt_start',description:'Start the selected EDT workspace only if no EDT is running. Returns immediately with current state. Never stops an existing EDT or switches a busy workspace.',inputSchema:{type:'object',properties:{project:projectSchema},required:['project'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true}},
 {name:'edt_wait',description:'Wait for the selected EDT project to become ready without starting or stopping anything. Returns status after up to 45 seconds. Call again if still starting.',inputSchema:{type:'object',properties:{project:projectSchema,timeoutSeconds:{type:'integer',minimum:1,maximum:45,default:25}},required:['project'],additionalProperties:false},annotations:{readOnlyHint:true,idempotentHint:true}}
];
export async function resolveHost(){
 const f=path.join(os.homedir(),'.config','openchamber','settings.json');
 const s=JSON.parse((await fs.readFile(f,'utf8')).replace(/^\uFEFF/,''));
 const p=s.desktopLocalPort;
 if(!Number.isInteger(p)||p<1||p>65535)throw Error('OpenChamber desktopLocalPort is missing or invalid');
 return 'http://127.0.0.1:'+p;
}
export function createBridge({getHost=resolveHost,fetchFn=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}={}){
 async function request(route,id){
  const u=new URL('/api/guests/xandio-1c-tools/service/request',await getHost());
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')throw Error('Expected local OpenChamber host');
  const r=await fetchFn(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method:'POST',path:route,body:JSON.stringify({id})}),signal:AbortSignal.timeout(20000),redirect:'error'});
  const data=await r.json();
  if(!r.ok||data.status!==200)throw Error('OpenChamber service unavailable: HTTP '+r.status+' / '+(data.status??data.error??'unknown'));
  const b=typeof data.body==='string'?JSON.parse(data.body):data.body;
  if(!b||b.project?.id!==id||typeof b.ready!=='boolean')throw Error('Unexpected plugin response');
  return b;
 }
 async function call(name,args={}){
  if(!ids.includes(args.project))throw Error('Unknown project. Use awards, salary50 or salary55.');
  if(name==='edt_status')return request('/status',args.project);
  if(name==='edt_start'){const current=await request('/status',args.project);if(typeof current.state!=='string')throw Error('Install Xandio 1C Tools v0.2.0 before using edt_start.');return current.canLaunch?request('/launch',args.project):current;}
  if(name==='edt_wait'){
   const seconds=args.timeoutSeconds??25;
   if(!Number.isInteger(seconds)||seconds<1||seconds>45)throw Error('timeoutSeconds must be an integer from 1 to 45');
   const end=now()+seconds*1000;
   let b=await request('/status',args.project);if(typeof b.state!=='string')throw Error('Install Xandio 1C Tools v0.2.0 before using edt_wait.');
   while(!b.ready&&b.state==='starting'&&now()<end){
    await sleep(Math.min(2000,Math.max(0,end-now())));
    if(now()>=end)break;
    b=await request('/status',args.project);
   }
   return {...b,timedOut:!b.ready&&b.state==='starting'&&now()>=end};
  }
  throw Error('Unknown tool: '+name);
 }
 return {call};
}
export function createServer(deps){
 const bridge=createBridge(deps);
 const server=new Server({name:'xandio-1c-tools',version:'0.2.0'},{capabilities:{tools:{}}});
 server.setRequestHandler(ListToolsRequestSchema,async()=>({tools}));
 server.setRequestHandler(CallToolRequestSchema,async r=>{
  try{const result=await bridge.call(r.params.name,r.params.arguments);return {content:[{type:'text',text:JSON.stringify(result,null,2)}],structuredContent:result};}
  catch(e){return {isError:true,content:[{type:'text',text:e.message}]};}
 });
 return server;
}
