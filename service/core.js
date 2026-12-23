// Workspace-scoped EDT lifecycle. Other workspaces are never stopped.
export function createController({projects,same,processes,tcpOpen,mcpProjects,listenerWorkspace,pathsOk,startProcess,isOrphan=async()=>false,cleanupOrphan,now=Date.now}){
 const launching=new Set(),pending=new Map();
 function project(id){const p=projects.find(x=>x.id===id);if(!p)throw Error('Неизвестный проект EDT: '+id);return p;}
 async function status(id){
  const p=project(id),[all,open]=await Promise.all([processes(),tcpOpen(p)]);
  const ps=all.filter(x=>x.workspace&&same(x.workspace,p.workspace));
  let mcp=null,mcpError=null,workspaceError=null;
  if(open){try{mcp=await mcpProjects(p)}catch(e){mcpError=e.message}}
  if(mcp&&!mcp.workspace){
   let detail='';
   try{mcp={...mcp,workspace:await listenerWorkspace(p)};}catch(e){detail=' '+e.message;}
   if(!mcp.workspace)workspaceError='Не удалось определить рабочую область EDT по владельцу порта '+p.edtPort+'.'+detail;
  }
  const launch=pending.get(id);
  if(launch&&(ps.length>0||now()-launch.at>30000))pending.delete(id);
  const correct=ps.length===1;
  const orphan=correct&&!open&&!!cleanupOrphan&&await isOrphan(p,ps[0]);
  const found=mcp?.projects?.find(x=>x.name===p.project&&x.open===true&&x.state==='ready');
  let state='stopped',message='EDT выбранной рабочей области не запущен.';
  if(ps.length>1){state='multiple';message='Найдено несколько EDT одной рабочей области.'}
  else if(open&&mcp?.workspace&&!same(mcp.workspace,p.workspace)){state='blocked-port';message='Порт EDT MCP принадлежит другой рабочей области. Проверьте порты проекта.'}
  else if(correct&&mcp?.workspace&&same(mcp.workspace,p.workspace)&&found){state='ready';message='EDT и проект готовы к работе.'}
  else if(orphan){state='orphan';message='EDT завершён, остался процесс-загрузчик. При новом запуске он будет очищен.'}
  else if(correct){state='starting';message='EDT запущен. '+(workspaceError||(mcpError?'Ошибка EDT MCP: '+mcpError:'Ожидается готовность MCP на порту '+(p.edtPort??'проекта')+'.'))}
  else if(open){state='blocked-port';message=workspaceError||'Порт EDT MCP занят, но соответствующий процесс не подтверждён.'+(mcpError?' Ошибка EDT MCP: '+mcpError:'')}
  else if(pending.has(id)||launching.has(id)){state='starting';message='EDT запускается. Ожидается появление процесса.'}
  const valid=pathsOk(p);
  return {project:p,processes:ps,otherProcesses:all.filter(x=>!ps.includes(x)),mcp,mcpError,ready:state==='ready',state,message,canLaunch:(state==='stopped'||state==='orphan')&&valid,pathsOk:valid,launching:launching.has(id)||pending.has(id)};
 }
 async function launch(id){
  const p=project(id),s=await status(id);
  if(!s.canLaunch)return s;
  if(launching.has(id)||pending.has(id))return status(id);
  launching.add(id);
  try{
   const [ps,open]=await Promise.all([processes(),tcpOpen(p)]);
   const matching=ps.filter(x=>x.workspace&&same(x.workspace,p.workspace));
   if(open)return await status(id);
   if(matching.length){if(matching.length!==1||!cleanupOrphan||!await isOrphan(p,matching[0]))return await status(id);await cleanupOrphan(p,matching[0]);}
   const [after,busyPort]=await Promise.all([processes(),tcpOpen(p)]);
   if(after.some(x=>x.workspace&&same(x.workspace,p.workspace))||busyPort)return await status(id);
   if(!pathsOk(p))throw Error('Не найдены EDT, JDK или рабочая область');
   const pid=await startProcess(p);pending.set(id,{pid,at:now()});
   return {...s,state:'starting',ready:false,canLaunch:false,launching:true,launched:true,pid,message:'EDT запущен (PID '+pid+'). Ожидается готовность проекта.'};
  }finally{launching.delete(id);}
 }
 return {status,launch};
}
