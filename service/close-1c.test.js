// Настоящие процессы: копия node.exe под именем 1cv8.exe держит файл во временной папке.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createCopyManager} from './copy.js';
import {closeBase} from './close-1c.js';

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-close-')),children=[];
 t.after(async()=>{
  for(const c of children)if(c.exitCode===null&&c.signalCode===null){c.kill();await once(c,'exit');}
  await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 });
 const source=path.join(root,'источник'),destination=path.join(root,'база 1'),exe=path.join(root,'1cv8.exe');
 await fs.mkdir(source);await fs.mkdir(destination);await fs.copyFile(process.execPath,exe);
 await fs.writeFile(path.join(source,'1Cv8.1CD'),'new');await fs.writeFile(path.join(source,'1Cv8.1CD.cfl'),'');
 await fs.writeFile(path.join(destination,'1Cv8.1CD'),'old');await fs.writeFile(path.join(destination,'1Cv8.1CD.cfl'),'');
 async function hold(program,...args){
  const file=path.join(destination,'1Cv8.1CD');
  const c=spawn(program,['-e',`require('fs').openSync(${JSON.stringify(file)},'r');console.log('open');setInterval(()=>{},1000)`,'--',...args],{stdio:['ignore','pipe','inherit'],windowsHide:true});
  children.push(c);await once(c.stdout,'data');return c;
 }
 async function copy(options={}){
  const m=createCopyManager({sleep:ms=>new Promise(r=>setTimeout(r,ms/20)),...options});
  let j=await m.start({source,destination,replaceExisting:true,discardExisting:true,force:true});
  while(j.state==='running'){await new Promise(r=>setTimeout(r,25));j=m.get(j.id);}
  return j;
 }
 const base=()=>fs.readFile(path.join(destination,'1Cv8.1CD'),'utf8');
 const folders=async()=>(await fs.readdir(root)).sort();
 return {root,source,destination,exe,hold,copy,base,folders};
}
const clean=['1cv8.exe','база 1','источник'];

test('stale lock files neither stop the replacement nor get copied',async t=>{
 const f=await fixture(t),j=await f.copy({release:()=>assert.fail('nothing to close')});
 assert.equal(j.state,'succeeded',j.message);assert.equal(await f.base(),'new');
 assert.deepEqual(await fs.readdir(f.destination),['1Cv8.1CD']);
 assert.deepEqual((await fs.readdir(f.source)).sort(),['1Cv8.1CD','1Cv8.1CD.cfl']);
 assert.deepEqual(await f.folders(),clean);
});

test('1C holding the base is closed and the base is replaced',async t=>{
 const f=await fixture(t),c=await f.hold(f.exe,'/IBNameЛюбое имя'),exit=once(c,'exit'),j=await f.copy();
 assert.equal(j.state,'succeeded',j.message);await exit;
 assert.equal(await f.base(),'new');assert(j.notes.some(n=>n.includes('PID '+c.pid)));
 assert.deepEqual(await f.folders(),clean);
});

test('1C started with this very path is closed',async t=>{
 const f=await fixture(t),c=await f.hold(f.exe,'/F',f.destination,'/AgentMode');
 assert.deepEqual(await closeBase(f.destination),[{name:`1cv8 (PID ${c.pid})`,closed:true}]);
});

test('another program and 1C of another base stay open, are named, the old base survives',async t=>{
 const f=await fixture(t),node=await f.hold(process.execPath),other=await f.hold(f.exe,'/F',f.destination+'0'),j=await f.copy({release:async d=>{
  const found=await closeBase(d);assert(found.every(p=>!p.closed));return found;
 }});
 assert.equal(j.state,'failed');
 for(const c of [node,other]){assert.equal(c.exitCode,null);assert(j.message.includes('PID '+c.pid),j.message);}
 assert.equal(await f.base(),'old');assert.deepEqual(await f.folders(),clean);
});
