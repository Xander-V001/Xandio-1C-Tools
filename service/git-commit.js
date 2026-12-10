import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
const norm=p=>path.win32.normalize(p).replace(/[\\/]+$/,'').toLowerCase();
export function createGitCommitter({gitExe='C:\\Program Files\\Git\\cmd\\git.exe'}={}){
 async function git(repo,args,timeout=30000){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'};
  try{return (await run(gitExe,['-C',repo,...args],{env,encoding:'utf8',timeout,maxBuffer:16*1024*1024,windowsHide:true})).stdout;}
  catch(e){throw Error('Git '+args[0]+': '+String(e.stderr||e.message).trim().slice(0,2000));}
 }
 async function identity(repo,branch){
  const root=(await git(repo,['rev-parse','--show-toplevel'])).trim();
  const [canonicalRoot,canonicalRepo]=await Promise.all([fs.realpath(root),fs.realpath(repo)]);
  if(norm(canonicalRoot)!==norm(canonicalRepo))throw Error('Корень Git не совпадает с выбранным проектом.');
  const current=(await git(repo,['branch','--show-current'])).trim();
  if(!current||current!==branch)throw Error('Ветка Git изменилась или HEAD отсоединён.');
  const head=(await git(repo,['rev-parse','--verify','HEAD'])).trim();
  for(const marker of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer','BISECT_LOG']){
   const p=(await git(repo,['rev-parse','--path-format=absolute','--git-path',marker])).trim();
   if(await fs.stat(p).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))throw Error('В репозитории выполняется незавершённая операция Git: '+marker);
  }
  return {head,current};
 }
 async function clean(repo,branch){
  const base=await identity(repo,branch);
  const changes=await git(repo,['status','--porcelain=v1','-z','--untracked-files=normal']);
  if(!changes)return {committed:false,head:base.head,files:0};
  if((await git(repo,['ls-files','-u','-z'])).length)throw Error('Есть неразрешённые конфликты Git. Автоматический коммит невозможен.');
  const before=await identity(repo,branch);
  if(before.head!==base.head)throw Error('HEAD изменился перед коммитом.');
  await git(repo,['add','-A','--','.'],120000);
  const entries=(await git(repo,['diff','--cached','--name-status','--no-renames','-z'])).split('\0').filter(Boolean);
  if(!entries.length){
   if(await git(repo,['status','--porcelain=v1','-z','--untracked-files=normal']))throw Error('После git add остались незакоммиченные изменения.');
   return {committed:false,head:base.head,files:0};
  }
  if(entries.length%2)throw Error('Не удалось разобрать перечень изменений Git.');
  const labels={A:'Добавлен',M:'Изменён',D:'Удалён',T:'Изменён тип',U:'Конфликт',X:'Изменён',B:'Изменён'};
  const lines=['// Сохранение локальных изменений перед получением из хранилища','// Ветка: '+branch];
  for(let i=0;i<entries.length;i+=2){
   const f=entries[i+1].replace(/[\r\n\x00-\x1f]/g,c=>JSON.stringify(c).slice(1,-1));
   lines.push('// '+(labels[entries[i]]||entries[i])+': '+f);
  }
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-git-'));
  try{
   const msg=path.join(temp,'message.txt');await fs.writeFile(msg,lines.join('\n')+'\n','utf8');
   if((await identity(repo,branch)).head!==base.head)throw Error('HEAD изменился перед коммитом.');
   await git(repo,['commit','--file',msg,'--cleanup=verbatim'],120000);
  }finally{await fs.rm(temp,{recursive:true,force:true});}
  const after=await identity(repo,branch);
  if(after.head===base.head)throw Error('Git не подтвердил создание коммита.');
  if(await git(repo,['status','--porcelain=v1','-z','--untracked-files=normal']))throw Error('Коммит создан, но рабочее дерево снова изменилось. Получение не запускается. Коммит: '+after.head);
  return {committed:true,head:after.head,files:entries.length/2};
 }
 return {clean};
}
