import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createGitCommitter} from './git-commit.js';
import {createStorageManager} from './storage.js';
const run=promisify(execFile),exe='C:\\Program Files\\Git\\cmd\\git.exe';
async function repoTest(fn){
 const r=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-git-test-'));
 const g=async(...args)=>(await run(exe,['-C',r,...args],{encoding:'utf8'})).stdout;
 try{await g('init','-b','master');await g('config','user.name','Xandio Test');await g('config','user.email','xandio-test@example.invalid');await fs.writeFile(path.join(r,'a.txt'),'initial');await fs.writeFile(path.join(r,'.gitignore'),'ignored.txt\n');await g('add','.');await g('commit','-m','Initial fixture');await fn(r,g);}finally{await fs.rm(r,{recursive:true,force:true});}
}
test('real local commit includes tracked, deleted and new files; ignores ignored files; all message lines start //',async()=>repoTest(async(r,g)=>{
 const c=createGitCommitter();assert.equal((await c.clean(r,'master')).committed,false);await fs.writeFile(path.join(r,'a.txt'),'modified');await fs.writeFile(path.join(r,'новый.txt'),'new');await fs.writeFile(path.join(r,'ignored.txt'),'ignore');const x=await c.clean(r,'master');assert.equal(x.committed,true);assert.equal(x.files,2);assert.equal((await g('status','--porcelain=v1')).trim(),'');const msg=await g('log','-1','--format=%B');assert(msg.trim().split('\n').every(l=>l.startsWith('// ')));assert(msg.includes('новый.txt'));assert.equal((await g('remote')).trim(),'');assert.equal((await c.clean(r,'master')).committed,false);await fs.unlink(path.join(r,'a.txt'));assert.equal((await c.clean(r,'master')).files,1);
}));
test('branch mismatch and merge marker block commit',async()=>repoTest(async(r,g)=>{const c=createGitCommitter();await fs.writeFile(path.join(r,'a.txt'),'changed');await assert.rejects(c.clean(r,'develop'),/Ветка/);await fs.writeFile(path.join(r,'.git','MERGE_HEAD'),(await g('rev-parse','HEAD')).trim()+'\n');await assert.rejects(c.clean(r,'master'),/незавершённая операция/);}));
const project='Z55',snapshot={project,repository:'fixture',branch:'master',observedRevision:10,reviewedRevision:10,pendingCount:0};
function fixture({dirtyRefusal=false,otherFailure=false,commitFailure=false,uncertain=false}={}){
 let seq=[],n=0,c=0;const m=createStorageManager({status:async()=>({ready:true,project:{project,directory:'D:\\fixture'}}),sleep:async()=>{},gitClean:async(repo,branch)=>{seq.push('git');assert.equal(repo,'D:\\fixture');assert.equal(branch,'master');if(commitFailure)throw Error('commit failed');c++;return {committed:true,head:'fixture-'+c,files:1};},call:async(name,args)=>{seq.push(name);if(name==='list_projects')return [project];if(name==='get_storage_status')return snapshot;if(name==='receive_changes'){n++;if(uncertain)throw Error('timeout');let state=n===1&&(dirtyRefusal||otherFailure)?'failed':'completed';return {operationId:'op'+n,project,action:'receive',state,completed:state==='completed',requiresManualRecovery:false,detail:dirtyRefusal&&n===1?'В проекте EDT есть незакоммиченные изменения Git. Сначала выполните коммит всех изменений, затем повторите автоматическое помещение в хранилище.':otherFailure?'Network error':'OK'};}throw Error(name);}});return {m,seq};
}
async function wait(m,j){for(let i=0;i<200&&j.state==='running';i++){await new Promise(r=>setTimeout(r,5));j=m.get(j.id)}return j;}
test('preflight Git commit before receive, one retry only on known dirty refusal',async()=>{const {m,seq}=fixture({dirtyRefusal:true});const j=await wait(m,await m.start('salary55'));assert.equal(j.state,'succeeded',j.message);assert.equal(j.commits.length,2);assert.equal(seq.filter(x=>x==='receive_changes').length,2);assert(seq.indexOf('git')<seq.indexOf('receive_changes'));});
test('other failures and unknown submit outcome do not trigger retry',async()=>{for(const opts of [{otherFailure:true},{uncertain:true}]){const {m,seq}=fixture(opts);const j=await wait(m,await m.start('salary55'));assert.equal(j.state,opts.uncertain?'uncertain':'failed');assert.equal(seq.filter(x=>x==='receive_changes').length,1);assert.equal(seq.filter(x=>x==='git').length,1);}});
test('commit failure prevents receive',async()=>{const {m,seq}=fixture({commitFailure:true});assert.equal((await wait(m,await m.start('salary55'))).state,'failed');assert.equal(seq.includes('receive_changes'),false);});

test('Git root canonicalization permits equivalent Windows junction but refuses nested directory',async()=>repoTest(async(r,g)=>{
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-git-alias-')),link=path.join(parent,'alias');
 try{
  await fs.symlink(r,link,'junction');
  const c=createGitCommitter();
  assert.equal((await c.clean(link,'master')).committed,false);
  const nested=path.join(r,'nested');await fs.mkdir(nested);
  await assert.rejects(c.clean(nested,'master'),/Корень Git/);
 }finally{await fs.unlink(link).catch(()=>{});await fs.rm(parent,{recursive:true,force:true});}
}));
