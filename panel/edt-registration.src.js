export function bindEdtRegistration({call,select,log,getUserPath=()=>document.getElementById("copy-dest").value.trim()}){
 const $=id=>document.getElementById(id);
 const dest=$('copy-dest'),name=$('registration-name'),platform=$('edt-platform'),save=$('edt-save-platform'),user=$('edt-user'),users=$('edt-users'),pwd=$('edt-password'),auth=$('edt-access'),primary=$('edt-default'),read=$('edt-read-users'),start=$('edt-register'),msg=$('edt-registration-message');
 let revision=0,job=null,busy=false,userPath='';
 function note(s){msg.textContent=s;const prep=$('prepare-message');if(prep&&!document.querySelector('[data-tab="operations"][aria-selected="true"]'))prep.textContent=s;}
 function sync(){const os=auth.value==='OS';$('edt-auth-fields').hidden=os;pwd.disabled=os||busy;user.disabled=os||busy;read.disabled=os||busy||!getUserPath();platform.disabled=busy;save.disabled=busy||!select.value;start.disabled=busy||!!job||!select.value;auth.disabled=busy;primary.disabled=busy;}
 function resetUsers(){users.replaceChildren();user.value='';pwd.value='';userPath='';}
 async function onProject(){const n=++revision;resetUsers();platform.replaceChildren(new Option('Автоматически (настройки EDT)',''));try{const p=await call('POST','/options/platforms',{project:select.value});if(n!==revision)return;for(const x of p.platforms)platform.add(new Option(x.version,x.version));platform.value=p.defaultPlatform||'';if(p.unavailableDefault)note('Сохранённая версия '+p.unavailableDefault+' не установлена. Выберите другую.');}catch(e){if(n===revision)note(e.message);}sync();}
 select.addEventListener('change',onProject);
 for(const e of [dest,$('copy-source')]){e.addEventListener('input',()=>{resetUsers();sync()});e.addEventListener('paths-changed',()=>{resetUsers();sync()});}
 $('copy-number').addEventListener('input',resetUsers);
 $('copy-type').addEventListener('change',resetUsers);
 $('copy-reset').addEventListener('click',resetUsers);
 auth.addEventListener('change',()=>{pwd.value='';sync()});
 save.addEventListener('click',async()=>{try{await call('POST','/options/default-platform',{project:select.value,version:platform.value});note('Версия по умолчанию сохранена для выбранного проекта.');}catch(e){note(e.message);}});
 read.addEventListener('click',async()=>{const p=getUserPath();if(!p)return;busy=true;sync();note('Чтение пользователей из 1Cv8.1CD…');try{const result=await call('POST','/options/users',{destination:p});if(getUserPath()!==p){resetUsers();return;}users.replaceChildren(...result.users.map(n=>new Option(n,n)));userPath=p;note('Найдено пользователей: '+result.users.length+'. Выберите имя из списка или введите вручную.');}catch(e){note(e.message);}finally{busy=false;sync();}});
 async function poll(){if(!job)return;try{const j=await call('GET','/edt-registration/job/'+job);note(j.message+(j.applicationId?'\nID приложения: '+j.applicationId:'')+(j.backup?'\nРезервная копия списка: '+j.backup:''));if(j.state==='running'){setTimeout(poll,1500);return;}log(j.message);job=null;busy=false;sync();}catch(e){note('Не удалось прочитать состояние операции. Повторяем проверку.');setTimeout(poll,3000);}}
 start.addEventListener('click',async()=>{if(busy)return;if(!dest.value.trim()||!name.value.trim()){note('Укажите название и локальный путь к базе.');return;}if(userPath&&userPath!==dest.value.trim()){resetUsers();note('Путь базы изменился. Выберите пользователя заново.');return;}busy=true;sync();try{const r=await call('POST','/edt-registration/start',{project:select.value,destination:dest.value.trim(),name:name.value.trim(),platform:platform.value,access:auth.value,user:auth.value==='INFOBASE'?user.value:'',password:auth.value==='INFOBASE'?pwd.value:'',setDefault:primary.checked});job=r.id;pwd.value='';note(r.message);poll();}catch(e){note(e.message);busy=false;sync();}});
 sync();return {onProject,onMode:sync};
}
