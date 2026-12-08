using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    public static void Run(string[] args) {
        var log = new SourceLogger(); Logger.Default = log;
        AssetsManager? manager = null;
        try {
            WorkerProcessLimit.Attach(UnityResourceBudget.Limit);
            if (args.Length == 1 && args[0] == "--capabilities") { Emit(new { backend = "assetstudiomod", version = "0.19.0-renderer-contracts5-safety2-materials3-runtime2-post1-context4-motions7-source3-memory6-parts2-inputdiag1-shardpath1-companions1-structure1-player-version1", explicitSourceInputs=true, pagedIndexFallback=true, maximumWorkerMemoryBytes=WorkerMemoryPolicy.Maximum, sourceFormatRegistry = UnitySourceFormats.Version, identitySelection = true, modelTypes = new[] { "Animator", "GameObject" }, inventoryTypes = new[] { "Animator", "GameObject", "Mesh" }, unownedMeshExport = false }); return; }
            var req = JsonSerializer.Deserialize<Request>(File.ReadAllText(args.Single()), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
            Directory.CreateDirectory(req.Output);
            var sourceFormats = new UnitySourceFormats();
            if(req.Operation=="index"&&TryPagedIndex(req,sourceFormats,log))return;
            var sourceCatalogBindings=PrepareSource(req,sourceFormats,ref manager);
            if(req.Operation=="postprocessing"){Postprocessing(req,ref manager);return;}
            var objects = manager.AssetsFileList.SelectMany(f => f.Objects).ToArray();
            var rendererLayouts=UnityRendererLayout.Apply(objects);
            if(TryMetadata(req,manager,objects))return;
            var modelHierarchies=ModelHierarchies(objects);
            var referencedMeshes=objects.OfType<GameObject>().Select(go=>go.m_SkinnedMeshRenderer?.m_Mesh??go.m_MeshFilter?.m_Mesh).Where(p=>p!=null).Select(p=>p!.TryGet(out var mesh)?Identity(mesh):null).Where(v=>v!=null).ToHashSet();
            var entries = objects.Where(o => o is Animator || o is GameObject go && go.m_Animator == null && modelHierarchies.Contains(Identity(go)) || o is Mesh mesh&&!referencedMeshes.Contains(Identity(mesh))).ToArray();
            if(req.Operation=="index")IndexLoaded(req,objects,entries,log,rendererLayouts);
            else if(req.Operation is "export" or "motions"){if(!Model(req,manager,objects,entries,sourceCatalogBindings,log,rendererLayouts))return;}
            else throw new Exception("UNSUPPORTED_OPERATION");
            Emit(new { status = "completed", resultFile = Path.Combine(req.Output, "result.json") });
        } catch (Exception error) {
            Emit(new { status = "failed", code = error is OutOfMemoryException?"WORKER_MEMORY_PRESSURE":error.Message.StartsWith("RESOURCE_BUDGET_EXCEEDED:")?"RESOURCE_BUDGET_EXCEEDED":"UNITY_WORKER_FAILED", message = error.Message, errorType = error.GetType().Name, sourceWarnings=log.Warnings, sourceErrors=log.Errors }); Environment.ExitCode = 1;
        } finally { if(UnitySourceInventory.CatalogReads>0)Emit(new{stage="source-lookup-reuse",catalogReads=UnitySourceInventory.CatalogReads,catalogHits=UnitySourceInventory.CatalogHits,lookupSnapshots=UnityCatalogLookup.Created});UnitySourceInventory.ClearReadSnapshot();if(manager != null)UnitySourceLoader.Clear(manager); }
    }
}
