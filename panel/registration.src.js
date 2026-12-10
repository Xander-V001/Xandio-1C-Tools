export function bindRegistration({call,select,log}){
 const $=id=>document.getElementById(id);
 const dest=$('copy-dest'),num=$('copy-number'),type=$('copy-type'),name=$('registration-name'),button=$('registration-start'),msg=$('registration-message');
 let manual=false,busy=false;
 function fill(){if(manual)return;const version=select.value==='salary55'?'5.5':select.value==='salary50'?'5.0':'';name.value=/^\d+$/.test(num.value.trim())?(type.value==='issue'?'НС ':'ПР ')+num.value.trim()+(version?' - '+version:''):'';name.dispatchEvent(new Event('paths-changed'));}
 for(const e of [select,num,type])e.addEventListener(e===num?'input':'change',fill);
 name.addEventListener('input',()=>{manual=!!name.value.trim()});
 button.addEventListener('click',async()=>{if(busy)return;if(!name.value.trim()||!dest.value.trim()){msg.textContent='Укажите название и путь к скопированной базе.';return;}busy=true;button.disabled=true;msg.textContent='Регистрация…';try{const r=await call('POST','/launcher/register',{project:select.value,name:name.value.trim(),destination:dest.value.trim(),platform:$('edt-platform').value});msg.textContent=r.message+(r.backup?'\n'+r.backup:'');log(r.message);}catch(e){msg.textContent=e.message;}finally{busy=false;button.disabled=false;}});
 return {onProject:fill};
}
