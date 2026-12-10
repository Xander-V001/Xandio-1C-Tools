import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForReadiness} from './readiness.js';
const ready={ready:true,state:'ready',message:'ready'},starting={ready:false,state:'starting',message:'starting'},stopped={ready:false,state:'stopped',canLaunch:true,message:'stopped'};
function fixture({states=[ready],failures=[],timeoutMs=300000}={}){
 let time=0,launches=0,reads=0,checks=0;
 const log=[];
 const args={id:'salary50',status:async()=>states[Math.min(reads++,states.length-1)],launch:async()=>{launches++;return starting},inspect:async()=>{const e=failures[checks++];if(e)throw e},sleep:async ms=>{time+=ms},now:()=>time,timeoutMs,onProgress:s=>log.push(s)};
 return {args,log,launches:()=>launches,checks:()=>checks,time:()=>time};
}
test('cold launch waits through transient stopped and startup states, then storage retries',async()=>{const f=fixture({states:[stopped,stopped,starting,ready,starting,ready],failures:[Error('Нужный проект EDT не готов.')]});assert.equal(await waitForReadiness(f.args),ready);assert.equal(f.launches(),1);assert.equal(f.checks(),2);assert(f.log.some(s=>s.includes('StorageBridge')));});
test('already ready but storage startup temporary failure is retried',async()=>{const f=fixture({failures:[Error('Нужный проект EDT не готов.'),Error('StorageBridge не видит нужный проект.')]});assert.equal(await waitForReadiness(f.args),ready);assert.equal(f.checks(),3);assert.equal(f.launches(),0);});
test('waits longer than original failure time and succeeds',async()=>{const f=fixture({states:[stopped,...Array(12).fill(starting),ready]});assert.equal(await waitForReadiness(f.args),ready);assert(f.time()>30000);assert.equal(f.launches(),1);});
test('wrong workspace immediately stops without further checks or launch',async()=>{const f=fixture({states:[{state:'wrong-workspace',ready:false,message:'Другая область'}]});await assert.rejects(waitForReadiness(f.args),/Другая область/);assert.equal(f.launches(),0);assert.equal(f.checks(),0);});
test('readiness timeout retains last specific error',async()=>{const f=fixture({states:[starting],timeoutMs:10000});await assert.rejects(waitForReadiness(f.args),/Истекло ожидание.*starting/);assert.equal(f.time(),10000);assert.equal(f.launches(),0);});
test('permanent storage configuration failure is not retried',async()=>{const f=fixture({failures:[Object.assign(Error('Хранилище не настроено'),{code:'STORAGE_CONFIGURATION'})]});await assert.rejects(waitForReadiness(f.args),/Хранилище не настроено/);assert.equal(f.checks(),1);});
