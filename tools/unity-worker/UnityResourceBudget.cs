using System.Diagnostics;

// Emergency admission/usage guard, not a substitute for incremental clip scanning.
static class UnityResourceBudget {
 static bool parserPressure;
 public static bool IsParserMemoryError(string message)=>message.Contains("System.OutOfMemoryException:",StringComparison.Ordinal)||message.Contains("Exception of type 'System.OutOfMemoryException'",StringComparison.Ordinal);
 public static void ReportParserError(string message){if(IsParserMemoryError(message))parserPressure=true;}
 const long MiB=1024L*1024,GiB=1024*MiB;
 public static long Limit=>WorkerMemoryPolicy.Limit;
 public static void Validate(long sourceBytes,long privateBytes,long limit){
  // Compressed bytes are only a conservative admission estimate. Heap limits
  // and repeated usage checks are also needed; expansion can exceed this ratio.
  if(sourceBytes<0||privateBytes<0||limit<=0)throw new InvalidDataException("INVALID_RESOURCE_ESTIMATE");
  if(privateBytes>limit)throw new InvalidDataException("RESOURCE_BUDGET_EXCEEDED: worker rescheduling required");
 }
 public static void Plan(IEnumerable<UnitySourceInput> inputs){long bytes=0;foreach(var i in inputs)foreach(var segment in i.Segments)bytes=checked(bytes+segment.Length);Validate(bytes,Process.GetCurrentProcess().PrivateMemorySize64,Limit);}
 public static void Usage(){if(parserPressure)throw new OutOfMemoryException("Asset parser reported memory pressure; reschedule worker");using var process=Process.GetCurrentProcess();var used=process.PrivateMemorySize64;var limit=Limit;if(used>limit){GC.Collect();GC.WaitForPendingFinalizers();process.Refresh();used=process.PrivateMemorySize64;}Validate(0,used,limit);}
}
