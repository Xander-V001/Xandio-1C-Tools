export function bindEnvironment({call,log}){
 const $=id=>document.getElementById(id);
 const section=$('environment'),form=$('environment-fields'),msg=$('environment-message'),reload=$('environment-read'),save=$('environment-save');
 const globals=[['edtExe','Путь к 1cedt.exe'],['javaExe','Путь к javaw.exe'],['gitExe','Путь к git.exe'],['heapMb','Память EDT (МБ)','number']];
 const fields=[['name','Название'],['directory','Каталог проекта Git / OpenChamber'],['workspace','Рабочая область EDT'],['project','Имя проекта в EDT'],['issueRoot','Папка несоответствий'],['proposalRoot','Папка предложений'],['destinationRoot','Папка назначения'],['edtPort','Порт EDT MCP','number'],['storagePort','Порт StorageBridge MCP','number'],['codepilotPort','Порт CodePilot1C MCP','number']];
 let saved=null,busy=false;
 function add(parent,id,label,value,type='text'){const l=document.createElement('label');l.htmlFor=id;l.textContent=label;const e=document.createElement('input');e.id=id;e.type=type;e.value=value??'';e.autocomplete='off';parent.append(l,e);}
 function render(config){saved=config;form.replaceChildren();for(const [k,l,t] of globals)add(form,'env-'+k,l,config[k],t);for(const p of config.projects){const box=document.createElement('details'),head=document.createElement('summary');head.textContent=p.name||p.id;box.append(head);for(const [k,l,t] of fields)add(box,'env-'+p.id+'-'+k,l,p[k],t);form.append(box);}}
 function setBusy(v){busy=v;reload.disabled=v;save.disabled=v||!saved;}
 async function load(){if(busy)return;setBusy(true);try{const data=await call('GET','/configuration');render(data.saved);const pending=JSON.stringify(data.active)!==JSON.stringify(data.saved);msg.textContent=pending?'Настройки сохранены. Для применения перезапустите только расширение после завершения операций.':'Настройки окружения загружены.';if(!data.active.projects.some(p=>p.directory&&p.workspace&&p.project))section.open=true;}catch(e){section.open=true;msg.textContent=e.message;}finally{setBusy(false);}}
 reload.addEventListener('click',load);
 save.addEventListener('click',async()=>{if(busy||!saved)return;setBusy(true);try{const config={...saved,projects:saved.projects.map(p=>({id:p.id,...Object.fromEntries(fields.map(([k,l,t])=>[k,t==='number'?Number($('env-'+p.id+'-'+k).value):$('env-'+p.id+'-'+k).value]))}))};for(const [k,l,t] of globals)config[k]=t==='number'?Number($('env-'+k).value):$('env-'+k).value;const r=await call('POST','/configuration',config);render(r.saved);msg.textContent='Сохранено локально. Для применения отключите и включите расширение после завершения текущих операций. EDT не перезапускается.';log('Настройки окружения сохранены.');}catch(e){msg.textContent=e.message;}finally{setBusy(false);}});
 return {load};
}
