// Закрывает то, что мешает подготовке: 1С, открывшую базу, и окно запуска 1С.
// Кто держит файл базы, сообщает сама Windows (Restart Manager). EDT и прочие программы не закрываются.
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);

const close=`function Close-It($p){
 $null=$p.Handle
 if($p.CloseMainWindow()){[void]$p.WaitForExit(3000)}
 if(!$p.HasExited){$p.Kill();[void]$p.WaitForExit(5000)}
 $p.HasExited
}`;

const holders=`Add-Type -TypeDefinition '
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Holders {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Info {
  public int pid; public uint startLow; public uint startHigh;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string app;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string service;
  public int type; public uint status; public uint session; public int restartable;
 }
 [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmStartSession(out uint h, int flags, StringBuilder key);
 [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr b, uint c, IntPtr d);
 [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint need, ref uint n, [In, Out] Info[] list, ref uint reason);
 [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
 static void Check(int code) { if (code != 0) throw new Exception("Restart Manager: " + code); }
 public static List<long[]> Of(string file) {
  uint h; Check(RmStartSession(out h, 0, new StringBuilder(64)));
  try {
   Check(RmRegisterResources(h, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero));
   uint need, n = 64, reason = 0; var list = new Info[64];
   Check(RmGetList(h, out need, ref n, list, ref reason));
   var result = new List<long[]>();
   for (int i = 0; i < n; i++) result.Add(new long[] { list[i].pid, ((long)list[i].startHigh << 32) | list[i].startLow });
   return result;
  } finally { RmEndSession(h); }
 }
}'
$base=Split-Path $env:XANDIO_BASE
$result=@(foreach($h in [Holders]::Of($env:XANDIO_BASE)){
 $p=Get-Process -Id $h[0] -ErrorAction SilentlyContinue
 if(!$p){continue}
 $closed=$false
 try{
  if($p.StartTime.ToFileTimeUtc() -ne $h[1]){continue}
  $line=(Get-CimInstance Win32_Process -Filter ('ProcessId='+$h[0])).CommandLine
  $other=$line -match '\\s/F\\s*"?((?:[a-z]:|\\\\)[^"]*?)\\\\?"?(?=\\s+/|\\s*$)' -and $Matches[1] -ne $base
  if($p.ProcessName -in '1cv8','1cv8c','ibsrv','ibcmd' -and !$other){$closed=Close-It $p}
 }catch{}
 [pscustomobject]@{name=$p.ProcessName+' (PID '+$h[0]+')';closed=$closed}
})`;

const launchers=`$result=@(foreach($p in Get-Process -Name 1cv8s,1cestart -ErrorAction SilentlyContinue){
 $closed=$false
 try{$closed=Close-It $p}catch{}
 [pscustomobject]@{name=$p.ProcessName+' (PID '+$p.Id+')';closed=$closed}
})`;

async function powershell(script,env={}){
 const command="[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop'\n"+close+'\n'+script+'\nConvertTo-Json -InputObject $result -Compress';
 const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',timeout:60000,windowsHide:true,env:{...process.env,...env}});
 return JSON.parse(stdout.trim().replace(/^\uFEFF/,''));
}

// Возвращают список {name, closed}.
export const closeBase=destination=>powershell(holders,{XANDIO_BASE:path.win32.join(destination,'1Cv8.1CD')});
export const closeLauncher=()=>powershell(launchers);
