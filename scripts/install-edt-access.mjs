import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const cfg=JSON.parse(await fs.readFile(path.join(process.env.LOCALAPPDATA,'Xandio1CTools','environment.json'),'utf8'));
const edt=path.dirname(cfg.edtExe);
if(!(await fs.stat(cfg.edtExe)).isFile())throw Error('EDT executable not found');
const name='org.xander.xandio.edt.access_0.1.0.jar';
const src=path.join(root,'edt-access',name);
const bytes=await fs.readFile(src);
const dir=path.join(edt,'dropins','xandio-edt-access','eclipse','plugins');
await fs.mkdir(dir,{recursive:true});
const dest=path.join(dir,name);
try{await fs.copyFile(src,dest,constants.COPYFILE_EXCL);}catch(e){if(e.code!=='EEXIST')throw e;}
if(!(await fs.readFile(dest)).equals(bytes))throw Error('Existing EDT component differs; no files were overwritten.');
console.log('EDT component staged:',dest);
console.log('EDT was not restarted. Activation requires a normal EDT restart.');
