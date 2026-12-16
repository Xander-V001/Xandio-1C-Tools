// Read-only startup checks. Never launch twice or switch a workspace.
export async function waitForReadiness({id,status,launch,inspect,sleep,now=Date.now,onProgress=()=>{},timeoutMs=300000}){
 const end=now()+timeoutMs;
 let launched=false,seenStarting=false,last='EDT ещё не готов.';
 const terminal=new Set(['wrong-workspace','multiple','blocked-port']);
 const pause=async()=>{
  const remaining=end-now();
  if(remaining<=0)throw Error('Истекло ожидание готовности EDT и StorageBridge. Последнее состояние: '+last);
  onProgress(last);
  await sleep(Math.min(3000,remaining));
 };
 while(now()<end){
  let s;
  try{s=await status(id);}catch(e){last='Ожидаем ответ EDT: '+e.message;await pause();continue;}
  if(terminal.has(s.state))throw Error(s.message||'Рабочая область EDT не соответствует проекту.');
  if(s.state==='orphan'&&(launched||seenStarting))throw Error('EDT завершился во время подготовки. Запустите подготовку заново.');
  if(!s.ready&&!launched&&!seenStarting&&s.canLaunch){
   // The launch itself is never retried, even if its response is uncertain.
   launched=true;s=await launch(id);
   if(terminal.has(s.state))throw Error(s.message||'Запуск EDT невозможен.');
  }
  if(s.state==='starting')seenStarting=true;
  if(s.ready){
   seenStarting=true;
   try{
    await inspect(id);
    return s;
   }catch(e){
    // A project may disappear briefly from MCP while EDT finishes initialization.
    // Permanent storage configuration errors must not be hidden by waiting.
    if(e.code==='STORAGE_CONFIGURATION'||e.code==='WRONG_PROJECT')throw e;
    last='Ожидаем готовность StorageBridge: '+e.message;
   }
  }else{
   if(s.state==='stopped'&&!launched&&!seenStarting&&!s.canLaunch)throw Error(s.message||'EDT невозможно запустить.');
   last=s.message||'Ожидаем готовность EDT и MCP.';
  }
  await pause();
 }
 throw Error('Истекло ожидание готовности EDT и StorageBridge. Последнее состояние: '+last);
}
