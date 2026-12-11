import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {defaults,loadConfig,saveConfig,normalizeConfig,configuredProjects} from './environment.js';
test('unconfigured install contains no machine-specific project paths',()=>{const c=defaults();assert.equal(configuredProjects(c).length,0);assert.equal(c.edtExe,'');assert.equal(c.javaExe,'');assert(c.projects.every(p=>!p.issueRoot&&!p.proposalRoot&&!p.destinationRoot));});
test('local settings persist, preserve all configured fields and discard unknown secrets',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-env-test-'));try{const f=path.join(dir,'environment.json'),c=defaults();const p=c.projects[1];Object.assign(p,{directory:'C:\\Example\\Repo',workspace:'C:\\Example\\Workspace',project:'Example',issueRoot:'C:\\Example\\Issues',proposalRoot:'C:\\Example\\Proposals',destinationRoot:'C:\\Example\\Local'});c.edtPort=9871;c.storagePort=9872;c.password='fixture-not-a-secret';const saved=await saveConfig(c,f);assert.deepEqual(loadConfig(f),saved);assert.equal(configuredProjects(saved).length,1);assert.equal(Object.hasOwn(saved,'password'),false);assert.equal(saved.edtPort,9871);await saveConfig({...c,heapMb:4096},f);assert.equal(loadConfig(f).heapMb,4096);assert.throws(()=>normalizeConfig({...c,edtPort:9872}),/Порты/);assert.throws(()=>normalizeConfig({...c,javaExe:'relative'}),/абсолютный/);}finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}});

test('legacy environment migrates into distinct project port triples; duplicate ports rejected',()=>{
 const c=defaults();for(const p of c.projects){delete p.edtPort;delete p.storagePort;delete p.codepilotPort;}
 const n=normalizeConfig(c);assert.equal(n.projects.find(p=>p.id==='salary50').edtPort,8768);assert.equal(n.projects.find(p=>p.id==='salary55').storagePort,8869);assert.equal(n.projects.find(p=>p.id==='awards').codepilotPort,8999);
 n.projects[0].edtPort=n.projects[1].storagePort;assert.throws(()=>normalizeConfig(n),/Порты MCP/);
});
