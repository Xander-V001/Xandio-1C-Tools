import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const env=JSON.parse(await fs.readFile(path.join(process.env.LOCALAPPDATA,'Xandio1CTools','environment.json'),'utf8'));
const edt=path.dirname(env.edtExe),jdk=path.dirname(env.javaExe);
const info=await fs.readFile(path.join(edt,'configuration','org.eclipse.equinox.simpleconfigurator','bundles.info'),'utf8');
const cp=[];
for(const line of info.split(/\r?\n/)){
 if(line.startsWith('#'))continue;
 const fields=line.split(',');let loc=fields[2];
 if(!loc)continue;
 if(loc.startsWith('reference:'))loc=loc.slice(10);
 let f;try{f=loc.startsWith('file:/')?fileURLToPath(loc):path.resolve(edt,'plugins',loc.replace(/^file:/,''));}catch{continue}
 if(await fs.stat(f).then(s=>s.isFile()||s.isDirectory(),()=>false))cp.push(f);
}
if(!cp.some(f=>f.includes('platform.services.core_24.')))throw Error('EDT 2026.2 active bundles not found');
const work=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-edt-access-'));
try{
 const classes=path.join(work,'classes');await fs.mkdir(classes);
 const quote=s=>'"'+s.replace(/\\/g,'/')+'"';
 const source=path.join(root,'edt-access-src','src','org','xander','xandio','edt','access');
 const args=['--release','17','-encoding','UTF-8','-classpath',quote(cp.join(path.delimiter)),'-d',quote(classes),quote(path.join(source,'Activator.java')),quote(path.join(source,'Startup.java'))];
 const argfile=path.join(work,'javac.args');await fs.writeFile(argfile,args.join('\n'),'utf8');
 execFileSync(path.join(jdk,'javac.exe'),['@'+argfile],{stdio:'inherit',windowsHide:true});
 const out=path.join(root,'edt-access');await fs.mkdir(out,{recursive:true});
 const jar=path.join(out,'org.xander.xandio.edt.access_0.1.0.jar');
 execFileSync(path.join(jdk,'jar.exe'),['--create','--file',jar,'--manifest',path.join(root,'edt-access-src','META-INF','MANIFEST.MF'),'-C',classes,'.','-C',path.join(root,'edt-access-src'),'plugin.xml'],{stdio:'inherit',windowsHide:true});
 console.log('Built',jar);
}finally{await fs.rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
