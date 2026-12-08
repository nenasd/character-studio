using System.Runtime.InteropServices;
if(!OperatingSystem.IsWindows())throw new Exception("Windows-specific protection test");
WorkerProcessLimit.Attach(128L*1024*1024);
bool rejected=false;IntPtr memory=IntPtr.Zero;
try{memory=Marshal.AllocHGlobal(256*1024*1024);}catch(OutOfMemoryException){rejected=true;}finally{if(memory!=IntPtr.Zero)Marshal.FreeHGlobal(memory);}
if(!rejected)throw new Exception("Unmanaged allocation was not rejected by kernel memory policy");
Console.WriteLine("{\"status\":\"passed\",\"scope\":\"Kernel job commit cap rejects a 256MiB native allocation under a 128MiB process limit before use\"}");
