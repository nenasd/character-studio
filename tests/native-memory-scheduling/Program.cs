long limit=512L*1024*1024;Environment.SetEnvironmentVariable("STUDIO_WORKER_MEMORY_LIMIT_BYTES",limit.ToString());
if(WorkerMemoryPolicy.Cap(12L*1024*1024*1024)!=6L*1024*1024*1024||WorkerMemoryPolicy.Cap(limit)!=limit)throw new Exception("Native worker cap differs from 6GiB policy");
if(UnityResourceBudget.Limit!=limit)throw new Exception("Configured lower budget ignored");
if(!WorkerMemoryPolicy.IsPressure(new InvalidOperationException("wrapper",new OutOfMemoryException()))||WorkerMemoryPolicy.IsPressure(new IOException("System.OutOfMemoryException filename")))throw new Exception("Incorrect memory-pressure classification");
UnityResourceBudget.Validate(20L*1024*1024*1024,0,limit);
UnityResourceBudget.Plan(new[]{new UnitySourceInput(new[]{new UnitySourceSegment(20L*1024*1024*1024)})});
try{UnityResourceBudget.Validate(0,limit+1,limit);throw new Exception("Worker pressure was not signaled");}catch(InvalidDataException e){if(!e.Message.StartsWith("RESOURCE_BUDGET_EXCEEDED:"))throw;}
try{UnityResourceBudget.Validate(-1,0,limit);throw new Exception("Invalid metadata accepted");}catch(InvalidDataException e){if(e.Message!="INVALID_RESOURCE_ESTIMATE")throw;}
UnityResourceBudget.ReportParserError("A filename containing System.OutOfMemoryException without an exception report");UnityResourceBudget.Usage();
UnityResourceBudget.ReportParserError("System.OutOfMemoryException: fixture");try{UnityResourceBudget.Usage();throw new Exception("Parser memory failure was silently accepted");}catch(OutOfMemoryException){}
Console.WriteLine("{\"status\":\"passed\",\"checks\":9,\"scope\":\"Declared input size does not reject tasks; actual or parser-reported pressure is rescheduled without silently accepting partial reads\"}");
record UnitySourceSegment(long Length);record UnitySourceInput(UnitySourceSegment[] Segments);
