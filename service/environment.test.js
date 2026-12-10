import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {defaults,loadConfig,saveConfig,normalizeConfig,configuredProjects} from './environment.js';
test('unconfigured install contains no machine-specific project paths',()=>{const c=defaults();assert.equal(configuredProjects(c).length,0);assert.equal(c.edtExe,'');assert.equal(c.javaExe,'');assert(c.projects.every(p=>!p.issueRoot&&!p.proposalRoot&&!p.destinationRoot));});
test('local settings persist, preserve all configured fields and discard unknown secrets',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'xandio-env-test-'));try{const f=path.join(dir,'environment.json'),c=defaults();const p=c.projects[1];Object.assign(p,{directory:'C:\\Example\\Repo',workspace:'C:\\Example\\Workspace',project:'Example',issueRoot:'C:\\Example\\Issues',proposalRoot:'C:\\Example\\Proposals',destinationRoot:'C:\\Example\\Local'});c.edtPort=9871;c.storagePort=9872;c.password='fixture-not-a-secret';const saved=await saveConfig(c,f);assert.deepEqual(loadConfig(f),saved);assert.equal(configuredProjects(saved).length,1);assert.equal(Object.hasOwn(saved,'password'),false);assert.equal(saved.edtPort,9871);await saveConfig({...c,heapMb:4096},f);assert.equal(loadConfig(f).heapMb,4096);assert.throws(()=>normalizeConfig({...c,edtPort:9872}),/Порты/);assert.throws(()=>normalizeConfig({...c,javaExe:'relative'}),/абсолютный/);}finally{await fs.rm(dir,{recursive:true,force:true})}});
