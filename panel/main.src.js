import {bindCopy} from './copy.src.js';
import {bindRegistration} from './registration.src.js';
import {bindEdtRegistration} from './edt-registration.src.js';
import {bindStorage} from './storage.src.js';
import {bindUpdate} from './update.src.js';
import {bindEnvironment} from './environment.src.js';
import {bindLayout} from './layout.src.js';
import {bindPreparation} from './preparation.src.js';
import {connectHost} from '@openchamber/sdk';
import {applyHostReady} from '@openchamber/sdk/ui';
const host=connectHost({requestTimeoutMs:35000});
const $=id=>document.getElementById(id);
const select=$('project'),check=$('check'),launch=$('launch'),reconnect=$('mcp-reconnect');
let projects=[],directory=null,busy=false,last=null,loaded=false,timer=null,deadline=0,pollId=null,oldMessage='',prepBusy=false;
const norm=s=>String(s||'').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();
const log=s=>{$('log').textContent=(new Date().toLocaleTimeString()+' '+s+'\n'+$('log').textContent).slice(0,12000)};
async function call(method,path,body){const r=await host.serviceRequest({method,path,...(body===undefined?{}:{body:JSON.stringify(body)})});let data;try{data=typeof r.body==='string'?JSON.parse(r.body):r.body}catch{throw Error('Некорректный ответ сервиса (HTTP '+r.status+')')}if(r.status!==200)throw Error(data?.error||('HTTP '+r.status));return data;}
function stopPoll(){if(timer!==null)clearTimeout(timer);timer=null;deadline=0;pollId=null;}
let layout;
const environment=bindEnvironment({call,log});
const copy=bindCopy({call,select,log});
const registration=bindRegistration({call,select,log});
const edtRegistration=bindEdtRegistration({call,select,log,getUserPath:()=>layout?.mode()==='prepare'?$('copy-source').value.trim():$('copy-dest').value.trim()});
const storage=bindStorage({call,select,log});
const updates=bindUpdate({call,select,log});
const preparation=bindPreparation({call,select,log,onBusy:v=>{prepBusy=v;$('project-fields').disabled=v;$('work-fields').disabled=v;sync();if(!v){storage.onProject();updates.onProject();action('/status');}}});
layout=bindLayout({onChange:(tab,mode)=>{edtRegistration.onMode();preparation.sync();if(mode==='storage'&&!prepBusy)storage.onProject();if(mode==='update'&&!prepBusy)updates.onProject();}});
layout.render();
let connectionBusy=false,agentEdtReady=false,lastConnectionMessage="";
function showConnection(a){if(!a)return;const m=$("agent-mcp-status");m.textContent="MCP агентов: "+a.message;m.dataset.ready=String(a.ready);if(lastConnectionMessage!==a.message){lastConnectionMessage=a.message;log(m.textContent);}connectionBusy=!!a.pending;agentEdtReady=!!a.edtReady;sync();}
async function refreshConnection(){const id=select.value;if(!id||!loaded)return;try{const a=await call("POST","/mcp/state",{id});if(select.value===id)showConnection(a);}catch(e){if(select.value===id)showConnection({ready:false,message:e.message});}}
reconnect.addEventListener("click",async()=>{if(!agentEdtReady||connectionBusy)return;const id=select.value;connectionBusy=true;sync();try{const a=await call("POST","/mcp/reconnect",{id});if(select.value===id)showConnection(a);}catch(e){if(select.value===id)showConnection({ready:false,message:e.message});}});
const connectionTimer=setInterval(refreshConnection,4000);
function sync(){const p=projects.find(x=>x.id===select.value);$('workspace').textContent=p?.workspace||'';check.disabled=busy||!p;launch.disabled=busy||!last||last.project.id!==p?.id||!last.canLaunch;select.disabled=busy||prepBusy;reconnect.disabled=busy||prepBusy||connectionBusy||!agentEdtReady;}
function show(s){last=s;if(s.agentMcp)showConnection(s.agentMcp);$('status').textContent=s.message;$('status').dataset.ready=String(s.ready);$('details').textContent=['Рабочая область: '+s.project.workspace,'Проект EDT: '+s.project.project,...(s.processes||[]).map(p=>'PID '+p.pid+' — '+(p.workspace||'неизвестная область')),s.mcp?'MCP: '+s.mcp.server+' '+s.mcp.version+'\nПроекты: '+s.mcp.projects.map(p=>p.name+' ('+p.state+')').join(', '):'MCP: '+(s.mcpError||'не подключён'),s.pathsOk?'EDT, JDK и рабочая область найдены':'Не найдены EDT, JDK или рабочая область'].join('\n');if(oldMessage!==s.message){log(s.message);oldMessage=s.message;}}
function schedule(s,id){
 if(s.state!=='starting'){stopPoll();return;}
 if(!deadline||pollId!==id){deadline=Date.now()+180000;pollId=id;}
 if(Date.now()>=deadline){stopPoll();$('status').textContent='EDT ещё не готов. Автоматическое ожидание завершено; нажмите «Проверить» для повторной проверки.';log($('status').textContent);return;}
 timer=setTimeout(()=>{timer=null;if(select.value===id)action('/status',true)},3000);
}
async function action(route,poll=false){
 if(busy||prepBusy||!select.value)return;
 const id=select.value;
 if(!poll)stopPoll();
 busy=true;sync();if(!poll)$('status').textContent=route==='/launch'?'Запуск EDT…':'Выполняется проверка…';
 try{const s=await call('POST',route,{id});if(select.value===id){show(s);schedule(s,id)}}
 catch(e){last=null;$('status').textContent=e.message;log(e.message);stopPoll();}
 finally{busy=false;sync();const p=projects.find(p=>norm(p.directory)===norm(directory));if(!prepBusy&&p&&p.id!==id&&directoryChanged){directoryChanged=false;select.value=p.id;copy.onProject();registration.onProject();edtRegistration.onProject();storage.onProject();updates.onProject();preparation.sync();last=null;sync();action('/status');}else directoryChanged=false;}
}
let directoryChanged=false;
function choose(){const p=projects.find(p=>norm(p.directory)===norm(directory));if(p)select.value=p.id;}
select.addEventListener('change',()=>{stopPoll();last=null;oldMessage='';sync();action('/status')});
check.addEventListener('click',()=>action('/status'));
launch.addEventListener('click',()=>action('/launch'));
host.onReady(async ctx=>{applyHostReady(ctx,document.documentElement);directory=ctx.directory;if(loaded)return;loaded=true;try{await environment.load();projects=(await call('GET','/projects')).projects;select.replaceChildren();for(const p of projects){const o=document.createElement('option');o.value=p.id;o.textContent=p.name;select.append(o)}choose();sync();if(!projects.length){$('status').textContent='Заполните настройки окружения, затем включите расширение заново.';layout.show('settings');return;}copy.onProject();registration.onProject();edtRegistration.onProject();storage.onProject();updates.onProject();preparation.sync();await preparation.load();sync();await action('/status')}catch(e){loaded=false;$('status').textContent=e.message;log(e.message);}});
host.onDirectory(d=>{directory=d;if(!projects.length)return;if(busy||prepBusy){directoryChanged=true;return;}const before=select.value;choose();if(before!==select.value){copy.onProject();registration.onProject();edtRegistration.onProject();storage.onProject();updates.onProject();preparation.sync();stopPoll();last=null;oldMessage='';sync();action('/status')}});
window.addEventListener('pagehide',()=>{stopPoll();clearInterval(connectionTimer);});
