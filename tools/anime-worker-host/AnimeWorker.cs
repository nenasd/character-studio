using System.Diagnostics;
using System.Text.Json;


static class AnimeWorker {
    public static async Task RunAsync(string[] args) {
// The Python/CLR parser and any converter descendants inherit this same job cap.
// No shell command construction, visible helper window or game process access.
bool recordResources=args.Length==1&&args[0]!="--capabilities";
try {
    WorkerProcessLimit.Attach(WorkerMemoryPolicy.Limit);
    if(args.Length!=1)throw new ArgumentException("One request file or --capabilities is required");
    if(args[0]=="--capabilities"){
        Console.WriteLine(JsonSerializer.Serialize(new {backend="animestudio",version="1.7.0-source1-model1-memory6-structure1",contractVersion=1,
            engines=new[]{"unity"},operations=new[]{"index","export","motion-plan","motion-batch"},orchestratedOperations=new Dictionary<string,string>{{"motions","native-clips-v1"}},profiles=new[]{"ZZZ"},sourceFormats=new[]{"mhy1"},
            maximumWorkerMemoryBytes=WorkerMemoryPolicy.Maximum,indexing="metadata-only-objects-and-paged-disk-inventory",modelFormat="gltf",motionsDeferred=true}));return;
    }
    var workspace=Path.GetFullPath(Environment.GetEnvironmentVariable("STUDIO_WORKSPACE_ROOT")??Path.Combine(AppContext.BaseDirectory,"../../.."));
    using var requested=JsonDocument.Parse(File.ReadAllText(args[0]));
    var runner=new AnimeScriptRunner(workspace,args[0]);
    foreach(var step in AnimeOperationPlan.For(requested.RootElement.GetProperty("operation").GetString())) {
        Environment.ExitCode=await runner.RunAsync(step);
        if(Environment.ExitCode!=0)break;
    }
} catch(Exception error) {
    Console.WriteLine(JsonSerializer.Serialize(new {status="failed",code=WorkerMemoryPolicy.IsPressure(error)?"WORKER_MEMORY_PRESSURE":"ANIME_READER_HOST_FAILED",message=error.Message}));Environment.ExitCode=1;
}
finally {
    if(recordResources)try{Console.WriteLine(JsonSerializer.Serialize(new {stage="worker-resources",metrics=WorkerProcessLimit.Snapshot()}));}
    catch(Exception error){Console.WriteLine(JsonSerializer.Serialize(new {status="failed",code="WORKER_RESOURCE_SNAPSHOT_FAILED",message=error.Message}));Environment.ExitCode=1;}
}

    }
}
