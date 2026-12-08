using System.Diagnostics;
static class WorkerMemoryPolicy {
 public const long Maximum=6L*1024*1024*1024;
 // Resolve once, before attaching the job. The job cap must not shrink its own fallback budget.
 public static long Limit {get;}=Resolve();
 public static long Cap(long requested)=>Math.Min(requested,Maximum);
 static long Resolve(){if(long.TryParse(Environment.GetEnvironmentVariable("STUDIO_WORKER_MEMORY_LIMIT_BYTES"),out var configured)&&configured>=512L*1024*1024)return Cap(configured);return Math.Clamp(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes/2,512L*1024*1024,Maximum);}
 public static bool IsPressure(Exception error){for(int i=0;i<32;i++){if(error is OutOfMemoryException)return true;if(error.InnerException==null)return false;error=error.InnerException;}return false;}
 public static object Snapshot(){using var process=Process.GetCurrentProcess();return new{limitBytes=Limit,peakCommitBytes=Math.Max(process.PeakPagedMemorySize64,process.PrivateMemorySize64),peakResidentBytes=process.PeakWorkingSet64};}
}
