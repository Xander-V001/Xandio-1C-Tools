import test from 'node:test';
import assert from 'node:assert/strict';
import {createMcpReconnect} from './mcp-reconnect.js';
const directory='C:\\Example\\Repo',id='salary55';
function fixture({initial=['connected','connected'],ready=true,storage=true,wrong=false}={}){
 let states=[...initial],posts=[],reads=0,probes=0;
 const status=async()=>({ready,project:{id,directory},processes:[{pid:42}]});
 const m=createMcpReconnect({status,storageReady:async()=>{probes++;if(!storage)throw Error('offline')},getHost:async()=>'http://127.0.0.1:11111',sleep:async()=>{},fetchFn:async(u,o)=>{
  assert.equal(u.searchParams.get('location[directory]'),directory);
  if(o.method==='POST'){const name=u.pathname.split('/').at(-2);posts.push(name);states[['edt','storagebridge'].indexOf(name)]='connected';return new Response(null,{status:204});}
  reads++;return Response.json({location:{directory:wrong?'C:\\Other':directory},data:[...['edt','storagebridge'].map((name,i)=>({name,status:{status:states[i]}})),{name:'vanessa',status:{status:'failed'}}]});
 }});
 return {m,posts,reads:()=>reads,probes:()=>probes};
}
test('already connected: no mutation',async()=>{const {m,posts}=fixture();assert.equal((await m.ensure(id)).ready,true);assert.deepEqual(posts,[]);});
test('failed EDT and StorageBridge reconnect only these names; concurrent requests deduplicate',async()=>{const {m,posts}=fixture({initial:['failed','failed']});const [a,b]=await Promise.all([m.ensure(id),m.ensure(id)]);assert(a.ready&&b.ready);assert.deepEqual(posts,['edt','storagebridge']);await m.ensure(id);assert.equal(posts.length,2);});
test('closed EDT and unavailable StorageBridge block connection',async()=>{for(const opts of [{ready:false},{storage:false,initial:['failed','failed']}]){const {m,posts}=fixture(opts);assert.equal((await m.ensure(id)).ready,false);assert.equal(posts.length,0);}});
test('automatic mode respects disabled server; manual mode may connect it',async()=>{const {m,posts}=fixture({initial:['disabled','connected']});assert.equal((await m.ensure(id)).ready,false);assert.equal(posts.length,0);assert.equal((await m.ensure(id,{manual:true})).ready,true);assert.deepEqual(posts,['edt']);});
test('wrong project response refuses mutation',async()=>{const {m,posts}=fixture({initial:['failed','failed'],wrong:true});assert.equal((await m.ensure(id)).ready,false);assert.equal(posts.length,0);});
