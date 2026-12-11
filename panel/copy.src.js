export function bindCopy({call,select,log}){
 const $=id=>document.getElementById(id);
 const type=$('copy-type'),num=$('copy-number'),src=$('copy-source'),dst=$('copy-dest'),preview=$('copy-preview'),start=$('copy-start'),msg=$('copy-message'),progress=$('copy-progress'),manual=$('copy-reset');
 let customS=false,customD=false,previewed=null,job=null,busy=false,timer=null,revision=0,pending=false;
 function invalidate(){revision++;pending=false;previewed=null;start.disabled=true;}
 function sync(){const supported=!!select.value;$('copy-defaults').hidden=!supported;preview.disabled=busy||pending||!!job||!src.value.trim()||!dst.value.trim();start.disabled=busy||!!job||!previewed;for(const e of [type,num,src,dst,manual])e.disabled=busy||!!job;}
 async function defaults(){
  invalidate();const rev=revision;pending=false;if(!customS)src.value='';if(!customD)dst.value='';src.dispatchEvent(new Event('paths-changed'));dst.dispatchEvent(new Event('paths-changed'));sync();
  if(!select.value||!/^\d+$/.test(num.value.trim())){if(!customS)src.value='';if(!customD)dst.value='';sync();return;}
  pending=true;sync();try{const p=await call('POST','/copy/suggest',{project:select.value,type:type.value,number:num.value.trim()});if(rev!==revision)return;if(!customS)src.value=p.source;if(!customD)dst.value=p.destination;src.dispatchEvent(new Event('paths-changed'));dst.dispatchEvent(new Event('paths-changed'));}
  catch(e){if(rev===revision)msg.textContent=e.message;}finally{if(rev===revision){pending=false;sync();}}
 }
 function current(){return {source:src.value.trim(),destination:dst.value.trim()};}
 function status(j){msg.textContent=j.message+(j.partialPath?'\nНезавершённая копия: '+j.partialPath:'');if(j.totalBytes>0){progress.hidden=false;progress.max=j.totalBytes;progress.value=j.bytesDone; $('copy-count').textContent=j.filesDone+' / '+j.totalFiles+' файлов · '+(j.bytesDone/1048576).toFixed(1)+' / '+(j.totalBytes/1048576).toFixed(1)+' МБ';}else{progress.hidden=true;$('copy-count').textContent='';}}
 async function poll(){if(!job)return;try{const j=await call('GET','/copy/job/'+job);status(j);if(j.state==='running'){timer=setTimeout(poll,1500);return;}log(j.message);job=null;invalidate();sync();}catch(e){msg.textContent='Не удалось получить статус: '+e.message+'; повторная проверка.';timer=setTimeout(poll,3000);}}
 src.addEventListener('input',()=>{customS=true;invalidate();sync()});dst.addEventListener('input',()=>{customD=true;invalidate();sync()});
 function onProject(){customS=false;customD=false;num.value='';src.value='';dst.value='';$('registration-name').value='';defaults();}
 type.addEventListener('change',defaults);num.addEventListener('input',defaults);select.addEventListener('change',onProject);
 manual.addEventListener('click',()=>{customS=false;customD=false;defaults()});
 preview.addEventListener('click',async()=>{busy=true;invalidate();sync();msg.textContent='Проверка путей…';try{const snapshot=current();const p=await call('POST','/copy/preview',snapshot);if(snapshot.source!==current().source||snapshot.destination!==current().destination)throw Error('Пути изменились. Проверьте заново.');previewed=snapshot;msg.textContent='Найдена база '+(p.baseBytes/1073741824).toFixed(2)+' ГБ.\nНазначение свободно. Убедитесь, что исходная база закрыта.';}catch(e){msg.textContent=e.message;}finally{busy=false;sync();}});
 start.addEventListener('click',async()=>{if(!previewed)return;busy=true;sync();try{const j=await call('POST','/copy/start',previewed);job=j.id;status(j);poll();}catch(e){msg.textContent=e.message;invalidate();}finally{busy=false;sync();}});
 return {onProject};
}
