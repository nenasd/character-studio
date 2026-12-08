using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

Process Start(string mode,bool redirect=true){
 var start=new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=redirect,RedirectStandardError=redirect};
 start.ArgumentList.Add(mode);return Process.Start(start)!;
}
bool Alive(int pid){try{using var process=Process.GetProcessById(pid);return !process.HasExited;}catch(ArgumentException){return false;}}
async Task Wait(Process process){
 using var timeout=new CancellationTokenSource(15000);
 try{await process.WaitForExitAsync(timeout.Token);}catch(OperationCanceledException){process.Kill(true);throw new Exception("Worker did not terminate within 15 seconds");}
}
if(args.FirstOrDefault()=="--sleep"){Thread.Sleep(60000);return;}
if(args.FirstOrDefault()=="--crash"){
 WorkerProcessLimit.Attach(512L*1024*1024);
 Environment.FailFast("Controlled lifecycle regression",new OutOfMemoryException("Synthetic memory-pressure exception; no large allocations"));return;
}
if(args.FirstOrDefault()=="--orphan"){
 using var child=Start("--sleep",false);Console.WriteLine(child.Id);return;
}
if(args.FirstOrDefault()=="--guard-exit"){
 WorkerProcessLimit.Attach(512L*1024*1024);
 using var child=Start("--sleep",false);Console.WriteLine(child.Id);return;
}
if(args.FirstOrDefault()=="--guard-watch"){
 WorkerProcessLimit.Attach(512L*1024*1024);Console.WriteLine(Environment.ProcessId);Thread.Sleep(60000);return;
}
if(args.FirstOrDefault()=="--parent-loss"){
 Environment.SetEnvironmentVariable("STUDIO_WORKER_PARENT_PID",Environment.ProcessId.ToString());
 using var guard=Start("--guard-watch");Console.WriteLine(await guard.StandardOutput.ReadLineAsync());return;
}
if(args.FirstOrDefault()=="--guard-drain"){
 WorkerProcessLimit.Attach(512L*1024*1024);
 using var child=Start("--orphan");
 var stdout=child.StandardOutput.ReadToEndAsync();var stderr=child.StandardError.ReadToEndAsync();
 await Wait(child);int stopped=WorkerProcessLimit.TerminateDescendants();
 Console.WriteLine(JsonSerializer.Serialize(new {pid=int.Parse((await stdout).Trim()),stopped}));await stderr;return;
}
if(!OperatingSystem.IsWindows())throw new Exception("Windows lifecycle regression requires Windows");
using(var guard=Start("--guard-exit")){
 var stdout=guard.StandardOutput.ReadToEndAsync();await Wait(guard);int pid=int.Parse((await stdout).Trim());
 for(int i=0;i<20&&Alive(pid);i++)await Task.Delay(50);
 if(Alive(pid))throw new Exception("Descendant survived the guarding process");
}
using(var guard=Start("--guard-drain")){
 var stdout=guard.StandardOutput.ReadToEndAsync();await Wait(guard);
 if(guard.ExitCode!=0)throw new Exception(await guard.StandardError.ReadToEndAsync());
 using var result=JsonDocument.Parse(await stdout);int pid=result.RootElement.GetProperty("pid").GetInt32();
 if(result.RootElement.GetProperty("stopped").GetInt32()<1||Alive(pid))throw new Exception("Orphan cleanup did not settle redirected pipes");
}
using(var crash=Start("--crash")){
 var stderr=crash.StandardError.ReadToEndAsync();await Wait(crash);
 if(crash.ExitCode==0||!(await stderr).Contains("OutOfMemoryException"))throw new Exception("Controlled crash was not reported");
}
using(var parent=Start("--parent-loss")){
 var stdout=parent.StandardOutput.ReadToEndAsync();await Wait(parent);int pid=int.Parse((await stdout).Trim());
 for(int i=0;i<30&&Alive(pid);i++)await Task.Delay(50);
 if(Alive(pid))throw new Exception("Worker survived its controlling parent");
}
Console.WriteLine(JsonSerializer.Serialize(new {status="passed",checks=4,scope="Job exit and parent loss terminate workers; orphan pipes drain; managed crash terminates without user dismissal"}));
