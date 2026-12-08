using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

// Kernel-enforced commit limit includes unmanaged parser/FBX allocations.
static class WorkerProcessLimit {
 static SafeFileHandle? job;
 const uint ProcessMemoryLimit=0x100,JobMemoryLimit=0x200,DieOnUnhandledException=0x400,KillOnJobClose=0x2000;
 [DllImport("kernel32.dll")] static extern uint GetErrorMode();
 [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
 [DllImport("kernel32.dll")] static extern int WerSetFlags(uint flags);
 [StructLayout(LayoutKind.Sequential)] struct Basic {public long ProcessTime,JobTime;public uint Flags;public UIntPtr MinWorking,MaxWorking;public uint ActiveProcesses;public UIntPtr Affinity;public uint Priority,Scheduling;}
 [StructLayout(LayoutKind.Sequential)] struct IO {public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes;}
 [StructLayout(LayoutKind.Sequential)] struct Extended {public Basic Basic;public IO IO;public UIntPtr ProcessMemory,JobMemory,PeakProcess,PeakJob;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr attributes,string? name);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(SafeFileHandle job,int kind,ref Extended info,uint length);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(SafeFileHandle job,IntPtr process);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(SafeFileHandle job,int kind,out Extended info,uint length,out uint returned);
 [DllImport("kernel32.dll",EntryPoint="QueryInformationJobObject",SetLastError=true)] static extern bool QueryProcessIds(SafeFileHandle job,int kind,IntPtr info,uint length,out uint returned);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,SafeFileHandle job,out bool present);
 public static int TerminateDescendants(){
  if(job==null)return 0;
  int bytes=4096;
  while(bytes<=1024*1024){
   var buffer=Marshal.AllocHGlobal(bytes);
   try{
    if(!QueryProcessIds(job,3,buffer,(uint)bytes,out _)){
     int error=Marshal.GetLastWin32Error();if(error==234){bytes*=2;continue;}
     throw new Win32Exception(error,"워커 하위 프로세스 목록을 읽지 못했습니다.");
    }
    int count=Marshal.ReadInt32(buffer,4),stopped=0;
    if(count<0||count>(bytes-8)/IntPtr.Size)throw new InvalidOperationException("Worker process list was truncated");
    for(int i=0;i<count;i++){
     int pid=checked((int)Marshal.ReadIntPtr(buffer,8+i*IntPtr.Size).ToInt64());
     if(pid==Environment.ProcessId)continue;
     try{
      using var process=System.Diagnostics.Process.GetProcessById(pid);
      // Recheck membership before acting; the PID may have exited/recycled.
      if(!IsProcessInJob(process.Handle,job,out bool member))throw new Win32Exception(Marshal.GetLastWin32Error());
      if(member&&!process.HasExited){process.Kill();stopped++;}
     }catch(ArgumentException){}catch(InvalidOperationException){}
    }
    return stopped;
   }finally{Marshal.FreeHGlobal(buffer);}
  }
  throw new InvalidOperationException("Worker process list exceeds its bound");
 }
 public static object? Snapshot(){
  if(job==null)return null;
  if(!QueryInformationJobObject(job,9,out var info,(uint)Marshal.SizeOf<Extended>(),out _))throw new Win32Exception(Marshal.GetLastWin32Error(),"워커 자원 계측을 읽지 못했습니다.");
  return new {processCommitLimitBytes=info.ProcessMemory.ToUInt64(),jobCommitLimitBytes=info.JobMemory.ToUInt64(),peakProcessCommitBytes=info.PeakProcess.ToUInt64(),peakJobCommitBytes=info.PeakJob.ToUInt64(),killDescendantsOnExit=(info.Basic.Flags&KillOnJobClose)!=0,interactiveErrorDialogs=false};
 }
 public static bool Attach(long bytes){
  if(!OperatingSystem.IsWindows())return false;if(job!=null)return true;
  // Workers report failure to the app; interactive Windows crash dialogs must
  // never keep a failed worker (and its redirected pipes) alive indefinitely.
  SetErrorMode(GetErrorMode()|0x1|0x2);
  Marshal.ThrowExceptionForHR(WerSetFlags(0x20)); // WER_FAULT_REPORTING_NO_UI
  var handle=new SafeFileHandle(CreateJobObjectW(IntPtr.Zero,null),true);
  if(handle.IsInvalid)throw new Win32Exception(Marshal.GetLastWin32Error(),"추출기 메모리 보호를 시작하지 못했습니다.");
  var info=new Extended{Basic=new Basic{Flags=ProcessMemoryLimit|JobMemoryLimit|DieOnUnhandledException|KillOnJobClose},ProcessMemory=(UIntPtr)(ulong)bytes,JobMemory=(UIntPtr)(ulong)bytes};
  if(!SetInformationJobObject(handle,9,ref info,(uint)Marshal.SizeOf<Extended>())||!AssignProcessToJobObject(handle,System.Diagnostics.Process.GetCurrentProcess().Handle)){var error=Marshal.GetLastWin32Error();handle.Dispose();throw new Win32Exception(error,"추출기 메모리 보호를 적용하지 못해 작업을 중단합니다.");}
  job=handle;
  if(int.TryParse(Environment.GetEnvironmentVariable("STUDIO_WORKER_PARENT_PID"),out int parentPid)&&parentPid!=Environment.ProcessId){
   // The controlling JS process can itself crash or be force-closed. Its death
   // must release this guard job rather than orphan the native/Python worker.
   var parent=System.Diagnostics.Process.GetProcessById(parentPid);
   _=WatchParent(parent);
  }
  return true;
 }
 static async System.Threading.Tasks.Task WatchParent(System.Diagnostics.Process parent){
  using(parent){await parent.WaitForExitAsync();Environment.Exit(1);}
 }
}
