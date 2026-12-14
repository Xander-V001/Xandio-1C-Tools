import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bindingFile,editBinding,createBindingAccess} from './edt-binding.js';
const id='11111111-2222-4333-8444-555555555555',other='22222222-3333-4444-8555-666666666666';
const key='com._1c.g5.v8.dt.platform.services.core/infobaseBinding/';
const value='com._1c.g5.v8.dt.platform.services.core.resolvableInstallations.fixed\\:com._1c.g5.v8.dt.platform.services.core.runtimeType.EnterprisePlatform\\=';
const old=Buffer.from('#Infobase binding data of the project\r\n#timestamp\r\n'+key+other+'='+value+'8.5.1.1302\\=x86\r\n'+key+id+'='+value+'8.5.1.1529\\=x86_64\r\n','latin1');
const target={projectName:'Fixture',registrationId:id};
test('change exact UUID only, preserve all other bytes and line endings',()=>{
 const next=editBinding(old,id,'8.5.1.1621','x86_64');
 assert.equal(next.toString('latin1'),old.toString('latin1').replace('8.5.1.1529\\=x86_64','8.5.1.1621\\=x86_64'));
 assert.equal(editBinding(next,id,'8.5.1.1621','x86_64'),next);
 const newId='33333333-4444-4555-8666-777777777777';
 const added=editBinding(next,newId,'8.3.27.2170','x86');
 assert.equal(added.toString('latin1'),next.toString('latin1')+key+newId+'='+value+'8.3.27.2170\\=x86\r\n');
 assert.throws(()=>editBinding(Buffer.concat([old,old]),id,'8.5.1.1621','x86_64'),/Дублирующая/);
});
test('direct edit backs up original and independently confirms version; other project is refused',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-binding-'));try{
 const file=bindingFile(workspace,'Fixture');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,old);
 const a=createBindingAccess({workspace,projectName:'Fixture',resolveArch:async()=> 'x86_64'});
 assert.equal((await a.request('read',target)).platform,'8.5.1.1529');
 const r=await a.request('set',target,'8.5.1.1621');
 assert.equal(r.platform,'8.5.1.1621');assert.deepEqual(await fs.readFile(r.backup),old);
 assert.equal((await a.request('read',target)).platform,'8.5.1.1621');
 assert.equal((await a.request('set',target,'8.5.1.1621')).backup,null);
 await assert.rejects(a.request('set',{...target,projectName:'Other'},'8.5.1.1302'),/другому проекту/);
 }finally{await fs.rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
test('concurrent EDT change is not overwritten; new binding can be created',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-binding-'));try{
 const file=bindingFile(workspace,'Fixture');await fs.mkdir(path.dirname(path.dirname(file)),{recursive:true});
 const a=createBindingAccess({workspace,projectName:'Fixture',resolveArch:async()=> 'x86'});
 await a.request('set',target,'8.5.1.1302');assert.equal((await a.request('read',target)).arch,'x86');
 const changed=Buffer.concat([await fs.readFile(file),Buffer.from('# external change\r\n')]);
 const b=createBindingAccess({workspace,projectName:'Fixture',resolveArch:async()=> 'x86_64',beforeReplace:async()=>fs.writeFile(file,changed)});
 await assert.rejects(b.request('set',target,'8.5.1.1621'),/одновременно/);assert.deepEqual(await fs.readFile(file),changed);
 }finally{await fs.rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
