export function bindPreparation({call,select,log,onBusy}){
 const $=id=>document.getElementById(id),button=$('prepare-start'),notice=$('prepare-message');
 let job=null,busy=false,timer=null,loggedId='';
 function input(){return {project:select.value,source:$('copy-source').value.trim(),destination:$('copy-dest').value.trim(),name:$('registration-name').value.trim(),platform:$('edt-platform').value,access:$('edt-access').value,user:$('edt-user').value,password:$('edt-password').value,setDefault:$('edt-default').checked,fullUpdate:$('update-full').checked};}
 function sync(){const x=input();button.disabled=busy||!x.project||!x.source||!x.destination||!x.name;}
 function setBusy(v){if(busy!==v){busy=v;onBusy(v);}sync();}
 function display(j){
  job=j;$('preparation-progress').hidden=false;
  $('prep-target').textContent=j.target.name+' · '+j.target.destination;
  $('prep-progress-count').textContent=j.steps.filter(s=>s.state==='succeeded').length+' / '+j.steps.length;
  $('prep-steps').replaceChildren(...j.steps.map(s=>{const row=document.createElement('div'),mark=document.createElement('span'),text=document.createElement('span');row.className='step';row.dataset.state=s.state;mark.className='mark';mark.textContent={pending:'○',running:'◉',succeeded:'✓',failed:'×'}[s.state]||'○';text.textContent=s.label;row.append(mark,text);return row;}));
  const bar=$('prep-copy-progress');bar.hidden=!(j.state==='running'&&j.phase==='copy'&&j.copyProgress?.total);if(!bar.hidden){bar.max=j.copyProgress.total;bar.value=j.copyProgress.done;}
  $('prep-result').textContent=j.message+(j.state==='failed'?' Последующие этапы не запускались. Продолжить можно через «Операции» после проверки результата.':'');
  $('prep-details').textContent=[j.applicationId?'ID EDT: '+j.applicationId:'',j.externalJobId?'ID операции: '+j.externalJobId:'',j.backup?'Резервная копия: '+j.backup:'',j.partialPath?'Незавершённая копия: '+j.partialPath:'',...(j.log||[]).map(x=>new Date(x.at).toLocaleTimeString()+' '+x.message)].filter(Boolean).join('\n');
  setBusy(j.state==='running');if(j.state==='running')schedule(j.id);else if(loggedId!==j.id){loggedId=j.id;log(j.message);}
 }
 function schedule(id){clearTimeout(timer);timer=setTimeout(async()=>{try{display(await call('GET','/preparation/job/'+id));}catch(e){$('prep-result').textContent='Проверяем состояние подготовки: '+e.message;schedule(id);}},2000);}
 async function load(){try{const r=await call('GET','/preparation/latest');if(r.job)display(r.job);else sync();}catch(e){notice.textContent=e.message;}}
 button.addEventListener('click',async()=>{if(busy)return;const x=input();setBusy(true);notice.textContent='';try{const j=await call('POST','/preparation/start',x);$('edt-password').value='';delete x.password;display(j);}catch(e){delete x.password;notice.textContent=e.message;setBusy(false);}});
 for(const id of ['project','copy-source','copy-dest','copy-number','registration-name','edt-platform','edt-access','edt-user','edt-password','copy-type']){const el=$(id);el.addEventListener('input',sync);el.addEventListener('change',sync);el.addEventListener('paths-changed',sync);}
 window.addEventListener('pagehide',()=>clearTimeout(timer));sync();return {sync,load,isBusy:()=>busy};
}
