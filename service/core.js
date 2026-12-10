// Shared EDT lifecycle controller. No model calls, no process termination.
export function createController({projects,same,processes,tcpOpen,mcpProjects,pathsOk,startProcess,now=Date.now}){
 let launching=false, pending=null;
 function project(id){const p=projects.find(x=>x.id===id);if(!p)throw Error('Неизвестный проект EDT: '+id);return p;}
 async function status(id){
  const p=project(id);
  const [ps,open]=await Promise.all([processes(),tcpOpen()]);
  let mcp=null,mcpError=null;
  if(open){try{mcp=await mcpProjects()}catch(e){mcpError=e.message}}
  if(pending&&(ps.length>0||now()-pending.at>30000))pending=null;
  const correct=ps.length===1&&same(ps[0].workspace,p.workspace);
  const found=mcp?.projects.find(x=>x.name===p.project&&x.open===true&&x.state==='ready');
  let state='stopped',message='EDT не запущен.';
  if(ps.length>1){state='multiple';message='Запущено несколько EDT. Закройте лишние экземпляры вручную.'}
  else if(ps.length===1&&!correct){state='wrong-workspace';message='Открыта другая рабочая область EDT. Завершите её вручную после окончания работы.'}
  else if(correct&&same(mcp?.workspace,p.workspace)&&found){state='ready';message='EDT и проект готовы к работе.'}
  else if(correct){state='starting';message='EDT запущен. Ожидается готовность MCP и проекта.'}
  else if(open){state='blocked-port';message='Порт EDT MCP занят, но соответствующий процесс не подтверждён.'}
  else if(pending||launching){state=pending&&pending.id!==id?'wrong-workspace':'starting';message=state==='starting'?'EDT запускается. Ожидается появление процесса.':'Запускается другая рабочая область EDT.'}
  const valid=pathsOk(p);
  return {project:p,processes:ps,mcp,mcpError,ready:state==='ready',state,message,canLaunch:state==='stopped'&&valid,pathsOk:valid,launching:!!(launching||pending)};
 }
 async function launch(id){
  const p=project(id);
  if(launching)return {project:p,state:'starting',ready:false,canLaunch:false,pathsOk:pathsOk(p),processes:[],mcp:null,message:'Другой запрос запуска уже выполняется.'};
  // Lock only the actual start. Check again immediately before spawning.
  const s=await status(id);
  if(!s.canLaunch)return s;
  if(launching||pending)return status(id);
  launching=true;
  try{
   const [ps,open]=await Promise.all([processes(),tcpOpen()]);
   if(ps.length||open)return await status(id);
   if(!pathsOk(p))throw Error('Не найдены EDT, JDK или рабочая область');
   const pid=await startProcess(p);
   pending={id,pid,at:now()};
   return {...s,state:'starting',ready:false,canLaunch:false,launching:true,launched:true,pid,message:'EDT запущен (PID '+pid+'). Ожидается готовность проекта.'};
  }finally{launching=false;}
 }
 return {status,launch};
}
