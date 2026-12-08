using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static void Postprocessing(Request req, ref AssetsManager? manager) {
        if(manager is null)throw new InvalidOperationException("UNITY_SOURCE_NOT_PREPARED");
        var selection=req.Selection??throw new InvalidDataException("POSTPROCESS_SOURCE_CONTEXT_REQUIRED");
        var sourceInput=selection.SourceInput??throw new InvalidDataException("POSTPROCESS_SOURCE_CONTEXT_REQUIRED");
        var sourceCab=selection.Cab??throw new InvalidDataException("POSTPROCESS_SOURCE_CONTEXT_REQUIRED");
        var sourceIndex=req.SourceIndexFile??throw new InvalidDataException("POSTPROCESS_SOURCE_CONTEXT_REQUIRED");
                var cabs=new HashSet<string>(StringComparer.OrdinalIgnoreCase){sourceCab};bool completed=false;
                for(int round=0;round<8;round++){var required=UnityPostProcessing.RequiredCabs(manager);var added=required.Where(c=>!cabs.Contains(c)).ToArray();if(added.Length==0){completed=true;break;}cabs.UnionWith(added);if(cabs.Count>64)throw new InvalidDataException("POSTPROCESS_REFERENCE_CAB_BUDGET");UnitySourceLoader.Clear(manager);manager=new AssetsManager();UnityPostProcessing.ConfigureMetadata(manager);var needed=UnitySourceInventory.Resolve(sourceIndex,req.Root,req.Fingerprint,sourceInput,sourceCab,false,cabs,includeDependencies:false);Emit(new{stage="load-postprocess-metadata",round=round+1,sources=needed.Length});UnitySourceLoader.Load(manager,needed);}
                if(!completed)throw new InvalidDataException("POSTPROCESS_REFERENCE_ROUND_BUDGET");
                var chosen=manager.AssetsFileList.SelectMany(f=>f.Objects).Single(o=>Identity(o)==selection.Id);var selectedRoot=chosen is Animator actor&&actor.m_GameObject.TryGet(out var owner)?owner:(GameObject)chosen;var visited=new HashSet<string>();while(selectedRoot.m_Transform?.m_Father.TryGet(out var parent)==true&&parent.m_GameObject.TryGet(out var ancestor)&&visited.Add(Identity(ancestor)))selectedRoot=ancestor;
                UnityPostProcessing.Write(selectedRoot,Subtree(selectedRoot),req.Output,Identity,SourceFlag,go=>TransformPath(go.m_Transform),"selected-context-demand-loaded-postprocess-metadata-no-runtime");File.WriteAllText(Path.Combine(req.Output,"result.json"),JsonSerializer.Serialize(new{backend="assetstudiomod",postProcessingFile="source-postprocessing.json",sources=cabs.Count},Json));Emit(new{status="completed",stage="postprocess-metadata",sources=cabs.Count});return;
    }
}
