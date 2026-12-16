export function bindPreparation({call,select,log,onBusy}){
 const $=id=>document.getElementById(id),button=$('prepare-start'),notice=$('prepare-message'),resume=$('prepare-resume');
 let job=null,busy=false,timer=null,loggedId='',generation=0;
 function input(){return {project:select.value,source:$('copy-source').value.trim(),destination:$('copy-dest').value.trim(),name:$('registration-name').value.trim(),access:$('edt-access').value,user:$('edt-user').value,password:$('edt-password').value,setDefault:$('edt-default').checked,fullUpdate:$('update-full').checked};}
 function sync(){const x=input();button.disabled=busy||!x.project||!x.source||!x.destination||!x.name;resume.disabled=busy||!job||job.state!=='failed';}
 function setBusy(v){if(busy!==v){busy=v;onBusy(v);}sync();}
 function display(j){
  if(j.projectId!==select.value)return;
  job=j;$('preparation-progress').hidden=false;
  $('prep-target').textContent=j.target.name+' · '+j.target.destination;
  $('prep-progress-count').textContent=j.steps.filter(s=>s.state==='succeeded').length+' / '+j.steps.length;
  $('prep-steps').replaceChildren(...j.steps.map(s=>{const row=document.createElement('div'),mark=document.createElement('span'),text=document.createElement('span');row.className='step';row.dataset.state=s.state;mark.className='mark';mark.textContent={pending:'○',running:'◉',succeeded:'✓',failed:'×'}[s.state]||'○';text.textContent=s.label;row.append(mark,text);return row;}));
  const bar=$('prep-copy-progress');bar.hidden=!(j.state==='running'&&j.phase==='copy'&&j.copyProgress?.total);if(!bar.hidden){bar.max=j.copyProgress.total;bar.value=j.copyProgress.done;}
  $('prep-result').textContent=j.message+(j.state==='failed'?' Выполненные этапы сохраняются.':'');resume.hidden=j.state!=='failed';
  $('prep-details').textContent=[j.applicationId?'ID EDT: '+j.applicationId:'',j.externalJobId?'ID операции: '+j.externalJobId:'',j.copyBackup?'Предыдущая база: '+j.copyBackup:'',j.backup?'Резервная копия: '+j.backup:'',j.partialPath?'Незавершённая копия: '+j.partialPath:'',...(j.log||[]).map(x=>new Date(x.at).toLocaleTimeString()+' '+x.message)].filter(Boolean).join('\n');
  setBusy(j.state==='running');if(j.state==='running'||j.state==='failed')schedule(j.id);if(j.state!=='running'&&loggedId!==j.id+':'+j.state){loggedId=j.id+':'+j.state;log(j.message);}
 }
 function schedule(id){clearTimeout(timer);const g=generation;timer=setTimeout(async()=>{try{const j=await call('GET','/preparation/job/'+id);if(g===generation)display(j);}catch(e){if(g===generation){$('prep-result').textContent='Проверяем состояние подготовки: '+e.message;schedule(id);}}},2000);}
 async function load(){const g=++generation,id=select.value;clearTimeout(timer);job=null;$('preparation-progress').hidden=true;setBusy(false);if(!id)return;try{const r=await call('GET','/preparation/latest?project='+encodeURIComponent(id));if(g!==generation)return;if(r.job){const x=r.job.target;if(!$('copy-dest').value)$('copy-dest').value=x.destination;if(!$('copy-source').value)$('copy-source').value=x.source;if(!$('registration-name').value)$('registration-name').value=x.name;display(r.job);}else sync();}catch(e){if(g===generation)notice.textContent=e.message;}}
 button.addEventListener('click',async()=>{if(busy)return;const x=input();++generation;clearTimeout(timer);job=null;loggedId='';$('preparation-progress').hidden=true;setBusy(true);notice.textContent='';try{const j=await call('POST','/preparation/start',x);if(x.project===select.value){$('edt-password').value='';display(j);}delete x.password;}catch(e){delete x.password;if(x.project===select.value){notice.textContent=e.message;setBusy(false);}}});
 resume.addEventListener('click',async()=>{if(busy||!job||job.state!=='failed')return;const id=job.id,project=select.value;++generation;clearTimeout(timer);setBusy(true);try{const j=await call('POST','/preparation/resume',{id,password:$('edt-password').value});if(project===select.value){$('edt-password').value='';display(j);}}catch(e){if(project===select.value){notice.textContent=e.message;setBusy(false);}}});
 for(const id of ['project','copy-source','copy-dest','copy-number','registration-name','edt-access','edt-user','edt-password','copy-type']){const el=$(id);el.addEventListener('input',sync);el.addEventListener('change',sync);el.addEventListener('paths-changed',sync);}
 select.addEventListener('change',load);
 window.addEventListener('pagehide',()=>clearTimeout(timer));sync();return {sync,load,isBusy:()=>busy};
}
