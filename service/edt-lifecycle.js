// Conservative evidence of a finished Eclipse launcher, not a live EDT or 1C client.
import fs from 'node:fs/promises';
import path from 'node:path';

export function shutdownEvidence(text,createdMs,now=Date.now()){
 if(!Number.isFinite(createdMs)||now-createdMs<30000)return false;
 const s=String(text).trimEnd();
 const closed=[...s.matchAll(/^!ENTRY com\._1c\.g5\.v8\.dt\.ui \d+ \d+ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\r?\n!MESSAGE 1C:EDT закрывается\r?$/gm)].at(-1);
 const stopped=[...s.matchAll(/^!ENTRY com\.ditrix\.edt\.mcp\.server \d+ \d+ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\r?\n!MESSAGE EDT MCP Server plugin stopped\r?$/gm)].at(-1);
 if(!closed||!stopped||closed.index>=stopped.index||stopped.index+stopped[0].length!==s.length)return false;
 if(s.lastIndexOf('!SESSION')>closed.index)return false;
 const start=Date.parse(closed[1].replace(' ','T')),end=Date.parse(stopped[1].replace(' ','T'));
 return Number.isFinite(start)&&Number.isFinite(end)&&start>=createdMs&&end>=start&&now-end>=15000;
}
export async function confirmedOrphan(p,proc,{edtExe,same,now=Date.now}){
 if(!proc.executable||!same(proc.executable,edtExe)||proc.children!==0||proc.window!==0||!Number.isFinite(proc.createdMs))return false;
 let h;
 try{
  h=await fs.open(path.join(p.workspace,'.metadata','.log'),'r');
  const st=await h.stat(),length=Math.min(st.size,131072),buf=Buffer.alloc(length);
  const r=await h.read(buf,0,length,st.size-length);
  return shutdownEvidence(buf.subarray(0,r.bytesRead).toString('utf8'),proc.createdMs,now());
 }catch{return false;}finally{await h?.close().catch(()=>{});}
}
