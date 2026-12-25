import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {closeBase} from './close-1c.js';
const win=path.win32;
export function suggestPaths({project,type,number},config={projects:[]}){
 const p=config.projects.find(p=>p.id===project),root=type==='issue'?p?.issueRoot:type==='proposal'?p?.proposalRoot:null;
 if(!root||!p?.destinationRoot||!/^\d{1,20}$/.test(String(number)))throw Error('Укажите номер заявки и настройте папки проекта или введите пути вручную.');
 return {source:win.join(root,String(number)),destination:win.join(p.destinationRoot,String(number))};
}
function abs(p,label){
 if(typeof p!=='string'||!p.trim()||p.includes('\0'))throw Error(label+': укажите абсолютный путь.');
 p=p.trim();
 if(!/^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)/.test(p)||/^\\\\[?.]\\/.test(p))throw Error(label+': укажите абсолютный путь Windows.');
 const n=win.normalize(p);if(n===win.parse(n).root)throw Error(label+': корневой каталог недопустим.');
 for(const part of n.slice(win.parse(n).root.length).split('\\'))if(/[<>:"|?*]|[. ]$/.test(part)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))throw Error(label+': недопустимое имя каталога.');
 return n;
}
const lower=p=>win.normalize(p).replace(/[\\]+$/,'').toLowerCase();
const inside=(a,b)=>lower(a)===lower(b)||lower(a).startsWith(lower(b)+'\\');
async function exists(p){try{await fs.lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e;}}
const isLock=n=>/^(?:1cv8.*\.1cl(?:\.cfl)?|1cv8.*\.cfl)$/i.test(n);
async function inspectTree(root,skipLocks=false){
 const files=[],dirs=[];let bytes=0;
 async function walk(rel){
  const entries=await fs.readdir(path.join(root,rel),{withFileTypes:true});
  for(const entry of entries){
   if(skipLocks&&isLock(entry.name))continue;
   const item=path.join(rel,entry.name),full=path.join(root,item);
   const s=await fs.lstat(full);
   if(s.isSymbolicLink())throw Error('Ссылки и точки соединения не поддерживаются: '+item);
   if(s.isDirectory()){dirs.push(item);await walk(item);}
   else if(s.isFile()){files.push({rel:item,size:s.size,mtime:s.mtimeMs});bytes+=s.size;}
   else throw Error('Неподдерживаемый тип файла: '+item);
  }
 }
 await walk('');
 return {files,dirs,bytes};
}
export function createCopyManager({suggest=suggestPaths,release=closeBase,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const jobs=new Map(), reserved=new Set();
 async function checkReplaceable(destination,force){
  const d=await fs.lstat(destination);
  if(!d.isDirectory()||d.isSymbolicLink())throw Error('Назначение не является обычной папкой базы.');
  if(force)return;
  const names=await fs.readdir(destination);
  if(!names.some(n=>n.toLowerCase()==='1cv8.1cd'))throw Error('В существующей папке нет базы 1С.');
  if(names.some(isLock))throw Error('Закройте существующую базу перед повторным копированием.');
 }
 // Подготовка: базу, открытую в 1С, закрываем и заменяем.
 async function moveAway(j,from,to,force){
  let left=[];
  for(let attempt=1;;attempt++){
   try{return await fs.rename(from,to);}
   catch(e){
    if(!force||!['EBUSY','EPERM','EACCES'].includes(e.code))throw e;
    if(attempt>10)throw Error('Не удалось заменить базу: папка занята. '+(left.length?'Её держит: '+left.join(', ')+'.':'Кто её держит, Windows не сообщила.')+' '+from);
   }
   try{
    const found=await release(from);
    for(const p of found)if(p.closed)j.notes.push('База была открыта, закрыли: '+p.name+'.');
    left=found.filter(p=>!p.closed).map(p=>p.name);
   }catch(e){j.notes.push('Не удалось узнать, кто держит базу: '+e.message.slice(0,300));}
   await sleep(1000);
  }
 }
 async function preview(input){
  const source=abs(input.source,'Источник'),destination=abs(input.destination,'Назначение');
  if(inside(source,destination)||inside(destination,source))throw Error('Источник и назначение совпадают или вложены друг в друга.');
  const ss=await fs.lstat(source).catch(e=>{if(e.code==='ENOENT')throw Error('Исходная папка не найдена: '+source);throw e;});
  if(!ss.isDirectory()||ss.isSymbolicLink())throw Error('Источник должен быть обычной папкой.');
  const parent=win.dirname(destination), ps=await fs.lstat(parent).catch(e=>{if(e.code==='ENOENT')throw Error('Родительская папка назначения не найдена: '+parent);throw e;});
  if(!ps.isDirectory()||ps.isSymbolicLink())throw Error('Родительская папка назначения должна быть обычной папкой.');
  const realS=await fs.realpath(source), realP=await fs.realpath(parent), realD=win.join(realP,win.basename(destination));
  if(inside(realS,realD)||inside(realD,realS))throw Error('Фактические пути совпадают или вложены друг в друга.');
  if(await exists(destination)){
   if(input.replaceExisting!==true)throw Error('Папка назначения уже существует. Выберите другой путь: '+destination);
   await checkReplaceable(destination,input.force);
  }
  const names=await fs.readdir(source);
  const base=names.find(n=>n.toLowerCase()==='1cv8.1cd');
  if(!base)throw Error('В исходной папке нет 1Cv8.1CD. Укажите папку с файловой базой.');
  const bs=await fs.lstat(win.join(source,base));
  if(!bs.isFile()||bs.isSymbolicLink()||bs.size===0)throw Error('Файл 1Cv8.1CD отсутствует, пуст или является ссылкой.');
  if(!input.force&&names.some(isLock))throw Error('В источнике найдены файлы блокировки 1С. Используйте закрытую архивную базу; исходник не изменялся.');
  return {source,destination,base,baseBytes:bs.size,baseMtime:bs.mtimeMs,sourceClosedRequired:true};
 }
 async function start(input){
  const p=await preview(input);
  const key=lower(p.destination);
  if(reserved.has(key))throw Error('Копирование в эту папку уже выполняется.');
  if([...jobs.values()].some(j=>j.state==='running'))throw Error('Уже выполняется другая операция копирования.');
  reserved.add(key);
  const id=randomUUID(),j={id,state:'running',phase:'scan',source:p.source,destination:p.destination,filesDone:0,totalFiles:null,bytesDone:0,totalBytes:null,message:'Проверка содержимого исходной папки…',notes:[]};
  jobs.set(id,j);
  void (async()=>{
   let staging=null;
   try{
    const tree=await inspectTree(p.source,input.force);
    const b=tree.files.find(f=>f.rel.toLowerCase()===p.base.toLowerCase());
    if(!b||b.size!==p.baseBytes||b.mtime!==p.baseMtime)throw Error('Исходная база изменилась во время проверки.');
    j.totalFiles=tree.files.length;j.totalBytes=tree.bytes;
    const disk=await fs.statfs(win.dirname(p.destination));
    if(Number(disk.bavail)*Number(disk.bsize)<tree.bytes)throw Error('Недостаточно свободного места в папке назначения.');
    staging=win.join(win.dirname(p.destination),'.xandio-copy-'+id);
    await fs.mkdir(staging);
    j.phase='copy';j.message='Копирование файлов…';
    for(const dir of tree.dirs)await fs.mkdir(win.join(staging,dir),{recursive:true});
    for(const f of tree.files){
     const src=win.join(p.source,f.rel),dst=win.join(staging,f.rel);
     const before=await fs.lstat(src);
     if(!before.isFile()||before.isSymbolicLink()||before.size!==f.size||before.mtimeMs!==f.mtime)throw Error('Исходный файл изменился: '+f.rel);
     await fs.copyFile(src,dst,constants.COPYFILE_EXCL);
     const [after,out]=await Promise.all([fs.lstat(src),fs.lstat(dst)]);
     if(after.size!==f.size||after.mtimeMs!==f.mtime||out.size!==f.size)throw Error('Проверка копии не пройдена: '+f.rel);
     j.filesDone++;j.bytesDone+=f.size;
    }
    j.phase='verify';j.message='Проверка исходника и назначения…';
    const end=await inspectTree(p.source,input.force), initial=new Map(tree.files.map(f=>[f.rel,f]));
    if(end.files.length!==tree.files.length||end.dirs.length!==tree.dirs.length||end.dirs.some(d=>!tree.dirs.includes(d))||end.files.some(f=>{const x=initial.get(f.rel);return !x||x.size!==f.size||x.mtime!==f.mtime}))throw Error('Содержимое источника изменилось во время копирования.');
    let previous=null;
    if(await exists(p.destination)){
     if(input.replaceExisting!==true)throw Error('Папка назначения появилась во время копирования.');
     await checkReplaceable(p.destination,input.force);
     previous=p.destination+'.backup-'+id;
     await moveAway(j,p.destination,previous,input.force);j.backup=previous;
    }
    try{await fs.rename(staging,p.destination);staging=null;}catch(e){if(previous){try{await fs.rename(previous,p.destination);delete j.backup;}catch(restoreError){throw Error(e.message+'; предыдущая база сохранена: '+previous+'; '+restoreError.message);}}throw e;}
    if(previous&&input.discardExisting===true){
     try{await fs.rm(previous,{recursive:true,force:true,maxRetries:5,retryDelay:500});delete j.backup;}
     catch(e){j.notes.push('База заменена, но старую папку удалить не удалось: '+previous+' ('+e.code+').');}
    }
    j.state='succeeded';j.phase='done';j.message='Папка скопирована. Размеры файлов проверены.';
   }catch(e){
    if(input.force&&staging)await fs.rm(staging,{recursive:true,force:true,maxRetries:5,retryDelay:500}).catch(()=>{});
    j.state='failed';j.phase='error';j.message=e.message;if(staging&&await exists(staging).catch(()=>true))j.partialPath=staging;}
   finally{reserved.delete(key);j.finishedAt=new Date().toISOString();}
  })();
  return {...j};
 }
 function get(id){const j=jobs.get(id);if(!j)throw Error('Операция не найдена.');return {...j};}
 return {suggest,preview,start,get,isBusy:()=>[...jobs.values()].some(j=>j.state==='running')};
}
