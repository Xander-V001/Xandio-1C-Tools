export function bindLayout({onChange=()=>{}}={}){
 const $=id=>document.getElementById(id),tabs=[...document.querySelectorAll('[data-tab]')],operation=$('operation');
 let tab='prepare';
 const mode=()=>tab==='operations'?operation.value:tab;
 function render(){const m=mode();for(const b of tabs)b.setAttribute('aria-selected',String(b.dataset.tab===tab));$('work-page').hidden=!['prepare','operations'].includes(tab);$('operations-selector').hidden=tab!=='operations';$('log-page').hidden=tab!=='log';$('settings-page').hidden=tab!=='settings';for(const el of document.querySelectorAll('[data-for]'))el.hidden=!el.dataset.for.split(' ').includes(m);if(tab==='operations'&&['copy','launcher','edt-register','update'].includes(m))$('path-fields').open=true;onChange(tab,m);}
 function show(t){if(!tabs.some(b=>b.dataset.tab===t))return;tab=t;render();}
 for(const b of tabs)b.addEventListener('click',()=>show(b.dataset.tab));
 operation.addEventListener('change',render);
 $('log-clear').addEventListener('click',()=>{$('log').textContent='';});
 return {show,render,mode,tab:()=>tab};
}
